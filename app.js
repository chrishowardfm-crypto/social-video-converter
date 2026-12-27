import { PLATFORMS, getFormatDimensions } from "./platforms.js";
import { selectSubjectCandidate, smoothSubjectTrack } from "./subject-tracking.js?v=2";

const API_BASE = (document.querySelector('meta[name="reframe-api-base"]')?.content || "").trim().replace(/\/+$/, "");

const MAX_FILE_BYTES = 100 * 1024 * 1024;
const ALLOWED_EXTENSIONS = /\.(mp4|mov|webm|m4v|mkv|ogv|ogg)(?:$|[?#])/i;
const state = {
  file: null,
  sourceUrl: null,
  outputUrl: null,
  platform: null,
  format: null,
  recorder: null,
  rafId: null,
  cancelled: false,
  audioContext: null,
  audioSource: null,
  audioDestination: null,
  apiRequest: null,
  framingMode: "smart-fit",
  subjectTrack: [],
  analysisWorker: null,
  cancelAnalysisWorker: null,
  outputFileHandle: null,
  outputDiskStream: null,
  outputWritable: null,
  worker: null,
  cancelWorker: null,
  jobId: 0,
  aiAbortController: null,
};

const $ = (selector) => document.querySelector(selector);
const elements = {
  dropZone: $("#drop-zone"),
  fileInput: $("#file-input"),
  browseButton: $("#browse-button"),
  urlForm: $("#url-form"),
  urlInput: $("#video-url"),
  importButton: $("#import-button"),
  videoDetails: $("#video-details"),
  sourcePreview: $("#source-preview"),
  sourceName: $("#source-name"),
  sourceMeta: $("#source-meta"),
  platformList: $("#platform-list"),
  formatSection: $("#format-section"),
  formatTitle: $("#format-title"),
  formatHint: $("#format-hint"),
  formatList: $("#format-list"),
  resolutionSelect: $("#resolution-select"),
  codecSelect: $("#codec-select"),
  framingSelect: $("#framing-select"),
  aiExpansion: $("#ai-expansion"),
  aiExpansionLimit: $("#ai-expansion-limit"),
  convertButton: $("#convert-button"),
  progressSection: $("#progress-section"),
  progressLabel: $("#progress-label"),
  progressTime: $("#progress-time"),
  progressFill: $("#progress-fill"),
  progressSubtext: $("#progress-subtext"),
  renderPreview: $("#render-preview"),
  cancelButton: $("#cancel-button"),
  resultSection: $("#result-section"),
  resultPreview: $("#result-preview"),
  resultSummary: $("#result-summary"),
  resultSize: $("#result-size"),
  resultDimensions: $("#result-dimensions"),
  resultFormat: $("#result-format"),
  downloadButton: $("#download-button"),
  errorMessage: $("#error-message"),
};

function showError(message) {
  elements.errorMessage.textContent = message;
  elements.errorMessage.classList.remove("hidden");
}

function clearError() {
  elements.errorMessage.textContent = "";
  elements.errorMessage.classList.add("hidden");
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "Unknown size";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return "0:00";
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function renderPlatforms() {
  elements.platformList.innerHTML = PLATFORMS.map((platform) => `
    <button class="platform-card" type="button" data-platform="${platform.id}" aria-pressed="false">
      <span class="platform-icon ${platform.iconClass}" aria-hidden="true">${platform.icon}</span>
      <span>${platform.name}</span>
    </button>
  `).join("");
}

function renderFormats() {
  const platform = PLATFORMS.find((item) => item.id === state.platform);
  if (!platform) {
    elements.formatSection.classList.add("hidden");
    return;
  }
  if (!state.format || !platform.formats.some((item) => item.id === state.format)) state.format = platform.formats[0].id;
  const selectedFormat = platform.formats.find((item) => item.id === state.format);
  elements.formatTitle.textContent = `${platform.name} format`;
  elements.formatHint.textContent = platform.note;
  elements.formatList.innerHTML = platform.formats.map((format) => `
    <button class="format-card ${format.id === state.format ? "selected" : ""}" type="button" data-format="${format.id}" aria-pressed="${format.id === state.format}">
      <span class="ratio-icon"><span style="width:${ratioIconSize(format).width}px;height:${ratioIconSize(format).height}px"></span></span>
      <span class="format-copy"><strong>${format.name}</strong><small>${format.ratio} · ${format.width} × ${format.height}</small></span>
      <span class="radio-dot" aria-hidden="true"></span>
    </button>
  `).join("");
  renderResolutions(selectedFormat);
  elements.formatSection.classList.remove("hidden");
}

function ratioIconSize(format) {
  const ratio = format.width / format.height;
  return ratio >= 1 ? { width: 22, height: Math.max(10, Math.round(22 / ratio)) } : { width: Math.max(10, Math.round(18 * ratio)), height: 18 };
}

function renderResolutions(format) {
  const defaultResolution = format.resolutions.includes(1080) ? 1080 : format.resolutions[0];
  const options = format.resolutions.map((size) => {
    const label = format.resolutionAxis === "width" ? `${size}w` : size >= 2160 ? "4K" : `${size}p`;
    const selected = size === defaultResolution;
    return `<option value="${size}" ${selected ? "selected" : ""}>${label} · ${getFormatDimensions(format, size).width} × ${getFormatDimensions(format, size).height}</option>`;
  });
  elements.resolutionSelect.innerHTML = options.join("");
}

function supportedRecorderTypes() {
  if (!window.MediaRecorder || typeof MediaRecorder.isTypeSupported !== "function") return [];
  return [
    { mime: "video/mp4;codecs=avc1.42E01E,mp4a.40.2", label: "MP4 · H.264" },
    { mime: "video/mp4", label: "MP4 · browser codec" },
    { mime: "video/webm;codecs=vp9,opus", label: "WebM · VP9" },
    { mime: "video/webm;codecs=vp8,opus", label: "WebM · VP8" },
  ].filter((type) => MediaRecorder.isTypeSupported(type.mime));
}

function setCodecOptions() {
  elements.codecSelect.innerHTML = '<option value="mp4">MP4 · H.264 (WebCodecs)</option>';
  elements.convertButton.disabled = !state.file || !state.platform;
}

function getSelectedRecorderType() {
  return supportedRecorderTypes()[Number(elements.codecSelect.value)];
}

async function loadFile(file) {
  clearError();
  if (!file) return;
  if (!file.type.startsWith("video/") && !ALLOWED_EXTENSIONS.test(file.name)) {
    showError("That file doesn’t look like a supported video. Choose an MP4, MOV, WebM, M4V, MKV or Ogg video.");
    return;
  }
  if (file.size > MAX_FILE_BYTES) {
    showError("This file is larger than the 100 MB limit. Try a smaller export or lower the source resolution.");
    return; 
  }
  if (!file.size) {
    showError("This video file is empty."); 
    return;
  }
  const loadJobId = ++state.jobId;
  state.cancelled = true;
  abortDiskOutput();
  if (state.cancelAnalysisWorker) state.cancelAnalysisWorker();
  if (state.cancelWorker) state.cancelWorker();
  else if (state.worker) state.worker.terminate();
  state.worker = null;
  resetProcessingUI();
  if (loadJobId !== state.jobId) return;
  if (state.apiRequest) state.apiRequest.abort();
  if (state.aiAbortController) state.aiAbortController.abort();
  state.aiAbortController = null;
  state.subjectTrack = [];
  if (state.recorder) {
    state.cancelled = true;
    if (state.rafId) cancelAnimationFrame(state.rafId);
    if (state.recorder.state === "recording") state.recorder.stop();
    resetProcessingUI();
  }
  clearOutput();
  cleanupSource();
  state.file = file;
  state.sourceUrl = URL.createObjectURL(file);
  elements.sourcePreview.src = state.sourceUrl;
  elements.sourceName.textContent = file.name;
  elements.sourceMeta.textContent = "Reading video details…";
  elements.videoDetails.classList.remove("hidden");
  elements.formatSection.classList.add("hidden");
  elements.resultSection.classList.add("hidden");
  elements.progressSection.classList.add("hidden");
  elements.sourcePreview.onloadedmetadata = () => {
    const video = elements.sourcePreview;
    if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration)) {
      showError("This video’s metadata couldn’t be read. It may be damaged or encoded with an unsupported codec.");
      return;
    }
    const seconds = formatTime(video.duration);
    elements.sourceMeta.textContent = `${video.videoWidth} × ${video.videoHeight} · ${seconds} · ${formatBytes(file.size)}`;
    if (state.platform) renderFormats();
    updateAiExpansionAvailability();
    setCodecOptions();
  };
  elements.sourcePreview.onerror = () => showError("Your browser can’t decode this video. Try an H.264 MP4 or WebM file in a current desktop browser.");
  setCodecOptions();
}

function abortDiskOutput() {
  const stream = state.outputDiskStream;
  state.outputDiskStream = null;
  state.outputFileHandle = null;
  state.outputWritable = null;
  if (stream) {
    try { stream.abort(new Error("Video export cancelled")).catch(() => {}); } catch {}
  }
}

function cleanupSource() {
  elements.sourcePreview.pause();
  elements.sourcePreview.removeAttribute("src");
  elements.sourcePreview.load();
  if (state.sourceUrl) URL.revokeObjectURL(state.sourceUrl);
  state.sourceUrl = null;
  state.file = null;
}

function choosePlatform(id) {
  state.platform = id;
  state.format = null;
  for (const button of elements.platformList.querySelectorAll(".platform-card")) {
    const selected = button.dataset.platform === id;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  }
  renderFormats();
  setCodecOptions();
}

async function importDirectUrl(rawUrl) {
  clearError();
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    showError("Enter a complete direct video URL, starting with https://.");
    return;
  }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
    showError("Only public HTTP or HTTPS video URLs are supported. URLs with embedded credentials are not allowed.");
    return;
  }
  if (isPrivateOrLocalHost(url.hostname)) {
    showError("Local and private-network addresses aren’t accepted. Use a publicly accessible video URL.");
    return;
  }
  if (API_BASE) {
    elements.importButton.disabled = true;
    elements.importButton.setAttribute("aria-label", "Importing video");
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 120_000);
    try {
      const response = await fetch(API_BASE + "/api/import?url=" + encodeURIComponent(url.href), { signal: controller.signal });
      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        throw new Error(detail.error || "The video service could not import that URL.");
      }
      const blob = await response.blob();
      if (!blob.size || blob.size > MAX_FILE_BYTES) throw new Error("The imported video is empty or larger than the 100 MB limit.");
      const disposition = response.headers.get("content-disposition") || "";
      const filenameMatch = disposition.match(/filename="([^"]+)"/i);
      const filename = filenameMatch?.[1] || "imported-video.mp4";
      await loadFile(new File([blob], filename, { type: blob.type || "video/mp4" }));
      elements.urlInput.value = "";
    } catch (error) {
      showError(error.name === "AbortError" ? "The video import timed out. Try a smaller direct video file." : error.message || "Could not import that video URL.");
    } finally {
      clearTimeout(timeoutId);
      elements.importButton.disabled = false;
      elements.importButton.setAttribute("aria-label", "Import video URL");
    }
    return;
  }
  // Some legitimate CDN links use opaque paths or signed query strings.
  // Validate the response MIME type after fetching instead of requiring a file suffix.
  elements.importButton.disabled = true;
  elements.importButton.setAttribute("aria-label", "Importing video");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45_000);
  try {
    const response = await fetch(url.href, { mode: "cors", credentials: "omit", redirect: "follow", signal: controller.signal });
    if (!response.ok) throw new Error(`The video host returned HTTP ${response.status}.`);
    const responseType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (responseType && !responseType.startsWith("video/") && responseType !== "application/octet-stream" && responseType !== "binary/octet-stream") {
      throw new Error("The link points to a web page or unsupported file, not a video.");
    }
    const finalUrl = new URL(response.url || url.href);
    const inferredType = videoMimeFromUrl(finalUrl) || videoMimeFromUrl(url);
    const type = responseType?.startsWith("video/") ? responseType : inferredType || "video/mp4";
    const declaredLength = Number(response.headers.get("content-length"));
    if (declaredLength > MAX_FILE_BYTES) throw new Error("This link's video is larger than the 100 MB limit.");
    const reader = response.body?.getReader();
    if (!reader) throw new Error("The browser couldn’t read this link. Try downloading the video and choosing it from your device.");
    const chunks = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_FILE_BYTES) {
        await reader.cancel();
        throw new Error("This link's video is larger than the 100 MB limit.");
      }
      chunks.push(value);
    }
    const fileName = fileNameFromUrl(finalUrl) || fileNameFromUrl(url) || `imported-video.${extensionForMime(type)}`;
    const file = new File(chunks, fileName, { type });
    await loadFile(file);
    elements.urlInput.value = "";
  } catch (error) {
    if (error.name === "AbortError") {
      showError("The link took too long to respond. Try a smaller file or download it to your device first.");
    } else if (error instanceof TypeError) {
      showError("This video host blocks browser access (CORS). Download the video if you’re authorized, then choose the file from your device.");
    } else {
      showError(error.message || "Couldn’t import that video URL.");
    }
  } finally {
    clearTimeout(timeout);
    elements.importButton.disabled = false;
    elements.importButton.setAttribute("aria-label", "Import video URL");
  }
}

function isPrivateOrLocalHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:")) return true;
  const parts = host.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d+$/.test(part) && Number(part) <= 255)) return false;
  const [a, b] = parts.map(Number);
  return a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a === 0;
}

function fileNameFromUrl(url) {
  let name = url.pathname.split("/").pop() || "";
  try { name = decodeURIComponent(name); } catch { /* Keep the encoded filename. */ }
  return name && ALLOWED_EXTENSIONS.test(name) ? name : "";
}

function videoMimeFromUrl(url) {
  const extension = (url.pathname.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();
  return ({
    mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime",
    webm: "video/webm", ogv: "video/ogg", ogg: "video/ogg", mkv: "video/x-matroska",
  })[extension] || "";
}

function extensionForMime(mime) {
  if (mime.includes("quicktime")) return "mov";
  if (mime.includes("webm")) return "webm";
  if (mime.includes("ogg")) return "ogv";
  if (mime.includes("matroska")) return "mkv";
  return "mp4";
}

function createCanvasFrame(video, context, width, height, timestamp = video.currentTime) {
  const sourceWidth = video.videoWidth;
  const sourceHeight = video.videoHeight;
  if (!sourceWidth || !sourceHeight) throw new Error("The source video has no readable frame dimensions.");
  context.save();
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.clearRect(0, 0, width, height);
  context.fillStyle = "#111";
  context.fillRect(0, 0, width, height);

  const sourceRatio = sourceWidth / sourceHeight;
  const targetRatio = width / height;
  if (state.framingMode === "smart-fill") {
    const cropWidth = sourceRatio > targetRatio ? sourceHeight * targetRatio : sourceWidth;
    const cropHeight = sourceRatio > targetRatio ? sourceHeight : sourceWidth / targetRatio;
    const focus = subjectAt(timestamp);
    const centerX = focus.x * sourceWidth;
    const centerY = focus.y * sourceHeight;
    const sx = Math.max(0, Math.min(sourceWidth - cropWidth, centerX - cropWidth / 2));
    const sy = Math.max(0, Math.min(sourceHeight - cropHeight, centerY - cropHeight / 2));
    context.drawImage(video, sx, sy, cropWidth, cropHeight, 0, 0, width, height);
  } else if (state.framingMode === "smart-fit") {
    if (Math.abs(sourceRatio - targetRatio) > 0.01) {
      const backgroundScale = Math.max(width / sourceWidth, height / sourceHeight);
      const backgroundWidth = sourceWidth * backgroundScale;
      const backgroundHeight = sourceHeight * backgroundScale;
      context.filter = "blur(24px) brightness(.58) saturate(.82)";
      context.drawImage(video, (width - backgroundWidth) / 2, (height - backgroundHeight) / 2, backgroundWidth, backgroundHeight);
      context.filter = "none";
    }
    const foregroundScale = Math.min(width / sourceWidth, height / sourceHeight) * 0.97;
    const foregroundWidth = sourceWidth * foregroundScale;
    const foregroundHeight = sourceHeight * foregroundScale;
    context.filter = "brightness(1.025) contrast(1.015)";
    context.drawImage(video, (width - foregroundWidth) / 2, (height - foregroundHeight) / 2, foregroundWidth, foregroundHeight);
    context.filter = "none";
  } else {
    const scale = Math.min(width / sourceWidth, height / sourceHeight);
    const drawWidth = sourceWidth * scale;
    const drawHeight = sourceHeight * scale;
    context.drawImage(video, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
  }
  context.restore();
}

function makeCanvasFrame(video, context, width, height) {
  createCanvasFrame(video, context, width, height, video.currentTime);
}

function subjectAt(timestamp) {
  const points = state.subjectTrack;
  if (!points.length) return { x: 0.5, y: 0.5 };
  if (timestamp <= points[0].time) return points[0];
  if (timestamp >= points[points.length - 1].time) return points[points.length - 1];
  const right = points.findIndex((point) => point.time >= timestamp);
  const a = points[right - 1], b = points[right];
  const ratio = (timestamp - a.time) / Math.max(0.001, b.time - a.time);
  return { x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio };
}

async function analyzeMainSubject(jobId) {
  const video = elements.sourcePreview;
  const duration = video.duration;
  if (!Number.isFinite(duration) || duration <= 0) return [];
  elements.progressSection.classList.remove("hidden");
  elements.formatSection.classList.add("hidden");
  elements.convertButton.disabled = true;
  elements.progressLabel.textContent = "Finding your subject";
  elements.progressSubtext.textContent = "AI face detection is running in a background worker";
  const worker = new Worker("./analysis-worker.js?v=3", { type: "module" });
  state.analysisWorker = worker;
  let rejectPending = null;
  let settled = false;
  const stop = (reason = new Error("Subject analysis cancelled")) => {
    if (settled) return;
    settled = true;
    worker.terminate();
    if (state.analysisWorker === worker) state.analysisWorker = null;
    if (state.cancelAnalysisWorker === stop) state.cancelAnalysisWorker = null;
    if (rejectPending) rejectPending(reason);
  };
  state.cancelAnalysisWorker = stop;
  const waitForMessage = (expectedType) => new Promise((resolve, reject) => {
    rejectPending = reject;
    const onError = (event) => {
      worker.removeEventListener("message", onMessage);
      rejectPending = null;
      reject(new Error(event.message || "The AI analysis worker stopped unexpectedly."));
    };
    const onMessage = (event) => {
      const data = event.data || {};
      if (data.type === "error" || data.type === expectedType) {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        rejectPending = null;
        if (data.type === "error") reject(new Error(data.message || "AI face detection failed."));
        else resolve(data);
      }
    };
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError, { once: true });
  });
  try {
    worker.postMessage({ type: "init" });
    await waitForMessage("ready");
    if (state.cancelled || jobId !== state.jobId) throw new Error("Subject analysis cancelled");
    const previousTime = video.currentTime;
    const count = Math.min(8, Math.max(2, Math.ceil(duration / 20)));
    const points = [];
    try {
      for (let index = 0; index <= count; index++) {
        if (state.cancelled || jobId !== state.jobId) throw new Error("Subject analysis cancelled");
        const time = Math.min(duration - 0.02, (duration * index) / count);
        if (Math.abs(video.currentTime - time) > 0.03) {
          await new Promise((resolve, reject) => {
            const cleanup = () => {
              video.removeEventListener("seeked", done);
              video.removeEventListener("error", fail);
              if (rejectPending === cancelSeek) rejectPending = null;
            };
            const done = () => { cleanup(); resolve(); };
            const fail = () => { cleanup(); reject(new Error("Could not inspect video frame")); };
            const cancelSeek = (reason) => { cleanup(); reject(reason); };
            rejectPending = cancelSeek;
            video.addEventListener("seeked", done, { once: true });
            video.addEventListener("error", fail, { once: true });
            video.currentTime = time;
          });
        }
        const bitmap = await createImageBitmap(video);
        const result = await new Promise((resolve, reject) => {
          rejectPending = reject;
          const onError = (event) => {
            worker.removeEventListener("message", onMessage);
            rejectPending = null;
            reject(new Error(event.message || "The AI analysis worker stopped unexpectedly."));
          };
          const onMessage = (event) => {
            const data = event.data || {};
            if (data.type === "error" || (data.type === "frame-result" && data.index === index)) {
              worker.removeEventListener("message", onMessage);
              worker.removeEventListener("error", onError);
              rejectPending = null;
              if (data.type === "error") reject(new Error(data.message || "AI face detection failed."));
              else resolve(data);
            }
          };
          worker.addEventListener("message", onMessage);
          worker.addEventListener("error", onError, { once: true });
          worker.postMessage({ type: "frame", index, timestamp: time, bitmap }, [bitmap]);
        });
        if (result.point) points.push({ time, x: result.point.x, y: result.point.y, width: result.point.width, height: result.point.height });
        elements.progressFill.style.width = `${Math.round(((index + 1) / (count + 1)) * 12)}%`;
      }
    } finally {
      if (!state.cancelled && jobId === state.jobId && Math.abs(video.currentTime - previousTime) > 0.03) {
        await new Promise((resolve) => {
          video.addEventListener("seeked", resolve, { once: true });
          video.currentTime = previousTime;
        });
      }
    }
    return smoothSubjectTrack(points);
  } finally {
    stop(new Error("Subject analysis finished"));
  }
}

async function finishRecorder(recorder, chunks, mimeType, width, height, platform, format, durationSeconds) {
  if (state.cancelled) return;
  if (!chunks.length) {
    showError("The browser produced an empty video. Try another supported output format.");
    resetProcessingUI();
    return;
  }
  let blob = new Blob(chunks, { type: mimeType || "video/webm" });
  if (!blob.size) {
    showError("The browser produced an empty video. Try another supported output format.");
    resetProcessingUI();
    return;
  }
  if (blob.type.includes("webm") && Number.isFinite(durationSeconds)) {
    blob = await webmWithDuration(blob, durationSeconds);
  }
  clearOutput();
  state.outputUrl = URL.createObjectURL(blob);
  elements.resultPreview.src = state.outputUrl;
  elements.resultSize.textContent = formatBytes(blob.size);
  elements.resultDimensions.textContent = `${width} × ${height} · ${format.ratio}`;
  elements.resultFormat.textContent = formatLabel(blob.type);
  elements.resultSummary.textContent = `${platform.name} · ${format.name}`;
  const extension = blob.type.includes("mp4") ? "mp4" : "webm";
  elements.downloadButton.href = state.outputUrl;
  elements.downloadButton.download = `${safeFilename(state.file.name)}-${platform.id}-${format.id}.${extension}`;
  elements.progressSection.classList.add("hidden");
  elements.resultSection.classList.remove("hidden");
  elements.renderPreview.pause();
  elements.renderPreview.removeAttribute("src");
  elements.renderPreview.load();
  state.recorder = null;
  state.rafId = null;
}

async function webmWithDuration(blob, durationSeconds) {
  const prefix = new Uint8Array(await blob.slice(0, Math.min(blob.size, 4 * 1024 * 1024)).arrayBuffer());
  const readVint = (offset, isId = false) => {
    if (offset >= prefix.length) return null;
    const first = prefix[offset];
    let mask = 0x80;
    let length = 1;
    while (length <= 8 && !(first & mask)) {
      mask >>= 1;
      length++;
    }
    if (length > 8 || offset + length > prefix.length) return null;
    let value = isId ? first : first & (mask - 1);
    for (let index = 1; index < length; index++) value = value * 256 + prefix[offset + index];
    const unknown = !isId && value === 2 ** (7 * length) - 1;
    return { length, value, unknown };
  };
  const readElement = (offset, limit) => {
    const id = readVint(offset, true);
    if (!id) return null;
    const size = readVint(offset + id.length);
    if (!size) return null;
    const dataStart = offset + id.length + size.length;
    const dataEnd = size.unknown ? limit : dataStart + size.value;
    if (dataEnd > limit || dataEnd > prefix.length) return null;
    return { id: id.value, start: offset, sizeStart: offset + id.length, size, dataStart, dataEnd };
  };
  const encodeSize = (value, length) => {
    const max = 2 ** (7 * length) - 1;
    if (value < 0 || value >= max) return null;
    const bytes = new Uint8Array(length);
    let remaining = value;
    for (let index = length - 1; index >= 0; index--) {
      bytes[index] = remaining & 0xff;
      remaining = Math.floor(remaining / 256);
    }
    bytes[0] |= 1 << (8 - length);
    return bytes;
  };

  let offset = 0;
  let segment = null;
  while (offset < prefix.length) {
    const element = readElement(offset, prefix.length);
    if (!element) break;
    if (element.id === 0x18538067) {
      segment = element;
      break;
    }
    offset = element.dataEnd;
  }
  if (!segment) return blob;

  let info = null;
  offset = segment.dataStart;
  const segmentLimit = segment.size.unknown ? prefix.length : segment.dataEnd;
  while (offset < segmentLimit) {
    const element = readElement(offset, segmentLimit);
    if (!element) break;
    if (element.id === 0x1549a966) {
      info = element;
      break;
    }
    if (element.size.unknown) break;
    offset = element.dataEnd;
  }
  if (!info) return blob;

  const infoPayload = prefix.slice(info.dataStart, info.dataEnd);
  let timecodeScale = 1_000_000;
  let durationStart = -1;
  let durationEnd = -1;
  offset = 0;
  while (offset < infoPayload.length) {
    const id = readVintIn(infoPayload, offset, true);
    const size = id && readVintIn(infoPayload, offset + id.length);
    if (!id || !size || size.unknown) break;
    const dataStart = offset + id.length + size.length;
    const end = dataStart + size.value;
    if (end > infoPayload.length) break;
    if (id.value === 0x2ad7b1 && size.value <= 8) {
      let scale = 0n;
      for (let index = dataStart; index < end; index++) scale = (scale << 8n) | BigInt(infoPayload[index]);
      if (scale > 0n) timecodeScale = Number(scale);
    }
    if (id.value === 0x4489) {
      durationStart = offset;
      durationEnd = end;
    }
    offset = end;
  }
  const durationElement = new Uint8Array(11);
  durationElement.set([0x44, 0x89, 0x88]);
  durationElement.set(encodeFloat64(durationSeconds * (1_000_000_000 / timecodeScale)), 3);
  let payloadBytes;
  if (durationStart >= 0) {
    payloadBytes = new Uint8Array(infoPayload.length - (durationEnd - durationStart) + durationElement.length);
    payloadBytes.set(infoPayload.slice(0, durationStart));
    payloadBytes.set(durationElement, durationStart);
    payloadBytes.set(infoPayload.slice(durationEnd), durationStart + durationElement.length);
  } else {
    payloadBytes = new Uint8Array(infoPayload.length + durationElement.length);
    payloadBytes.set(infoPayload);
    payloadBytes.set(durationElement, infoPayload.length);
  }
  const infoSize = encodeSize(payloadBytes.length, info.size.length);
  if (!infoSize) return blob;
  const infoId = prefix.slice(info.start, info.sizeStart);
  const rebuiltInfo = new Blob([infoId, infoSize, payloadBytes]);
  const delta = rebuiltInfo.size - (info.dataEnd - info.start);
  const parts = [];
  if (segment.size.unknown) {
    parts.push(blob.slice(0, info.start), rebuiltInfo, blob.slice(info.dataEnd));
  } else {
    const segmentSize = encodeSize(segment.size.value + delta, segment.size.length);
    if (!segmentSize) return blob;
    parts.push(
      blob.slice(0, segment.sizeStart),
      segmentSize,
      blob.slice(segment.sizeStart + segment.size.length, info.start),
      rebuiltInfo,
      blob.slice(info.dataEnd),
    );
  }
  return new Blob(parts, { type: blob.type });
}

function readVintIn(bytes, offset, isId = false) {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  let mask = 0x80;
  let length = 1;
  while (length <= 8 && !(first & mask)) {
    mask >>= 1;
    length++;
  }
  if (length > 8 || offset + length > bytes.length) return null;
  let value = isId ? first : first & (mask - 1);
  for (let index = 1; index < length; index++) value = value * 256 + bytes[offset + index];
  const unknown = !isId && value === 2 ** (7 * length) - 1;
  return { length, value, unknown };
}

function encodeFloat64(value) {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setFloat64(0, value, false);
  return bytes;
}

function formatLabel(mime) {
  if (mime.includes("mp4")) return mime.includes("avc1") ? "MP4 · H.264" : "MP4 · browser codec";
  if (mime.includes("vp9")) return "WebM · VP9";
  if (mime.includes("vp8")) return "WebM · VP8";
  return "WebM · browser codec";
}

function safeFilename(filename) {
  return filename.replace(/\.[^.]+$/, "").replace(/[^a-z0-9_-]+/gi, "-").replace(/^-|-$/g, "").slice(0, 60) || "video";
}

function clearOutput() {
  if (state.outputUrl) URL.revokeObjectURL(state.outputUrl);
  state.outputUrl = null;
  elements.resultPreview.removeAttribute("src");
  elements.resultPreview.load();
}

function resetProcessingUI() {
  elements.progressSection.classList.add("hidden");
  elements.convertButton.disabled = !state.file || !state.platform;
  elements.renderPreview.pause();
  elements.renderPreview.removeAttribute("src");
  elements.renderPreview.load();
  state.recorder = null;
  state.rafId = null;
}

async function convertWithBackend(platform, format, width, height) {
  state.cancelled = false;
  elements.convertButton.disabled = true;
  elements.formatSection.classList.add("hidden");
  elements.resultSection.classList.add("hidden");
  elements.progressSection.classList.remove("hidden");
  elements.progressLabel.textContent = "Uploading your video";
  elements.progressSubtext.textContent = "Sending the source to the fast FFmpeg converter";
  elements.progressFill.style.width = "0%";
  elements.progressTime.textContent = "Preparing…";

  const xhr = new XMLHttpRequest();
  state.apiRequest = xhr;
  xhr.open("POST", API_BASE + "/api/convert?width=" + width + "&height=" + height + "&fps=30");
  xhr.responseType = "blob";
  xhr.timeout = 15 * 60 * 1000;
  xhr.setRequestHeader("Content-Type", state.file.type || "application/octet-stream");
  xhr.setRequestHeader("X-File-Name", (state.file.name || "source.mp4").replace(/[^a-zA-Z0-9._-]/g, "_"));
  xhr.upload.onprogress = (event) => {
    if (!event.lengthComputable) return;
    const percent = Math.min(35, Math.round((event.loaded / event.total) * 35));
    elements.progressFill.style.width = percent + "%";
    elements.progressTime.textContent = Math.round((event.loaded / event.total) * 100) + "% uploaded";
    if (event.loaded >= event.total) {
      elements.progressLabel.textContent = "Converting at high speed";
      elements.progressSubtext.textContent = "Native FFmpeg encoding is running on the conversion server";
    }
  };
  xhr.onprogress = () => {
    if (xhr.readyState === XMLHttpRequest.LOADING) {
      elements.progressLabel.textContent = "Finishing your MP4";
      elements.progressSubtext.textContent = "Receiving the converted video";
      elements.progressFill.style.width = "85%";
    }
  };
  xhr.onload = async () => {
    state.apiRequest = null;
    if (state.cancelled) return resetProcessingUI();
    if (xhr.status < 200 || xhr.status >= 300) {
      let message = "The server could not convert this video.";
      try { message = (await xhr.response.text()).slice(0, 1000); const parsed = JSON.parse(message); message = parsed.error || message; } catch {}
      showError(message);
      resetProcessingUI();
      return;
    }
    const blob = new Blob([xhr.response], { type: xhr.response.type || "video/mp4" });
    if (!blob.size) {
      showError("The conversion server returned an empty video.");
      resetProcessingUI();
      return;
    }
    clearOutput();
    state.outputUrl = URL.createObjectURL(blob);
    elements.resultPreview.src = state.outputUrl;
    elements.resultSize.textContent = formatBytes(blob.size);
    elements.resultDimensions.textContent = width + " × " + height + " · " + format.ratio;
    elements.resultFormat.textContent = "MP4 · H.264";
    elements.resultSummary.textContent = platform.name + " · " + format.name;
    elements.downloadButton.href = state.outputUrl;
    elements.downloadButton.download = safeFilename(state.file.name) + "-" + platform.id + "-" + format.id + ".mp4";
    elements.progressFill.style.width = "100%";
    elements.progressSection.classList.add("hidden");
    elements.resultSection.classList.remove("hidden");
    resetProcessingUI();
  };
  xhr.onerror = () => {
    state.apiRequest = null;
    if (!state.cancelled) showError("Could not reach the conversion server. Check the service URL and its availability, or clear the API URL setting to use browser-only conversion.");
    resetProcessingUI();
  };
  xhr.ontimeout = () => {
    state.apiRequest = null;
    if (!state.cancelled) showError("The server conversion timed out. Try a shorter video or lower resolution.");
    resetProcessingUI();
  };
  xhr.onabort = () => {
    state.apiRequest = null;
    resetProcessingUI();
  };
  xhr.send(state.file);
}

async function convertWithMediabunny(platform, format, width, height, jobId) {
  elements.convertButton.disabled = true;
  elements.formatSection.classList.add("hidden");
  elements.resultSection.classList.add("hidden");
  elements.progressSection.classList.remove("hidden");
  elements.progressLabel.textContent = "Preparing fast local conversion";
  elements.progressSubtext.textContent = "Starting a background video-processing worker";
  elements.progressFill.style.width = "12%";
  elements.progressTime.textContent = "Preparing…";

  if (!("VideoEncoder" in window) || !("VideoDecoder" in window) || !("OffscreenCanvas" in window)) {
    throw new Error("This browser lacks the required WebCodecs or OffscreenCanvas support. Try the latest Chrome or Edge.");
  }

  return await new Promise((resolve, reject) => {
    const worker = new Worker("./video-worker.js?v=6", { type: "module" });
    state.worker = worker;

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      worker.terminate();
      if (state.worker === worker) state.worker = null;
      if (state.cancelWorker === cancelWorker) state.cancelWorker = null;
    };
    const cancelWorker = () => {
      finish();
      reject(new Error("Conversion cancelled"));
    };
    state.cancelWorker = cancelWorker;

    worker.onmessage = (event) => {
      const data = event.data || {};
      if (data.jobId !== jobId || jobId !== state.jobId) {
        finish();
        resolve();
        return;
      }
      if (data.type === "progress") {
        const percent = Math.min(99, Math.round(12 + data.progress * 87));
        elements.progressFill.style.width = percent + "%";
        elements.progressLabel.textContent = "Encoding your video";
        elements.progressSubtext.textContent = state.outputWritable
          ? "Encoding locally and writing MP4 data directly to your device"
          : "Resizing, reframing and encoding locally in the background";
        elements.progressTime.textContent = Math.round(data.progress * 100) + "%";
        return;
      }
      if (data.type === "complete") {
        const showResult = async () => {
          let blob;
          if (data.savedToDisk && state.outputFileHandle) {
            blob = await state.outputFileHandle.getFile();
            state.outputFileHandle = null;
            state.outputDiskStream = null;
            state.outputWritable = null;
          } else {
            blob = new Blob([data.buffer], { type: "video/mp4" });
          }
          if (state.cancelled || jobId !== state.jobId) throw new Error("Conversion cancelled");
          clearOutput();
          state.outputUrl = URL.createObjectURL(blob);
          elements.resultPreview.src = state.outputUrl;
          elements.resultSize.textContent = formatBytes(blob.size || data.size);
          elements.resultDimensions.textContent = data.width + " × " + data.height + " · " + data.ratio;
          elements.resultFormat.textContent = "MP4 · H.264";
          elements.resultSummary.textContent = data.platform + " · " + data.format;
          elements.downloadButton.href = state.outputUrl;
          elements.downloadButton.download = safeFilename(data.filename) + "-" + platform.id + "-" + format.id + ".mp4";
          elements.progressFill.style.width = "100%";
          elements.progressSection.classList.add("hidden");
          elements.resultSection.classList.remove("hidden");
        };
        showResult().then(() => {
          finish();
          resolve();
        }).catch((error) => {
          abortDiskOutput();
          finish();
          reject(new Error(error.message || "The saved video could not be reopened."));
        });
        return;
      }
      if (data.type === "error") {
        abortDiskOutput();
        finish();
        reject(new Error(data.message));
      }
      if (data.type === "cancelled") {
        finish();
        resolve();
      }
    };

    worker.onerror = (event) => {
      abortDiskOutput();
      finish();
      reject(new Error(event.message || "The background video processor stopped unexpectedly."));
    };

    const message = {
      type: "convert",
      jobId,
      file: state.file,
      width,
      height,
      framingMode: state.framingMode,
      subjectTrack: state.subjectTrack,
      platform: { name: platform.name },
      format: { name: format.name, ratio: format.ratio },
      writable: state.outputWritable || null
    };
    try {
      if (state.outputWritable) worker.postMessage(message, [state.outputWritable]);
      else worker.postMessage(message);
    } catch (error) {
      abortDiskOutput();
      finish();
      reject(error);
    }
  });
}

