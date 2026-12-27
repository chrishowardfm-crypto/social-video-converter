import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { pipeline, Transform } from "node:stream";
import { promisify } from "node:util";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

const pipe = promisify(pipeline);
const PORT = Number(process.env.PORT || 8090);
const MAX_BYTES = Number(process.env.AI_MAX_UPLOAD_MB || 100) * 1048576;
const MAX_JOB_MS = Number(process.env.AI_MAX_JOB_MS || 45 * 60 * 1000);
const MAX_CONCURRENT = 1; // ComfyUI interrupt is global; serialize jobs so cancellation cannot stop another render.
const MAX_QUEUE = Number(process.env.AI_MAX_QUEUE || 4);
const JOB_TTL_MS = Number(process.env.AI_JOB_TTL_MS || 2 * 60 * 60 * 1000);
const ALLOWED_ORIGIN = process.env.AI_ALLOWED_ORIGIN || "";
const ACCESS_TOKEN = process.env.AI_ACCESS_TOKEN || "";
const COMFY_URL = (process.env.COMFYUI_URL || "http://127.0.0.1:8188").replace(/\/+$/, "");
const COMFY_INPUT_DIR = process.env.COMFYUI_INPUT_DIR || "";
const COMFY_OUTPUT_DIR = process.env.COMFYUI_OUTPUT_DIR || "";
const WORKFLOW_PATH = process.env.AI_WORKFLOW_PATH || "";
const VIDEO_NODE = process.env.AI_VIDEO_NODE_ID || "5060";
const VIDEO_FIELD = process.env.AI_VIDEO_FIELD || "video";
const RATIO_W_NODE = process.env.AI_RATIO_W_NODE_ID || "5151:5097";
const RATIO_W_FIELD = process.env.AI_RATIO_W_FIELD || "value";
const RATIO_H_NODE = process.env.AI_RATIO_H_NODE_ID || "5151:5098";
const RATIO_H_FIELD = process.env.AI_RATIO_H_FIELD || "value";
const PROMPT_NODE = process.env.AI_PROMPT_NODE_ID || "5151:5138";
const PROMPT_FIELD = process.env.AI_PROMPT_FIELD || "text";
const DEFAULT_PROMPT = "Extend the existing video scene naturally beyond the original frame. Preserve the original subject, action, camera movement, perspective, lighting, color, and visual style. Generate only the missing areas around the original footage; do not change the central subject or invent a different scene.";
const OUTPUT_NODE = process.env.AI_OUTPUT_NODE_ID || "5152";
const POLL_MS = Number(process.env.AI_POLL_MS || 2500);
const jobs = new Map();
const queue = [];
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
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Target-Width, X-Target-Height, X-File-Name, X-Scene-Prompt");
  res.setHeader("Access-Control-Expose-Headers", "Content-Disposition, Content-Length");
  res.setHeader("Access-Control-Max-Age", "600");
  return true;
}
function authorized(req) {
  if (!ACCESS_TOKEN) return false;
  const supplied = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  return supplied.length === ACCESS_TOKEN.length && Buffer.from(supplied).equals(Buffer.from(ACCESS_TOKEN));
}
function rateLimited(req) {
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown").split(",")[0].trim();
  const now = Date.now();
  const item = rate.get(ip) || { start: now, count: 0 };
  if (now - item.start > 3600000) { item.start = now; item.count = 0; }
  item.count += 1;
  rate.set(ip, item);
  if (rate.size > 5000) for (const [key, value] of rate) if (now - value.start > 3600000) rate.delete(key);
  return item.count > 12;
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
function getNode(workflow, id, field) {
  const node = workflow[String(id)];
  if (!node || !node.inputs || !(field in node.inputs)) {
    throw new Error("The API workflow is missing node " + id + " input " + field + ". Export the ComfyUI workflow in API format and verify the node IDs in the environment settings.");
  }
  return node.inputs;
}
function publicJob(job) {
  return {
    id: job.id,
    status: job.status,
    progress: job.progress,
    message: job.message,
    error: job.error || undefined,
    createdAt: job.createdAt,
    ...(job.status === "completed" ? { resultUrl: "/api/ai-jobs/" + job.id + "/result" } : {})
  };
}
async function uploadToComfy(filePath, filename) {
  const bytes = await readFile(filePath);
  const form = new FormData();
  form.append("image", new Blob([bytes]), filename);
  form.append("type", "input");
  form.append("overwrite", "true");
  const response = await fetch(COMFY_URL + "/upload/image", { method: "POST", body: form, signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw new Error("ComfyUI could not accept the video upload (HTTP " + response.status + ").");
  const result = await response.json();
  if (!result.name) throw new Error("ComfyUI did not return the uploaded video filename.");
  return { name: result.name, subfolder: result.subfolder || "", type: result.type || "input" };
}
async function removeComfyFile(root, file) {
  if (!root || !file?.filename) return;
  const base = path.resolve(root);
  const target = path.resolve(base, String(file.subfolder || ""), String(file.filename));
  if (target === base || !target.startsWith(base + path.sep)) return;
  await rm(target, { force: true }).catch(() => {});
}
async function runCommand(command, args, timeoutMs) {
  return await new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-3000); });
    child.on("error", error => { clearTimeout(timer); reject(error); });
    child.on("close", code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || command + " exited with code " + code));
    });
  });
}
async function waitForOutput(job, promptId) {
  const deadline = Date.now() + MAX_JOB_MS;
  while (Date.now() < deadline) {
    if (job.cancelled) throw new Error("AI generation was cancelled.");
    const response = await fetch(COMFY_URL + "/history/" + encodeURIComponent(promptId), { signal: job.controller.signal });
    if (response.ok) {
      const history = await response.json();
      const record = history[promptId];
      if (record?.status?.status_str === "error" || record?.status?.messages?.some(m => m[0] === "execution_error")) {
        throw new Error("The AI workflow failed. Check the ComfyUI worker logs, missing custom nodes and model files.");
      }
      if (record?.outputs) {
        const output = record.outputs[String(OUTPUT_NODE)];
        const files = [];
        const visit = value => {
          if (!value || typeof value !== "object") return;
          if (Array.isArray(value)) return value.forEach(visit);
          if (typeof value.filename === "string" && /\.(mp4|mov|webm|m4v)$/i.test(value.filename)) files.push(value);
          Object.values(value).forEach(visit);
        };
        visit(output);
        if (files.length) return files[0];
        if (record.status?.completed) throw new Error("The workflow finished without an MP4 result. Check AI_OUTPUT_NODE_ID.");
      }
    }
    const elapsed = Date.now() - job.startedAt;
    job.progress = Math.min(88, 25 + Math.round(elapsed / MAX_JOB_MS * 63));
    job.message = "AI is generating the expanded scene. Longer clips take more GPU time.";
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, POLL_MS);
      job.controller.signal.addEventListener("abort", () => { clearTimeout(timer); reject(new Error("AI generation was cancelled.")); }, { once: true });
    });
  }
  throw new Error("AI generation exceeded the configured time limit.");
}
async function executeJob(job) {
  job.status = "processing";
  job.progress = 8;
  job.message = "Preparing the AI workflow.";
  job.startedAt = Date.now();
  job.controller = new AbortController();
  let uploaded = null;
  let generated = null;
  try {
    const workflow = structuredClone(workflowTemplate);
    uploaded = await uploadToComfy(job.inputPath, path.basename(job.inputPath));
    getNode(workflow, VIDEO_NODE, VIDEO_FIELD)[VIDEO_FIELD] = uploaded.name;
    const [rw, rh] = ratioParts(job.width, job.height);
    getNode(workflow, RATIO_W_NODE, RATIO_W_FIELD)[RATIO_W_FIELD] = rw;
    getNode(workflow, RATIO_H_NODE, RATIO_H_FIELD)[RATIO_H_FIELD] = rh;
    getNode(workflow, PROMPT_NODE, PROMPT_FIELD)[PROMPT_FIELD] = job.prompt || DEFAULT_PROMPT;
    job.progress = 20;
    job.message = "Submitting the LTX 2.3 video-outpainting workflow.";
    const queued = await fetch(COMFY_URL + "/prompt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: workflow, client_id: job.id }),
      signal: AbortSignal.timeout(30000)
    });
    const queueResult = await queued.json().catch(() => ({}));
    if (!queued.ok || !queueResult.prompt_id) {
      const detail = queueResult.error?.message || (queueResult.node_errors ? JSON.stringify(queueResult.node_errors).slice(0, 1200) : "");
      throw new Error("ComfyUI rejected the workflow" + (detail ? ": " + detail : ". Check model and custom-node installation."));
    }
    job.promptId = queueResult.prompt_id;
    job.message = "The AI model is generating the new background. This can take several minutes.";
    generated = await waitForOutput(job, queueResult.prompt_id);
    const params = new URLSearchParams({ filename: generated.filename, subfolder: generated.subfolder || "", type: generated.type || "output" });
    const resultResponse = await fetch(COMFY_URL + "/view?" + params, { signal: job.controller.signal });
    if (!resultResponse.ok) throw new Error("ComfyUI finished but could not return the generated video.");
    const rawPath = path.join(job.directory, "generated-source.mp4");
    const raw = Buffer.from(await resultResponse.arrayBuffer());
    if (!raw.length || raw.length > 1024 * 1024 * 1024) throw new Error("The generated video is empty or exceeds the 1 GB output limit.");
    await fs.promises.writeFile(rawPath, raw);
    job.progress = 92;
    job.message = "Encoding the result to the exact selected dimensions.";
    const finalPath = path.join(job.directory, "reframe-ai-outpaint.mp4");
    await runCommand("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-y", "-i", rawPath,
      "-map", "0:v:0", "-map", "0:a?", "-vf", "scale=" + job.width + ":" + job.height + ":force_original_aspect_ratio=increase:flags=lanczos,crop=" + job.width + ":" + job.height + ",setsar=1",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", finalPath
    ], Math.min(MAX_JOB_MS, 15 * 60 * 1000));
    const outputStat = await stat(finalPath);
    if (!outputStat.size) throw new Error("The final MP4 encoding produced an empty file.");
    job.outputPath = finalPath;
    job.status = "completed";
    job.progress = 100;
    job.message = "Your AI-outpainted video is ready.";
    job.completedAt = Date.now();
  } catch (error) {
    job.status = job.cancelled ? "cancelled" : "failed";
    job.error = error.message || "AI outpainting failed.";
    job.message = job.status === "cancelled" ? "AI generation was cancelled." : "AI generation could not be completed.";
    job.completedAt = Date.now();
  } finally {
    job.controller = null;
    if (uploaded) await removeComfyFile(COMFY_INPUT_DIR, { filename: uploaded.name, subfolder: uploaded.subfolder });
    if (generated) await removeComfyFile(COMFY_OUTPUT_DIR, generated);
    if (job.status !== "completed" && job.directory) await rm(job.directory, { recursive: true, force: true }).catch(() => {});
    activeJobs -= 1;
    processQueue();
  }
}
function processQueue() {
  while (activeJobs < MAX_CONCURRENT && queue.length) {
    const job = queue.shift();
    if (!job || job.cancelled) continue;
    activeJobs += 1;
    executeJob(job);
  }
}
async function createJob(req, res) {
  const width = Number(req.headers["x-target-width"]);
  const height = Number(req.headers["x-target-height"]);
  if (![width, height].every(n => Number.isInteger(n) && n >= 144 && n <= 3840 && n % 2 === 0) || width * height > 3840 * 2160) {
    return json(res, 400, { error: "The requested output dimensions are not supported." });
  }
  const declared = Number(req.headers["content-length"]);
  if (declared > MAX_BYTES) return json(res, 413, { error: "The source video exceeds the " + Math.round(MAX_BYTES / 1048576) + " MB AI upload limit." });
  if (queue.length >= MAX_QUEUE) return json(res, 503, { error: "The AI worker queue is full. Please try again later." });
  const id = randomUUID();
  const directory = await mkdtemp(path.join(os.tmpdir(), "reframe-ai-"));
  const inputPath = path.join(directory, safeName(req.headers["x-file-name"]));
  let received = 0;
  try {
    const limiter = new Transform({
      transform(chunk, encoding, callback) {
        received += chunk.length;
        if (received > MAX_BYTES) callback(new Error("The source video exceeds the configured AI upload limit."));
        else callback(null, chunk);
      }
    });
    await pipe(req, limiter, fs.createWriteStream(inputPath, { flags: "wx" }));
    if (!received) throw new Error("The uploaded video is empty.");
    const prompt = String(req.headers["x-scene-prompt"] || "").trim().slice(0, 2000);
    const job = { id, width, height, prompt, directory, inputPath, status: "queued", progress: 2, message: "Video uploaded. Waiting for GPU capacity.", createdAt: Date.now(), cancelled: false };
    jobs.set(id, job);
    queue.push(job);
    processQueue();
    return json(res, 202, publicJob(job));
  } catch (error) {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
    return json(res, 400, { error: error.message || "The source video could not be uploaded." });
  }
}
function handleJobRoute(req, res, pathname) {
  const match = pathname.match(/^\/api\/ai-jobs\/([a-f0-9-]+)(?:\/(result))?$/i);
  if (!match) return false;
  const job = jobs.get(match[1]);
  if (!job) { json(res, 404, { error: "This AI job has expired or does not exist." }); return true; }
  if (req.method === "GET" && !match[2]) { json(res, 200, publicJob(job)); return true; }
  if (req.method === "GET" && match[2]) {
    if (job.status !== "completed" || !job.outputPath) { json(res, 409, { error: "The AI video is not ready yet." }); return true; }
    const size = fs.statSync(job.outputPath).size;
    res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": size, "Content-Disposition": 'attachment; filename="reframe-ai-outpaint.mp4"', "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    fs.createReadStream(job.outputPath).pipe(res);
    return true;
  }
  if (req.method === "DELETE") {
    if (job.status === "queued") {
      job.cancelled = true;
      job.status = "cancelled";
      job.message = "AI generation was cancelled.";
      const index = queue.indexOf(job);
      if (index >= 0) queue.splice(index, 1);
      rm(job.directory, { recursive: true, force: true }).catch(() => {});
    } else if (job.status === "processing") {
      job.cancelled = true;
      job.controller?.abort();
      fetch(COMFY_URL + "/interrupt", { method: "POST" }).catch(() => {});
    }
    json(res, 200, publicJob(job));
    return true;
  }
  json(res, 405, { error: "Method not allowed." });
  return true;
}
const server = http.createServer(async (req, res) => {
  if (!cors(req, res)) return json(res, 403, { error: "This website is not allowed to use the AI video service." });
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  const url = new URL(req.url, "http://localhost");
  if (req.method === "GET" && url.pathname === "/health") return json(res, 200, { status: "ok", service: "reframe-ai-outpaint", activeJobs, queuedJobs: queue.length, workflowConfigured: Boolean(workflowTemplate) });
  if (!authorized(req)) return json(res, 401, { error: "AI worker authorization failed." });
  if (req.method === "POST" && rateLimited(req)) return json(res, 429, { error: "Too many AI submissions. Please try again later." });
  if (req.method === "POST" && url.pathname === "/api/ai-jobs") return createJob(req, res);
  if (handleJobRoute(req, res, url.pathname)) return;
  return json(res, 404, { error: "Not found." });
});

