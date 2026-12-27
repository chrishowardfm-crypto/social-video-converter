import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { pipeline, Transform } from "node:stream";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";

const pipe = promisify(pipeline);
const PORT = Number(process.env.PORT || 8090);
const MAX_BYTES = Number(process.env.AI_MAX_UPLOAD_MB || 100) * 1024 * 1024;
const MAX_JOB_MS = Number(process.env.AI_MAX_JOB_MS || 45 * 60 * 1000);
const MAX_CONCURRENT = Number(process.env.AI_MAX_CONCURRENT || 1);
const ALLOWED_ORIGIN = process.env.AI_ALLOWED_ORIGIN || "";
const ACCESS_TOKEN = process.env.AI_ACCESS_TOKEN || "";
const COMFY_URL = (process.env.COMFYUI_URL || "http://127.0.0.1:8188").replace(/\/+$/, "");
const WORKFLOW_PATH = process.env.AI_WORKFLOW_PATH || "";
const VIDEO_NODE = process.env.AI_VIDEO_NODE_ID || "5060";
const VIDEO_FIELD = process.env.AI_VIDEO_FIELD || "video";
const RATIO_NODE = process.env.AI_RATIO_NODE_ID || "5151";
const RATIO_W_FIELD = process.env.AI_RATIO_W_FIELD || "value";
const RATIO_H_FIELD = process.env.AI_RATIO_H_FIELD || "value_1";
const OUTPUT_NODE = process.env.AI_OUTPUT_NODE_ID || "5152";
const POLL_MS = Number(process.env.AI_POLL_MS || 2500);
const rate = new Map();
let activeJobs = 0;
let workflowTemplate = null;