function updateAiExpansionAvailability() {
  if (!elements.aiExpansion || !elements.aiExpansionLimit) return;
  const duration = elements.sourcePreview.duration;
  const supported = Number.isFinite(duration) && duration > 0 && duration <= 10.01;
  elements.aiExpansion.disabled = !supported;
  if (!supported) {
    elements.aiExpansion.checked = false;
    elements.aiExpansionLimit.textContent = Number.isFinite(duration) && duration > 10.01
      ? "This first version supports clips up to 10 seconds. Longer videos remain available with free local conversion."
      : "Select a video of 10 seconds or less to enable AI expansion.";
  } else {
    const estimate = (Math.ceil(duration) * 0.12).toFixed(2);
    elements.aiExpansionLimit.textContent = "Up to 10 seconds · 720p estimate: $" + estimate + " USD for this clip ($0.12 per started second).";
  }
}

async function convertWithAiExpansion(platform, format, width, height, jobId) {
  const duration = elements.sourcePreview.duration;
  if (!Number.isFinite(duration) || duration > 10.01) throw new Error("Luma Ray 3.2 Reframe currently accepts clips of 10 seconds or less. Use free local conversion for longer videos.");
  const estimate = (Math.ceil(duration) * 0.12).toFixed(2);
  const confirmed = window.confirm(
    "AI Background Expansion will upload your video to fal.ai and process it with Luma Ray 3.2.\n\n" +
    "Estimated provider charge: $" + estimate + " USD at 720p. The actual charge is determined by fal.ai.\n" +
    "AI output audio is not guaranteed to match the original.\n\n" +
    "Your source is not sent anywhere unless you confirm. Continue?"
  );
  if (!confirmed) return;
  const controller = new AbortController();
  state.aiAbortController = controller;
  const request = async (url, options = {}) => {
    const response = await fetch(url, { ...options, signal: controller.signal, cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "AI processing request failed.");
    return data;
  };
  elements.convertButton.disabled = true;
  elements.formatSection.classList.add("hidden");
  elements.resultSection.classList.add("hidden");
  elements.progressSection.classList.remove("hidden");
  elements.progressLabel.textContent = "Uploading your video securely";
  elements.progressSubtext.textContent = "AI mode is active. Your video is being sent to fal.ai only because you opted in.";
  elements.progressFill.style.width = "8%";
  elements.progressTime.textContent = "Uploading…";
  try {
    const form = new FormData();
    form.append("file", state.file, state.file.name);
    const uploaded = await request("/api/ai-reframe/upload", { method: "POST", body: form });
    if (state.cancelled || jobId !== state.jobId) throw new Error("AI expansion cancelled.");
    elements.progressLabel.textContent = "Submitting AI reframe";
    elements.progressSubtext.textContent = "Luma is extending the newly exposed scene while preserving the original footage.";
    elements.progressFill.style.width = "20%";
    const submitted = await request("/api/ai-reframe/submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ video_url: uploaded.video_url, aspect_ratio: format.ratio, resolution: "720p" })
    });
    let result = null;
    for (let attempt = 0; attempt < 300; attempt++) {
      if (state.cancelled || jobId !== state.jobId) throw new Error("AI expansion cancelled.");
      await new Promise((resolve, reject) => {
        const cleanup = () => controller.signal.removeEventListener("abort", onAbort);
        const onAbort = () => { clearTimeout(timer); cleanup(); reject(new Error("AI expansion cancelled.")); };
        const timer = setTimeout(() => { cleanup(); resolve(); }, 2000);
        controller.signal.addEventListener("abort", onAbort, { once: true });
      });
      result = await request("/api/ai-reframe/status?status_url=" + encodeURIComponent(submitted.status_url) + "&response_url=" + encodeURIComponent(submitted.response_url));
      if (result.status === "COMPLETED") break;
      const progress = Math.min(92, 22 + Math.round((attempt / 300) * 68));
      elements.progressFill.style.width = progress + "%";
      elements.progressLabel.textContent = result.status === "IN_PROGRESS" ? "Expanding your video with AI" : "Waiting for AI processing";
      elements.progressSubtext.textContent = result.queue_position ? "Queue position: " + result.queue_position : "Generating realistic surroundings at 720p.";
      elements.progressTime.textContent = result.status === "IN_PROGRESS" ? "Processing" : "Queued";
    }
    if (!result || result.status !== "COMPLETED" || !result.video?.url) throw new Error("AI processing is taking longer than expected. Check again later or use local conversion.");
    elements.progressLabel.textContent = "Preparing your download";
    elements.progressSubtext.textContent = "Retrieving the completed AI video.";
    const output = await fetch(result.video.url, { signal: controller.signal });
    if (!output.ok) throw new Error("The AI video was generated but could not be downloaded from the provider.");
    const blob = await output.blob();
    if (!blob.size) throw new Error("The AI provider returned an empty video.");
    clearOutput();
    state.outputUrl = URL.createObjectURL(blob);
    elements.resultPreview.src = state.outputUrl;
    elements.resultSize.textContent = formatBytes(blob.size);
    elements.resultDimensions.textContent = format.ratio + " · AI 720p";
    elements.resultFormat.textContent = "MP4 · AI Reframe";
    elements.resultSummary.textContent = platform.name + " · " + format.name + " · Luma Ray 3.2";
    elements.downloadButton.href = state.outputUrl;
    elements.downloadButton.download = safeFilename(state.file.name) + "-" + platform.id + "-" + format.id + "-ai.mp4";
    elements.progressFill.style.width = "100%";
    elements.progressSection.classList.add("hidden");
    elements.resultSection.classList.remove("hidden");
  } finally {
    if (state.aiAbortController === controller) state.aiAbortController = null;
    resetProcessingUI();
  }
}