if (!ACCESS_TOKEN) {
  console.error("AI_ACCESS_TOKEN is required. Refusing to start an unauthenticated GPU worker.");
  process.exit(1);
}
try {
  if (!WORKFLOW_PATH) throw new Error("AI_WORKFLOW_PATH is required.");
  workflowTemplate = JSON.parse(await readFile(WORKFLOW_PATH, "utf8"));
  if (!workflowTemplate || typeof workflowTemplate !== "object" || Array.isArray(workflowTemplate)) throw new Error("The ComfyUI API workflow must be a node object.");
  getNode(workflowTemplate, VIDEO_NODE, VIDEO_FIELD);
  getNode(workflowTemplate, RATIO_W_NODE, RATIO_W_FIELD);
  getNode(workflowTemplate, RATIO_H_NODE, RATIO_H_FIELD);
  getNode(workflowTemplate, PROMPT_NODE, PROMPT_FIELD);
  if (!workflowTemplate[String(OUTPUT_NODE)]) throw new Error("The configured output node does not exist in the API workflow.");
} catch (error) {
  console.error("Could not load AI workflow:", error.message);
  process.exit(1);
}
if (process.env.AI_WORKER_VALIDATE_ONLY === "1") {
  console.log("AI workflow configuration is valid.");
  process.exit(0);
}
setInterval(() => {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of jobs) {
    if (job.completedAt && job.completedAt < cutoff) {
      jobs.delete(id);
      if (job.directory) rm(job.directory, { recursive: true, force: true }).catch(() => {});
    }
  }
}, 10 * 60 * 1000).unref();
server.requestTimeout = 10 * 60 * 1000;
server.headersTimeout = 30000;
server.listen(PORT, "0.0.0.0", () => console.log("Reframe asynchronous AI worker listening on " + PORT));
