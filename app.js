import { PLATFORMS, getFormatDimensions } from "./platforms.js";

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
  framingMode: "smart-fill",
  subjectTrack: [],
  faceDetector: null,
  conversion: null,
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
  if (state.apiRequest) state.apiRequest.abort();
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
    setCodecOptions();
  };
  elements.sourcePreview.onerror = () => showError("Your browser can’t decode this video. Try an H.264 MP4 or WebM file in a current desktop browser.");
  setCodecOptions();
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
      context.filter = "blur(24px) brightness(.66)";
      context.drawImage(video, (width - backgroundWidth) / 2, (height - backgroundHeight) / 2, backgroundWidth, backgroundHeight);
      context.filter = "none";
    }
    const foregroundScale = Math.min(width / sourceWidth, height / sourceHeight);
    const foregroundWidth = sourceWidth * foregroundScale;
    const foregroundHeight = sourceHeight * foregroundScale;
    context.drawImage(video, (width - foregroundWidth) / 2, (height - foregroundHeight) / 2, foregroundWidth, foregroundHeight);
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

async function analyzeMainSubject() {
  const video = elements.sourcePreview;
  const duration = video.duration;
  if (!Number.isFinite(duration) || duration <= 0) return [];
  elements.progressSection.classList.remove("hidden");
  elements.formatSection.classList.add("hidden");
  elements.convertButton.disabled = true;
  elements.progressLabel.textContent = "Finding your subject";
  elements.progressSubtext.textContent = "Checking sampled frames so the crop can follow the main face";
  let detector;
  try {
    if (!state.faceDetector) {
      const vision = await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs");
      const fileset = await vision.FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm");
      const detectorOptions = {
        baseOptions: {
          modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite"
        },
        runningMode: "VIDEO",
        minDetectionConfidence: 0.45
      };
      try {
        state.faceDetector = await vision.FaceDetector.createFromOptions(fileset, {
          ...detectorOptions, baseOptions: { ...detectorOptions.baseOptions, delegate: "GPU" }
        });
      } catch {
        state.faceDetector = await vision.FaceDetector.createFromOptions(fileset, detectorOptions);
      }
    }
    detector = state.faceDetector;
  } catch {
    elements.progressSubtext.textContent = "AI face detection is unavailable; using a centered smart crop";
    return [];
  }
  const previousTime = video.currentTime;
  const count = Math.min(36, Math.max(2, Math.ceil(duration / 1.5)));
  const points = [];
  try {
    for (let index = 0; index <= count; index++) {
      if (state.cancelled) throw new Error("Conversion cancelled");
      const time = Math.min(duration - 0.02, (duration * index) / count);
      if (Math.abs(video.currentTime - time) > 0.03) {
        await new Promise((resolve, reject) => {
          const done = () => resolve();
          const fail = () => reject(new Error("Could not inspect video frame"));
          video.addEventListener("seeked", done, { once: true });
          video.addEventListener("error", fail, { once: true });
          video.currentTime = time;
        });
      }
      const result = detector.detectForVideo(video, Math.round(time * 1000));
      const best = (result.detections || []).filter(item => item.boundingBox)
        .sort((a,b) => b.boundingBox.width*b.boundingBox.height-a.boundingBox.width*a.boundingBox.height)[0];
      if (best) {
        const box = best.boundingBox;
        points.push({
          time,
          x: Math.max(0.05, Math.min(0.95, (box.originX + box.width / 2) / video.videoWidth)),
          y: Math.max(0.05, Math.min(0.95, (box.originY + box.height / 2) / video.videoHeight))
        });
      }
      elements.progressFill.style.width = `${Math.round(((index + 1) / (count + 1)) * 12)}%`;
    }
  } finally {
    if (!state.cancelled && Math.abs(video.currentTime - previousTime) > 0.03) {
      await new Promise(resolve => {
        video.addEventListener("seeked", resolve, { once: true });
        video.currentTime = previousTime;
      });
    }
  }
  for (let i = 1; i < points.length; i++) {
    points[i].x = points[i - 1].x * 0.35 + points[i].x * 0.65;
    points[i].y = points[i - 1].y * 0.35 + points[i].y * 0.65;
  }
  return points;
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
  state.conversion = null;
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

async function convertWithMediabunny(platform, format, width, height) {
  elements.convertButton.disabled = true;
  elements.formatSection.classList.add("hidden");
  elements.resultSection.classList.add("hidden");
  elements.progressSection.classList.remove("hidden");
  elements.progressLabel.textContent = "Preparing hardware-accelerated conversion";
  elements.progressSubtext.textContent = "Loading the browser-native WebCodecs media engine";
  elements.progressFill.style.width = "12%";
  elements.progressTime.textContent = "Preparing…";

  if (!("VideoEncoder" in window) || !("VideoDecoder" in window)) {
    throw new Error("This browser does not support WebCodecs video encoding. Use the latest Chrome or Edge for fast MP4 conversion.");
  }
  const media = await import("https://esm.sh/mediabunny@1.66.8");
  const input = new media.Input({
    source: new media.BlobSource(state.file),
    formats: media.ALL_FORMATS
  });
  const output = new media.Output({
    format: new media.Mp4OutputFormat(),
    target: new media.BufferTarget()
  });
  const canvas = typeof OffscreenCanvas !== "undefined"
    ? new OffscreenCanvas(width, height)
    : Object.assign(document.createElement("canvas"), { width, height });
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Your browser could not create a video rendering surface.");

  const processFrame = (sample) => {
    const sourceWidth = sample.displayWidth;
    const sourceHeight = sample.displayHeight;
    const sourceRatio = sourceWidth / sourceHeight;
    const targetRatio = width / height;
    context.save();
    context.clearRect(0, 0, width, height);
    context.fillStyle = "#111";
    context.fillRect(0, 0, width, height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";

    if (state.framingMode === "smart-fill") {
      const cropWidth = sourceRatio > targetRatio ? sourceHeight * targetRatio : sourceWidth;
      const cropHeight = sourceRatio > targetRatio ? sourceHeight : sourceWidth / targetRatio;
      const focus = subjectAt(sample.timestamp);
      const sx = Math.max(0, Math.min(sourceWidth - cropWidth, focus.x * sourceWidth - cropWidth / 2));
      const sy = Math.max(0, Math.min(sourceHeight - cropHeight, focus.y * sourceHeight - cropHeight / 2));
      sample.draw(context, sx, sy, cropWidth, cropHeight, 0, 0, width, height);
    } else if (state.framingMode === "smart-fit") {
      context.filter = "blur(24px) brightness(.66)";
      sample.drawWithFit(context, { fit: "cover" });
      context.filter = "none";
      sample.drawWithFit(context, { fit: "contain" });
    } else {
      sample.drawWithFit(context, { fit: "contain" });
    }
    context.restore();
    return canvas;
  };

  const conversion = await media.Conversion.init({
    input,
    output,
    tracks: "primary",
    video: {
      codec: "avc",
      quality: new media.Quality("medium"),
      hardwareAcceleration: "prefer-hardware",
      forceTranscode: true,
      process: processFrame,
      processedWidth: width,
      processedHeight: height
    }
  });
  state.conversion = conversion;
  if (!conversion.isValid) {
    const reasons = conversion.discardedTracks.map(item => item.reason).join(", ");
    throw new Error("This browser cannot encode this video to MP4/H.264. " + reasons);
  }
  conversion.onProgress = (progress) => {
    const percent = Math.min(99, Math.round(12 + progress * 87));
    elements.progressFill.style.width = percent + "%";
    elements.progressLabel.textContent = "Encoding your video";
    elements.progressSubtext.textContent = "WebCodecs is decoding, resizing and encoding frames locally";
    elements.progressTime.textContent = Math.round(progress * 100) + "%";
  };
  await conversion.execute();
  if (state.cancelled) return;
  const buffer = output.target.buffer;
  if (!buffer || !buffer.byteLength) throw new Error("The encoder returned an empty MP4 file.");
  const blob = new Blob([buffer], { type: "video/mp4" });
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
  state.conversion = null;
  input.dispose();
}

async function convertVideo() {
  clearError();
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
  state.framingMode = elements.framingSelect?.value || "smart-fill";
  if (API_BASE) return convertWithBackend(platform, format, width, height);
  if (state.framingMode === "smart-fill") {
    try { state.subjectTrack = await analyzeMainSubject(); }
    catch { state.subjectTrack = []; }
    if (state.cancelled) return;
  } else {
    state.subjectTrack = [];
  }

  try {
    await convertWithMediabunny(platform, format, width, height);
  } catch (error) {
    if (!state.cancelled) showError(error.message || "The browser could not complete this video conversion.");
    state.conversion = null;
    resetProcessingUI();
  }
  return;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) {
    showError("Your browser couldn’t create a video rendering surface.");
    return;
  }
  const video = elements.renderPreview;
  video.pause();
  video.src = state.sourceUrl;
  video.load();
  video.muted = false;
  video.playsInline = true;
  let canvasStream;
  let capture = null;
  let audioContext = null;
  try {
    canvasStream = canvas.captureStream(30);
    if (AudioContextClass) {
      audioContext = state.audioContext || new AudioContextClass();
      state.audioContext = audioContext;
      if (!state.audioSource) state.audioSource = audioContext.createMediaElementSource(video);
      state.audioSource.disconnect();
      const destination = audioContext.createMediaStreamDestination();
      state.audioDestination = destination;
      state.audioSource.connect(destination);
      for (const track of destination.stream.getAudioTracks()) canvasStream.addTrack(track);
    } else {
      capture = video.captureStream ? video.captureStream() : video.mozCaptureStream();
      for (const track of capture.getAudioTracks()) canvasStream.addTrack(track);
    }
    if (!canvasStream.getVideoTracks().length) {
      throw new Error("Your browser couldn’t capture the converted frames.");
    }

    await audioContext?.resume();
    const recorder = new MediaRecorder(canvasStream, {
      mimeType: selectedType.mime,
      videoBitsPerSecond: Math.min(35_000_000, Math.max(2_500_000, Math.round(width * height * 0.004))),
      audioBitsPerSecond: 192_000,
    });
    const chunks = [];
    state.recorder = recorder;
    state.cancelled = false;
    elements.convertButton.disabled = true;
    elements.formatSection.classList.add("hidden");
    elements.resultSection.classList.add("hidden");
    elements.progressSection.classList.remove("hidden");
    elements.progressLabel.textContent = "Rendering your video";
    const framingName = state.framingMode === "smart-fill" ? "AI subject-following crop" : state.framingMode === "smart-fit" ? "Full-frame blurred fit" : "Proportional resize";
    elements.progressSubtext.textContent = `${framingName} · ${width} × ${height} · processing locally`;
    elements.progressFill.style.width = "0%";
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    recorder.onerror = () => {
      state.cancelled = true;
      if (state.rafId) cancelAnimationFrame(state.rafId);
      canvasStream.getTracks().forEach((track) => track.stop());
      capture?.getTracks().forEach((track) => track.stop());
      state.audioSource?.disconnect();
      state.audioDestination = null;
      showError("Video encoding stopped unexpectedly. Try a lower resolution or another output format.");
      resetProcessingUI();
    };
    recorder.onstop = () => {
      canvasStream.getTracks().forEach((track) => track.stop());
      capture?.getTracks().forEach((track) => track.stop());
      state.audioSource?.disconnect();
      state.audioDestination = null;
      void finishRecorder(recorder, chunks, recorder.mimeType, width, height, platform, format, video.duration)
        .catch((error) => {
          showError(error.message || "Couldn’t finalize the converted video.");
          resetProcessingUI();
        });
    };
    const draw = () => {
      if (state.cancelled || recorder.state !== "recording") return;
      makeCanvasFrame(video, context, width, height);
      const progress = video.duration ? Math.min(100, (video.currentTime / video.duration) * 100) : 0;
      elements.progressFill.style.width = `${progress}%`;
      elements.progressTime.textContent = `${formatTime(video.currentTime)} / ${formatTime(video.duration)}`;
      state.rafId = requestAnimationFrame(draw);
    };
    await new Promise((resolve, reject) => {
      if (video.readyState >= 2) return resolve();
      video.addEventListener("loadeddata", resolve, { once: true });
      video.addEventListener("error", () => reject(new Error("The video could not be decoded for conversion.")), { once: true });
    });
    if (video.currentTime !== 0) {
      const seeked = new Promise((resolve) => video.addEventListener("seeked", resolve, { once: true }));
      video.currentTime = 0;
      await seeked;
    }
    makeCanvasFrame(video, context, width, height);
    video.onended = () => {
      if (recorder.state === "recording") {
        elements.progressFill.style.width = "100%";
        elements.progressTime.textContent = `${formatTime(video.duration)} / ${formatTime(video.duration)}`;
        elements.progressLabel.textContent = "Finishing the file…";
        recorder.stop();
      }
    };
    recorder.start(1000);
    state.rafId = requestAnimationFrame(draw);
    try {
      await video.play();
    } catch (error) {
      if (recorder.state === "recording") recorder.stop();
      throw new Error(`Playback could not start: ${error.message}`);
    }
  } catch (error) {
    const wasCancelled = state.cancelled;
    state.cancelled = true;
    if (state.rafId) cancelAnimationFrame(state.rafId);
    if (state.recorder?.state === "recording") state.recorder.stop();
    canvasStream?.getTracks().forEach((track) => track.stop());
    capture?.getTracks().forEach((track) => track.stop());
    state.audioSource?.disconnect();
    state.audioDestination = null;
    if (!wasCancelled) showError(error.message || "This browser couldn’t start video conversion. Try Chrome, Edge, or Firefox.");
    resetProcessingUI();
  }
}

function cancelConversion() {
  state.cancelled = true;
  if (state.conversion) void state.conversion.cancel().catch(() => {});
  state.conversion = null;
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
    elements.convertButton.disabled = !state.file || !state.platform || (!API_BASE && !getSelectedRecorderType());
  });
  elements.framingSelect.addEventListener("change", () => {
    state.framingMode = elements.framingSelect.value;
    const note = $(".framing-note span:last-child");
    if (note) note.innerHTML = state.framingMode === "smart-fill"
      ? "<strong>Follow the subject.</strong> AI face detection samples the video and smoothly adjusts the crop to keep the main face in frame."
      : state.framingMode === "smart-fit"
        ? "<strong>Keep the whole picture.</strong> The complete video stays visible over a softly blurred background."
        : "<strong>Preserve the full frame.</strong> The video is resized proportionally; nothing is cropped or stretched.";
  });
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