function json(res, status, data) {
  if (res.headersSent) return res.destroy();
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
}
function cors(req, res) {
  const origin = req.headers.origin || "";
  if (ALLOWED_ORIGIN && origin && origin !== ALLOWED_ORIGIN) return false;
  if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Target-Width, X-Target-Height, X-File-Name");
  res.setHeader("Access-Control-Max-Age", "600");
  return true;
}
function allowed(req) {
  if (!ACCESS_TOKEN) return false;
  const supplied = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  return supplied.length === ACCESS_TOKEN.length &&
    Buffer.from(supplied).equals(Buffer.from(ACCESS_TOKEN));
}
function rateLimited(req) {
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown").split(",")[0].trim();
  const now = Date.now();
  const item = rate.get(ip) || { start: now, count: 0 };
  if (now - item.start > 3600000) { item.start = now; item.count = 0; }
  item.count += 1;
  rate.set(ip, item);
  if (rate.size > 5000) for (const [key, value] of rate) if (now - value.start > 3600000) rate.delete(key);
  return item.count > 8;
}
function safeName(value) {
  const name = path.basename(String(value || "source.mp4")).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100);
  return /\.(mp4|mov|webm|m4v|mkv)$/i.test(name) ? name : "source.mp4";
}
function gcd(a, b) { return b ? gcd(b, a % b) : a; }
function ratioParts(width, height) {
  const d = gcd(width, height);
  return [width / d, height / d];
}
async function readWorkflow() {
  if (!WORKFLOW_PATH) throw new Error("AI_WORKFLOW_PATH is not configured.");
  const parsed = JSON.parse(await readFile(WORKFLOW_PATH, "utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("The ComfyUI API workflow must be a node object.");
  return parsed;
}
function getNode(workflow, id, field) {
  const node = workflow[String(id)];
  if (!node || !node.inputs || !(field in node.inputs)) {
    throw new Error("The AI workflow is missing node " + id + " input " + field + ". Export the ComfyUI workflow in API format and check the AI worker settings.");
  }
  return node.inputs;
}
async function uploadToComfy(filePath, filename) {
  const bytes = await readFile(filePath);
  const form = new FormData();
  form.append("image", new Blob([bytes]), filename);
  form.append("type", "input");
  form.append("overwrite", "true");
  const response = await fetch(COMFY_URL + "/upload/image", { method: "POST", body: form, signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw new Error("ComfyUI could not accept the uploaded video (HTTP " + response.status + ").");
  const result = await response.json();
  if (!result.name) throw new Error("ComfyUI did not return the uploaded video filename.");
  return result.name;
}
async function waitForOutput(promptId, signal) {
  const deadline = Date.now() + MAX_JOB_MS;
  while (Date.now() < deadline) {
    if (signal.aborted) throw new Error("AI generation was cancelled.");
    const response = await fetch(COMFY_URL + "/history/" + encodeURIComponent(promptId), { signal });
    if (response.ok) {
      const history = await response.json();
      const job = history[promptId];
      if (job?.status?.status_str === "error" || job?.status?.completed === false && job?.status?.messages?.some((m) => m[0] === "execution_error")) {
        throw new Error("The AI workflow failed. Check the ComfyUI worker logs and model/node installation.");
      }
      if (job?.outputs) {
        const output = job.outputs[String(OUTPUT_NODE)];
        const files = [];
        const visit = (value) => {
          if (!value || typeof value !== "object") return;
          if (Array.isArray(value)) return value.forEach(visit);
          if (typeof value.filename === "string" && /\.(mp4|mov|webm|m4v)$/i.test(value.filename)) files.push(value);
          for (const child of Object.values(value)) visit(child);
        };
        visit(output);
        if (files.length) return files[0];
        if (job.status?.completed) throw new Error("The AI workflow finished but did not produce an MP4 video. Check the configured output node.");
      }
    }
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, POLL_MS);
      signal.addEventListener("abort", () => { clearTimeout(timer); reject(new Error("AI generation was cancelled.")); }, { once: true });
    });
  }
  throw new Error("AI generation exceeded the configured time limit.");
}
async function handleOutpaint(req, res) {
  if (!allowed(req)) return json(res, 401, { error: "AI worker authorization failed." });
  if (activeJobs >= MAX_CONCURRENT) return json(res, 503, { error: "The AI video worker is busy. Please try again shortly." });
  const width = Number(req.headers["x-target-width"]);
  const height = Number(req.headers["x-target-height"]);
  if (![width, height].every((n) => Number.isInteger(n) && n >= 144 && n <= 3840 && n % 2 === 0) || width * height > 3840 * 2160) {
    return json(res, 400, { error: "The requested output dimensions are not supported." });
  }
  const declared = Number(req.headers["content-length"]);
  if (declared > MAX_BYTES) return json(res, 413, { error: "The source video is larger than the " + Math.round(MAX_BYTES / 1048576) + " MB AI limit." });
  activeJobs += 1;
  const controller = new AbortController();
  req.on("close", () => { if (!res.writableEnded) controller.abort(); });
  let directory;
  try {
    directory = await mkdtemp(path.join(os.tmpdir(), "reframe-ai-"));
    const input = path.join(directory, safeName(req.headers["x-file-name"]));
    let received = 0;
    const limiter = new Transform({
      transform(chunk, encoding, callback) {
        received += chunk.length;
        if (received > MAX_BYTES) callback(new Error("The source video is larger than the configured AI upload limit."));
        else callback(null, chunk);
      },
    });
    await pipe(req, limiter, fs.createWriteStream(input, { flags: "wx" }));
    if (!received) throw new Error("The uploaded video is empty.");

    const workflow = structuredClone(workflowTemplate || await readWorkflow());
    const uploadedName = await uploadToComfy(input, path.basename(input));
    getNode(workflow, VIDEO_NODE, VIDEO_FIELD)[VIDEO_FIELD] = uploadedName;
    const [ratioW, ratioH] = ratioParts(width, height);
    const ratioInputs = getNode(workflow, RATIO_NODE, RATIO_W_FIELD);
    ratioInputs[RATIO_W_FIELD] = ratioW;
    getNode(workflow, RATIO_NODE, RATIO_H_FIELD)[RATIO_H_FIELD] = ratioH;

    const queued = await fetch(COMFY_URL + "/prompt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: workflow, client_id: randomUUID() }),
      signal: AbortSignal.timeout(30000),
    });
    const queueResult = await queued.json().catch(() => ({}));
    if (!queued.ok || !queueResult.prompt_id) {
      const detail = queueResult.error?.message || queueResult.node_errors && JSON.stringify(queueResult.node_errors).slice(0, 1200);
      throw new Error("ComfyUI rejected the AI workflow" + (detail ? ": " + detail : ". Check that all required custom nodes and models are installed."));
    }
    const generated = await waitForOutput(queueResult.prompt_id, controller.signal);
    const params = new URLSearchParams({ filename: generated.filename, subfolder: generated.subfolder || "", type: generated.type || "output" });
    const videoResponse = await fetch(COMFY_URL + "/view?" + params, { signal: controller.signal });
    if (!videoResponse.ok) throw new Error("ComfyUI generated a result but could not return the video file.");
    const output = Buffer.from(await videoResponse.arrayBuffer());
    if (!output.length || output.length > 1024 * 1024 * 1024) throw new Error("The AI worker returned an empty or oversized video.");
    res.writeHead(200, {
      "Content-Type": "video/mp4",
      "Content-Length": output.length,
      "Content-Disposition": 'attachment; filename="reframe-ai-outpaint.mp4"',
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(output);
  } catch (error) {
    if (!res.headersSent) json(res, 400, { error: error.message || "AI outpainting failed." });
    else res.destroy(error);
  } finally {
    activeJobs -= 1;
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

const server = http.createServer(async (req, res) => {
  if (!cors(req, res)) return json(res, 403, { error: "This website is not allowed to use the AI video service." });
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  const url = new URL(req.url, "http://localhost");
  if (req.method === "GET" && url.pathname === "/health") return json(res, 200, { status: "ok", service: "reframe-ai-outpaint", activeJobs, workflowConfigured: Boolean(WORKFLOW_PATH) });
  if (rateLimited(req)) return json(res, 429, { error: "Too many AI requests. Please try again later." });
  if (req.method === "POST" && url.pathname === "/api/ai-outpaint") return handleOutpaint(req, res);
  return json(res, 404, { error: "Not found." });
});

if (!ACCESS_TOKEN) {
  console.error("AI_ACCESS_TOKEN is required. Refusing to start an unauthenticated GPU worker.");
  process.exit(1);
}
if (!WORKFLOW_PATH) console.warn("AI_WORKFLOW_PATH is not configured; the health endpoint will report workflowConfigured=false.");
server.requestTimeout = MAX_JOB_MS + 120000;
server.headersTimeout = 30000;
server.listen(PORT, "0.0.0.0", () => console.log("Reframe AI outpainting worker listening on " + PORT));