async function convertVideo() {
  clearError();
  const jobId = ++state.jobId;
  state.cancelled = false;
  const platform = PLATFORMS.find((item) => item.id === state.platform);
  const format = platform?.formats.find((item) => item.id === state.format);
  if (!state.file || !platform || !format) {
    showError("Choose a video, platform, and format supported by this browser first.");
    return;
  }
  if (elements.sourcePreview.readyState < 2) {
    showError("The video is still loading. Wait for its details before converting.");
    return;
  }
  const resolution = Number(elements.resolutionSelect.value);
  const { width, height } = getFormatDimensions(format, resolution);
  if (width * height > 3840 * 2160) {
    showError("That output size is too large for this converter. Choose a lower resolution.");
    return;
  }
  state.framingMode = elements.framingSelect?.value || "smart-fit";
  if (elements.aiExpansion?.checked) {
    try { await convertWithAiExpansion(platform, format, width, height, jobId); }
    catch (error) { if (!state.cancelled && jobId === state.jobId) showError(error.message || "AI background expansion failed."); }
    return;
  }
  if (API_BASE) return convertWithBackend(platform, format, width, height);
  abortDiskOutput();
  if (state.file.size >= 40 * 1024 * 1024 && typeof window.showSaveFilePicker === "function" && typeof WritableStream === "function") {
    try {
      const suggestedName = safeFilename(state.file.name) + "-" + platform.id + "-" + format.id + ".mp4";
      const handle = await window.showSaveFilePicker({
        suggestedName,
        types: [{ description: "MP4 video", accept: { "video/mp4": [".mp4"] } }]
      });
      const diskStream = await handle.createWritable();
      state.outputFileHandle = handle;
      state.outputDiskStream = diskStream;
      state.outputWritable = new WritableStream({
        write: (chunk) => diskStream.write(chunk),
        close: () => diskStream.close(),
        abort: (reason) => diskStream.abort(reason)
      });
    } catch (error) {
      if (error.name === "AbortError") return;
      showError(error.message || "Could not open a save location for this large video.");
      return;
    }
  }
  if (state.framingMode === "smart-fill") {
    try { state.subjectTrack = await analyzeMainSubject(jobId); }
    catch { state.subjectTrack = []; }
    if (state.cancelled || jobId !== state.jobId) return;
  } else {
    state.subjectTrack = [];
  }

  try {
    await convertWithMediabunny(platform, format, width, height, jobId);
  } catch (error) {
    abortDiskOutput();
    if (!state.cancelled && jobId === state.jobId) {
      showError(error.message || "The browser could not complete this video conversion.");
      state.conversion = null;
      resetProcessingUI();
    }
  }
  return;

}

