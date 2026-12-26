import http from "node:http";
import https from "node:https";
import dns from "node:dns/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { pipeline, Transform } from "node:stream";
import { promisify } from "node:util";
import { spawn } from "node:child_process";

const pipe = promisify(pipeline);
const PORT = Number(process.env.PORT || 8080);
const MAX_BYTES = Number(process.env.REFRAME_MAX_UPLOAD_MB || 100) * 1024 * 1024;
const MAX_OUTPUT_PIXELS = Number(process.env.REFRAME_MAX_OUTPUT_PIXELS || 1920 * 1920);
const MAX_JOB_MS = 15 * 60 * 1000;
const ALLOWED_ORIGIN = process.env.REFRAME_ALLOWED_ORIGIN || "https://chrishowardfm-crypto.github.io";
const MAX_CONCURRENT = Number(process.env.REFRAME_MAX_CONCURRENT || 1);
const RATE_LIMIT = Number(process.env.REFRAME_RATE_LIMIT || 10);
const rate = new Map();
let activeJobs = 0;

function sendJson(res, status, data) {
  if (res.headersSent) return res.destroy();
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
}
function cors(req, res) {
  const origin = req.headers.origin;
  if (origin && origin !== ALLOWED_ORIGIN) return false;
  if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-File-Name");
  res.setHeader("Access-Control-Expose-Headers", "Content-Disposition, Content-Length");
  res.setHeader("Access-Control-Max-Age", "600");
  return true;
}
function limited(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "");
  const ip = forwarded ? forwarded.split(",").at(-1).trim() : (req.socket.remoteAddress || "unknown");
  const now = Date.now();
  const item = rate.get(ip) || { start: now, count: 0 };
  if (now - item.start > 3600000) { item.start = now; item.count = 0; }
  item.count += 1;
  rate.set(ip, item);
  if (rate.size > 5000) for (const [key, value] of rate) if (now - value.start > 3600000) rate.delete(key);
  return item.count > RATE_LIMIT;
}
function privateIp(address) {
  if (net.isIPv4(address)) {
    const p = address.split(".").map(Number), a = p[0], b = p[1];
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
  }
  const ip = address.toLowerCase();
  return ip === "::" || ip === "::1" || ip.startsWith("fc") || ip.startsWith("fd") ||
    /^fe[89ab]/.test(ip) || ip.startsWith("ff") || ip.startsWith("::ffff:") || ip === "2001:db8::";
}
async function resolvePublic(hostname) {
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) throw new Error("Private and local addresses are not allowed.");
  if (net.isIP(hostname)) {
    if (privateIp(hostname)) throw new Error("Private and local addresses are not allowed.");
    return { address: hostname, family: net.isIP(hostname) };
  }
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!records.length || records.some((record) => privateIp(record.address))) throw new Error("The video host resolves to a private or restricted network address.");
  return records[0];
}
function safeName(value, fallback) {
  const name = path.basename(String(value || fallback)).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100);
  return name && /\.[a-z0-9]{2,5}$/i.test(name) ? name : fallback;
}
function requestPublicVideo(rawUrl, redirects = 0) {
  return new Promise(async (resolve, reject) => {
    try {
      if (redirects > 5) throw new Error("The video URL redirected too many times.");
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new Error("Only public HTTPS video URLs are supported.");
      const address = await resolvePublic(parsed.hostname);
      const request = https.request({
        protocol: "https:", hostname: parsed.hostname, servername: parsed.hostname,
        port: parsed.port || 443, path: parsed.pathname + parsed.search, method: "GET",
        lookup: (_host, _options, callback) => callback(null, address.address, address.family),
        headers: { "User-Agent": "ReframeVideoConverter/1.0", Accept: "video/*,application/octet-stream;q=0.9,*/*;q=0.1" },
      }, (response) => {
        const status = response.statusCode || 0;
        if ([301,302,303,307,308].includes(status)) {
          const location = response.headers.location;
          response.resume();
          if (!location) return reject(new Error("The video host returned an invalid redirect."));
          return requestPublicVideo(new URL(location, parsed).href, redirects + 1).then(resolve, reject);
        }
        if (status < 200 || status >= 300) {
          response.resume();
          return reject(new Error("The video host returned HTTP " + status + "."));
        }
        const type = String(response.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
        if (type && !type.startsWith("video/") && type !== "application/octet-stream" && type !== "binary/octet-stream") {
          response.resume();
          return reject(new Error("That link is a web page, not a direct video file."));
        }
        const length = Number(response.headers["content-length"]);
        if (length > MAX_BYTES) {
          response.resume();
          return reject(new Error("The video is larger than the " + Math.round(MAX_BYTES / 1024 / 1024) + " MB limit."));
        }
        let filename = "imported-video.mp4";
        try { filename = safeName(decodeURIComponent(parsed.pathname.split("/").pop() || ""), filename); } catch {}
        resolve({ response, type: type || "video/mp4", length, filename });
      });
      request.setTimeout(30000, () => request.destroy(new Error("The video host took too long to respond.")));
      request.on("error", reject);
      request.end();
    } catch (error) { reject(error); }
  });
}
async function handleImport(res, url) {
  let upstream;
  try {
    const target = url.searchParams.get("url");
    if (!target) throw new Error("Add a direct video URL.");
    upstream = await requestPublicVideo(target);
  } catch (error) { return sendJson(res, 400, { error: error.message || "Could not retrieve that video URL." }); }
  res.writeHead(200, {
    "Content-Type": upstream.type,
    ...(upstream.length ? { "Content-Length": upstream.length } : {}),
    "Content-Disposition": "attachment; filename=\"" + upstream.filename + "\"",
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
  });
  let received = 0;
  upstream.response.on("data", (chunk) => {
    received += chunk.length;
    if (received > MAX_BYTES) { upstream.response.destroy(); res.destroy(); }
  });
  upstream.response.on("error", () => res.destroy());
  upstream.response.pipe(res);
}
function runFfmpeg(input, output, width, height, fps) {
  return new Promise((resolve, reject) => {
    const filter = "[0:v]split=2[bg][fg];[bg]scale=" + width + ":" + height +
      ":force_original_aspect_ratio=increase,crop=" + width + ":" + height +
      ",boxblur=18:9,eq=brightness=-0.15[bgv];[fg]scale=" + width + ":" + height +
      ":force_original_aspect_ratio=decrease[fgv];[bgv][fgv]overlay=(W-w)/2:(H-h)/2,format=yuv420p[v]";
    const args = [
      "-hide_banner", "-loglevel", "error", "-y", "-i", input,
      "-filter_complex_threads", "1", "-filter_complex", filter, "-map", "[v]", "-map", "0:a?",
      "-c:v", "libx264", "-preset", "ultrafast", "-crf", "24",
      "-threads", "1", "-r", String(fps), "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", output,
    ];
    const child = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    let errorText = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), MAX_JOB_MS);
    child.stderr.on("data", (chunk) => { errorText = (errorText + chunk.toString()).slice(-4000); });
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(errorText.trim() || (code === null ? "Video conversion timed out." : "FFmpeg exited with code " + code + ".")));
    });
  });
}
async function handleConvert(req, res, url) {
  if (activeJobs >= MAX_CONCURRENT) return sendJson(res, 503, { error: "The converter is busy. Please try again shortly." });
  const width = Number(url.searchParams.get("width"));
  const height = Number(url.searchParams.get("height"));
  const fps = Number(url.searchParams.get("fps") || 30);
  if (![width,height].every((v) => Number.isInteger(v) && v >= 144 && v <= 3840 && v % 2 === 0) ||
      width * height > MAX_OUTPUT_PIXELS || ![24,25,30,50,60].includes(fps)) {
    return sendJson(res, 400, { error: "Choose a supported even-pixel output size and frame rate." });
  }
  const declared = Number(req.headers["content-length"]);
  if (declared > MAX_BYTES) return sendJson(res, 413, { error: "The source video is larger than the " + Math.round(MAX_BYTES / 1024 / 1024) + " MB limit." });
  activeJobs += 1;
  let directory;
  try {
    directory = await mkdtemp(path.join(os.tmpdir(), "reframe-"));
    const input = path.join(directory, safeName(req.headers["x-file-name"], "source.mp4"));
    const output = path.join(directory, "reframe-output.mp4");
    let received = 0;
    const limiter = new Transform({
      transform(chunk, encoding, callback) {
        received += chunk.length;
        if (received > MAX_BYTES) callback(new Error("The source video is larger than the " + Math.round(MAX_BYTES / 1024 / 1024) + " MB limit."));
        else callback(null, chunk);
      },
    });
    await pipe(req, limiter, fs.createWriteStream(input, { flags: "wx" }));
    if (!received) throw new Error("The uploaded video is empty.");
    await runFfmpeg(input, output, width, height, fps);
    const outputStat = await stat(output);
    res.writeHead(200, {
      "Content-Type": "video/mp4", "Content-Length": outputStat.size,
      "Content-Disposition": "attachment; filename=\"reframe-output.mp4\"",
      "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
    });
    await pipe(fs.createReadStream(output), res);
  } catch (error) {
    if (!res.headersSent) sendJson(res, 400, { error: error.message || "Video conversion failed." });
    else res.destroy(error);
  } finally {
    activeJobs -= 1;
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}
const server = http.createServer(async (req, res) => {
  if (!cors(req, res)) return sendJson(res, 403, { error: "This website is not allowed to use the converter service." });
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  const url = new URL(req.url, "http://localhost");
  if (req.method === "GET" && url.pathname === "/health") return sendJson(res, 200, { status: "ok", service: "reframe-ffmpeg", activeJobs });
  if (limited(req)) return sendJson(res, 429, { error: "Too many requests. Please try again later." });
  if (req.method === "GET" && url.pathname === "/api/import") return handleImport(res, url);
  if (req.method === "POST" && url.pathname === "/api/convert") return handleConvert(req, res, url);
  return sendJson(res, 404, { error: "Not found." });
});
server.requestTimeout = MAX_JOB_MS + 60000;
server.headersTimeout = 30000;
server.listen(PORT, "0.0.0.0", () => console.log("Reframe FFmpeg service listening on " + PORT));