function cancelConversion() {
  state.jobId += 1;
  state.cancelled = true;
  abortDiskOutput();
  if (state.cancelAnalysisWorker) state.cancelAnalysisWorker();
  if (state.cancelWorker) state.cancelWorker();
  else if (state.worker) state.worker.terminate();
  state.worker = null;
  if (state.apiRequest) state.apiRequest.abort();
  state.apiRequest = null;
  if (state.rafId) cancelAnimationFrame(state.rafId);
  if (state.recorder?.state === "recording") state.recorder.stop();
  cleanupSource();
  clearOutput();
  resetProcessingUI();
  elements.videoDetails.classList.add("hidden");
  elements.platformList.querySelectorAll(".platform-card").forEach((button) => {
    button.classList.remove("selected");
    button.setAttribute("aria-pressed", "false");
  });
  state.platform = null;
  state.format = null;
  elements.formatSection.classList.add("hidden");
  clearError();
}

function resetAll() {
  cancelConversion();
  elements.progressSection.classList.add("hidden");
  elements.resultSection.classList.add("hidden");
  elements.fileInput.value = "";
  elements.urlInput.value = "";
  elements.convertButton.disabled = true;
}

function setupEvents() {
  elements.browseButton.addEventListener("click", (event) => {
    event.stopPropagation();
    elements.fileInput.click();
  });
  elements.dropZone.addEventListener("click", (event) => {
    if (event.target.closest("button")) return;
    elements.fileInput.click();
  });
  elements.dropZone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      elements.fileInput.click();
    }
  });
  elements.fileInput.addEventListener("change", () => loadFile(elements.fileInput.files?.[0]));
  for (const eventName of ["dragenter", "dragover"]) {
    elements.dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      elements.dropZone.classList.add("dragging");
    });
  }
  for (const eventName of ["dragleave", "drop"]) {
    elements.dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      elements.dropZone.classList.remove("dragging");
    });
  }
  elements.dropZone.addEventListener("drop", (event) => {
    const file = [...(event.dataTransfer?.files || [])].find((candidate) => candidate.type.startsWith("video/") || ALLOWED_EXTENSIONS.test(candidate.name));
    if (!file) showError("Drop a supported video file to get started.");
    else loadFile(file);
  });
  elements.urlForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (elements.urlInput.value.trim()) importDirectUrl(elements.urlInput.value.trim());
  });
  elements.platformList.addEventListener("click", (event) => {
    const button = event.target.closest("[data-platform]");
    if (!button) return;
    choosePlatform(button.dataset.platform);
  });
  elements.formatList.addEventListener("click", (event) => {
    const button = event.target.closest("[data-format]");
    if (!button) return;
    state.format = button.dataset.format;
    renderFormats();
  });
  elements.codecSelect.addEventListener("change", () => {
    elements.convertButton.disabled = !state.file || !state.platform;
  });
  elements.framingSelect.addEventListener("change", () => {
    state.framingMode = elements.framingSelect.value;
    const note = $(".framing-note span:last-child");
    if (note) note.innerHTML = state.framingMode === "smart-fit"
      ? "<strong>AI Balanced · recommended.</strong> Keeps the entire original frame and every subject in proportion. The surrounding canvas is softly extended where aspect ratios differ."
      : state.framingMode === "smart-fill"
        ? "<strong>Fill Screen · crop edges.</strong> Fills every pixel, but can cut off people or objects when the source and destination shapes differ."
        : "<strong>Proportional · no crop.</strong> Preserves every source pixel with plain empty bars where the aspect ratios differ.";
  });
  elements.aiExpansion?.addEventListener("change", () => updateAiExpansionAvailability());
  elements.convertButton.addEventListener("click", convertVideo);
  elements.cancelButton.addEventListener("click", cancelConversion);
  $("#remove-source").addEventListener("click", resetAll);
  $("#again-button").addEventListener("click", resetAll);
  $("#privacy-button").addEventListener("click", () => $("#privacy-dialog").showModal());
  $("#close-privacy").addEventListener("click", () => $("#privacy-dialog").close());
  $("#privacy-done").addEventListener("click", () => $("#privacy-dialog").close());
}

renderPlatforms();
setCodecOptions();
setupEvents();
if (API_BASE) {
  const note = $(".topbar-note");
  if (note) note.textContent = "Fast server conversion enabled";
  const intro = $(".intro > p");
  if (intro) intro.textContent = "Resize your video for social platforms. Files are sent to the configured FFmpeg service for faster conversion.";
  const footnote = $(".button-footnote");
  if (footnote) footnote.textContent = "Your video is temporarily processed by the configured conversion server.";
  const trustNote = $(".trust-row span:last-child");
  if (trustNote) trustNote.lastChild.textContent = " Server processing";
  const privacyCopy = $("#privacy-dialog");
  if (privacyCopy) {
    const paragraphs = privacyCopy.querySelectorAll("p");
    if (paragraphs[0]) paragraphs[0].textContent = "When the fast conversion service is configured, your video is sent over HTTPS to that service for processing. Temporary server files are deleted after the request finishes.";
    if (paragraphs[1]) paragraphs[1].textContent = "The service uses native FFmpeg encoding for faster exports. Conversion speed depends on the server CPU, video length, resolution and current load.";
  }
}
