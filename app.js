import { PLATFORMS, getFormatDimensions } from "./platforms.js?v=2";
import { smoothSubjectTrack, interpolateSubject, drawSmartFrame } from "./smart-frame-engine.js?v=8";


const MAX_FILE_BYTES = 500 * 1024 * 1024;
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
  subjectTrack: [],
  analysisWorker: null,
  cancelAnalysisWorker: null,
  outputFileHandle: null,
  outputDiskStream: null,
  outputWritable: null,
  worker: null,
  cancelWorker: null,
  jobId: 0,
};

const $ = (selector) => document.querySelector(selector);
const elements = {
  dropZone: $("#drop-zone"),
  fileInput: $("#file-input"),
  browseButton: $("#browse-button"),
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
  resultAudio: $("#result-audio"),
  resultSummary: $("#result-summary"),
  resultSize: $("#result-size"),
  resultDimensions: $("#result-dimensions"),
  resultFormat: $("#result-format"),
  downloadButton: $("#download-button"),
  errorMessage: $("#error-message"),
};

function showError(message) {
  elements.errorMessage.replaceChildren(document.createTextNode(message));
  elements.errorMessage.classList.remove("hidden");
}

function showDiagnostics({ title = "We couldn’t start this conversion", reasons = [], solutions = [], allowRetry = false } = {}) {
  const panel = document.createElement("div");
  const heading = document.createElement("strong");
  heading.textContent = title;
  panel.append(heading);
  if (reasons.length) {
    const reasonHeading = document.createElement("p");
    reasonHeading.textContent = "What we found";
    panel.append(reasonHeading);
    const list = document.createElement("ul");
    for (const reason of reasons) {
      const item = document.createElement("li");
      item.textContent = reason;
      list.append(item);
    }
    panel.append(list);
  }
  if (solutions.length) {
    const solutionHeading = document.createElement("p");
    solutionHeading.textContent = "How to fix it";
    panel.append(solutionHeading);
    const list = document.createElement("ol");
    for (const solution of solutions) {
      const item = document.createElement("li");
      item.textContent = solution;
      list.append(item);
    }
    panel.append(list);
  }
  if (allowRetry) {
    const note = document.createElement("p");
    note.textContent = "These are estimates, not a definite failure. You can still try this conversion.";
    panel.append(note);
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "diagnostic-retry";
    retry.textContent = "Try conversion anyway";
    retry.addEventListener("click", () => {
      clearError();
      convertVideo({ ignoreCapacityWarning: true });
    }, { once: true });
    panel.append(retry);
  }
  elements.errorMessage.replaceChildren(panel);
  elements.errorMessage.classList.remove("hidden");
}

function clearError() {
  elements.errorMessage.replaceChildren();
  elements.errorMessage.classList.add("hidden");
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "Unknown size";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getUploadSizeBudget(platform, durationSeconds, width, height) {
  const maxOutputBytes = platform.maxOutputBytes;
  if (!Number.isFinite(maxOutputBytes) || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new Error("The video duration or destination size target could not be verified.");
  }
  // Leave 28% headroom for container metadata, encoder variation and muxing overhead.
  const usableBitsPerSecond = (maxOutputBytes * 8 * 0.72) / durationSeconds;
  const audioBitrate = 96_000;
  const platformBudgetBitrate = Math.floor(usableBitsPerSecond - audioBitrate);
  const resolutionCeiling = Math.min(20_000_000, Math.max(2_000_000, width * height * 5));
  const videoBitrate = Math.min(platformBudgetBitrate, resolutionCeiling);
  if (videoBitrate < 250_000) {
    throw new Error("This video is too long to fit the selected destination's upload-friendly size target at a reasonable minimum video bitrate. Trim the clip or choose a shorter section.");
  }
  return { maxOutputBytes, videoBitrate, audioBitrate };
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
  elements.formatHint.textContent = platform.note + " Reframe targets exports under " + formatBytes(platform.maxOutputBytes) + "; actual upload limits can vary by placement and upload method.";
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
  elements.codecSelect.innerHTML = [
    '<option value="mp4-avc">MP4 · H.264</option>',
    '<option value="mov-avc">MOV · H.264</option>',
    '<option value="webm-vp9">WebM · VP9</option>',
    '<option value="webm-av1">WebM · AV1 (if supported)</option>',
    '<option value="mkv-vp9">MKV · VP9</option>',
    '<option value="mkv-av1">MKV · AV1 (if supported)</option>',
    '<option value="wav-audio">WAV · audio extraction</option>'
  ].join("");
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
    showError("This file is larger than the 500 MB limit. Try a smaller export or lower the source resolution.");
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

function createCanvasFrame(video, context, width, height, timestamp = video.currentTime) {
  const sourceWidth = video.videoWidth, sourceHeight = video.videoHeight;
  if (!sourceWidth || !sourceHeight) throw new Error("The source video has no readable frame dimensions.");
  const subject = interpolateSubject(state.subjectTrack, timestamp);
  const draw = (target, sx, sy, sw, sh, dx, dy, dw, dh) => target.drawImage(video, sx, sy, sw, sh, dx, dy, dw, dh);
  drawSmartFrame(context, sourceWidth, sourceHeight, width, height, subject, draw);
}
function makeCanvasFrame(video, context, width, height) {
  createCanvasFrame(video, context, width, height, video.currentTime);
}

async function analyzeMainSubject(jobId) {
  const video = elements.sourcePreview;
  const duration = video.duration;
  if (!Number.isFinite(duration) || duration <= 0) return [];
  elements.progressSection.classList.remove("hidden");
  elements.formatSection.classList.add("hidden");
  elements.convertButton.disabled = true;
  elements.progressLabel.textContent = "Finding your subject";
  elements.progressSubtext.textContent = "On-device pose and face tracking is locating safe crop boundaries.";
  const worker = new Worker("./analysis-worker.js?v=8", { type: "module" });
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
    // Sample at roughly 1.5-second intervals (up to 60 samples) so subject motion is tracked throughout the clip, not just at a handful of distant timestamps.
    const count = Math.min(60, Math.max(2, Math.ceil(duration / 1.5)));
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
        if (result.point) points.push({ time, ...result.point });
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
  const extension = blob.type.includes("mp4") ? "mp4" : blob.type.includes("quicktime") ? "mov" : blob.type.includes("matroska") ? "mkv" : blob.type.includes("wav") ? "wav" : "webm";
  elements.downloadButton.href = state.outputUrl;
  elements.downloadButton.download = `${safeFilename(state.file.name)}-${platform.id}-${format.id}.${extension}`;
  elements.progressSection.classList.add("hidden");
  elements.resultSection.classList.remove("hidden");
  clearRenderPreview();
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

function clearRenderPreview() {
  const context = elements.renderPreview.getContext("2d");
  context?.clearRect(0, 0, elements.renderPreview.width, elements.renderPreview.height);
  elements.renderPreview.width = 1;
  elements.renderPreview.height = 1;
  elements.renderPreview.style.aspectRatio = "";
  elements.renderPreview.classList.remove("hidden");
}

function clearOutput() {
  if (state.outputUrl) URL.revokeObjectURL(state.outputUrl);
  state.outputUrl = null;
  elements.resultPreview.removeAttribute("src");
  elements.resultPreview.load();
  if (elements.resultAudio) { elements.resultAudio.pause(); elements.resultAudio.removeAttribute("src"); elements.resultAudio.load(); }
}

function resetProcessingUI() {
  elements.progressSection.classList.add("hidden");
  elements.convertButton.disabled = !state.file || !state.platform;
  clearRenderPreview();
  state.recorder = null;
  state.rafId = null;
}


async function convertWithMediabunny(platform, format, width, height, jobId, exportBudget) {
  elements.convertButton.disabled = true;
  elements.formatSection.classList.add("hidden");
  elements.resultSection.classList.add("hidden");
  elements.progressSection.classList.remove("hidden");
  elements.progressLabel.textContent = "Preparing fast local conversion";
  elements.progressSubtext.textContent = "Starting a background video-processing worker";
  elements.progressFill.style.width = "12%";
  elements.progressTime.textContent = "Preparing…";
  clearRenderPreview();

  const audioOnly = elements.codecSelect.value === "wav-audio";
  elements.renderPreview.classList.toggle("hidden", audioOnly);
  if (!audioOnly) {
    elements.renderPreview.width = width;
    elements.renderPreview.height = height;
    elements.renderPreview.style.aspectRatio = `${width} / ${height}`;
  }
  if (!audioOnly && (!("VideoEncoder" in window) || !("VideoDecoder" in window) || !("OffscreenCanvas" in window))) {
    throw new Error("This browser does not provide the video decoding, H.264 encoding, and offscreen canvas features required for local MP4 export. Update your browser or use a current supported Chrome, Edge, Safari, or Firefox release.");
  }

  return await new Promise((resolve, reject) => {
    const worker = new Worker("./video-worker.js?v=19", { type: "module" });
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
        data.bitmap?.close?.();
        finish();
        resolve();
        return;
      }
      if (data.type === "preview-frame") {
        const context = elements.renderPreview.getContext("2d");
        if (context && data.bitmap && !elements.renderPreview.classList.contains("hidden")) {
          context.drawImage(data.bitmap, 0, 0, elements.renderPreview.width, elements.renderPreview.height);
        }
        data.bitmap?.close?.();
        return;
      }
      if (data.type === "progress") {
        const percent = Math.min(99, Math.round(12 + data.progress * 87));
        elements.progressFill.style.width = percent + "%";
        elements.progressLabel.textContent = "Encoding your video";
        elements.progressSubtext.textContent = state.outputWritable
          ? "Encoding locally and streaming output data directly to your device"
          : "Processing locally in a background worker";
        elements.progressTime.textContent = Math.round(data.progress * 100) + "%";
        return;
      }
      if (data.type === "complete") {
        const showResult = async () => {
          let blob;
          if (data.savedToDisk && state.outputFileHandle) {
            const savedHandle = state.outputFileHandle;
            blob = await savedHandle.getFile();
            if (data.maxOutputBytes && blob.size > data.maxOutputBytes) {
              const cleanup = await savedHandle.createWritable();
              await cleanup.truncate(0);
              await cleanup.close();
              state.outputFileHandle = null;
              state.outputDiskStream = null;
              state.outputWritable = null;
              throw new Error("The finished file exceeded Reframe upload-size target. The oversized file was cleared and no download was offered.");
            }
            state.outputFileHandle = null;
            state.outputDiskStream = null;
            state.outputWritable = null;
          } else {
            blob = new Blob([data.buffer], { type: data.mimeType || "video/mp4" });
            if (data.maxOutputBytes && blob.size > data.maxOutputBytes) {
              throw new Error("The finished file exceeded Reframe upload-size target. No download was offered.");
            }
          }
          if (state.cancelled || jobId !== state.jobId) throw new Error("Conversion cancelled");
          clearOutput();
          state.outputUrl = URL.createObjectURL(blob);
          if (data.audioOnly) {
            elements.resultPreview.classList.add("hidden");
            elements.resultAudio.src = state.outputUrl;
            elements.resultAudio.classList.remove("hidden");
          } else {
            elements.resultAudio.pause();
            elements.resultAudio.removeAttribute("src");
            elements.resultAudio.classList.add("hidden");
            elements.resultPreview.classList.remove("hidden");
            elements.resultPreview.src = state.outputUrl;
            elements.resultPreview.style.aspectRatio = `${data.width} / ${data.height}`;
          }
          elements.resultSize.textContent = formatBytes(blob.size || data.size);
          elements.resultDimensions.textContent = data.audioOnly ? "Audio only" : data.width + " × " + data.height + " · " + data.ratio;
          elements.resultFormat.textContent = data.label || "MP4 · H.264";
          elements.resultSummary.textContent = data.platform + " · " + data.format + (data.maxOutputBytes ? " · upload target under " + formatBytes(data.maxOutputBytes) : "");
          elements.downloadButton.href = state.outputUrl;
          elements.downloadButton.download = safeFilename(data.filename) + "-" + platform.id + "-" + format.id + "." + (data.extension || "mp4");
          elements.downloadButton.textContent = data.audioOnly ? "Download audio" : "Download video";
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
      subjectTrack: state.subjectTrack,
      platform: { name: platform.name },
      format: { name: format.name, ratio: format.ratio },
      outputChoice: elements.codecSelect.value,
      maxOutputBytes: exportBudget?.maxOutputBytes || null,
      videoBitrate: exportBudget?.videoBitrate || null,
      audioBitrate: exportBudget?.audioBitrate || null,
      framingMode: "standard",
      writable: state.outputWritable || null
    };
    try {
      const transfer = [];
      if (state.outputWritable) transfer.push(state.outputWritable);
      worker.postMessage(message, transfer);
    } catch (error) {
      abortDiskOutput();
      finish();
      reject(error);
    }
  });
}

function getLocalCapacityIssue(file, video, width, height) {
  const memoryGb = Number(navigator.deviceMemory) || 0;
  const cpuCores = Number(navigator.hardwareConcurrency) || 0;
  const duration = Number(video.duration) || 0;
  const pixels = width * height;
  const sizeMb = file.size / (1024 * 1024);
  const reasons = [];
  const solutions = [];

  if (memoryGb > 0 && memoryGb <= 2 && (sizeMb > 100 || duration > 300 || pixels > 1280 * 720)) {
    reasons.push("The browser reports about 2 GB or less of device memory, while this video or output is relatively demanding.");
    solutions.push("Close unused browser tabs and other applications to free memory.");
    solutions.push("Try a shorter source video and choose 720p or a lower output resolution.");
    solutions.push("If the conversion still fails, use a computer with more available RAM.");
  } else if (memoryGb > 0 && memoryGb <= 4 && (sizeMb > 300 || duration > 900 || pixels > 1920 * 1080)) {
    reasons.push("The browser reports 4 GB or less of device memory for a large or long video.");
    solutions.push("Close other applications and browser tabs, then retry.");
    solutions.push("Reduce the output resolution or use a shorter video.");
  }
  if (cpuCores > 0 && cpuCores <= 2 && (sizeMb > 150 || duration > 600 || pixels > 1920 * 1080)) {
    reasons.push("The browser reports only 1–2 logical CPU cores, which may make this conversion very slow.");
    solutions.push("Avoid running other demanding tasks while converting, or use a computer with a faster processor.");
  }
  if (!reasons.length) return null;
  return { reasons, solutions };
}

async function getBrowserCapabilityIssue(outputChoice, width, height) {
  const isAudioOnly = outputChoice === "wav-audio";
  const missing = [];

  if (typeof Worker !== "function") missing.push("Web Workers");
  if (isAudioOnly) {
    if (typeof AudioDecoder === "undefined") missing.push("WebCodecs audio decoding");
  } else {
    if (typeof OffscreenCanvas === "undefined") missing.push("OffscreenCanvas");
    if (typeof VideoDecoder === "undefined") missing.push("WebCodecs video decoding");
    if (typeof VideoEncoder === "undefined" || typeof VideoEncoder.isConfigSupported !== "function") {
      missing.push("WebCodecs video encoding");
    }
  }

  if (missing.length) {
    return {
      reasons: ["Required browser features are missing: " + missing.join(", ") + "."],
      solutions: ["Update to the latest desktop version of Chrome or Edge.", "If the features are still unavailable, use a supported desktop browser and operating system.", "Retry after updating; Reframe processes videos locally and does not upload them to a conversion server."]
    };
  }

  if (isAudioOnly) return null;

  const codecByOutput = {
    "mp4-avc": "avc1.640033",
    "mov-avc": "avc1.640033",
    "webm-vp9": "vp09.00.51.08",
    "mkv-vp9": "vp09.00.51.08",
    "webm-av1": "av01.0.12M.08",
    "mkv-av1": "av01.0.12M.08"
  };
  const codec = codecByOutput[outputChoice];
  if (!codec) return { reasons: ["The selected output format is not recognized."], solutions: ["Choose MP4 · H.264, MOV · H.264, WebM · VP9, or another listed supported format."] };

  try {
    const support = await VideoEncoder.isConfigSupported({
      codec,
      width,
      height,
      bitrate: Math.min(20_000_000, Math.max(2_000_000, width * height * 5)),
      framerate: 30,
      hardwareAcceleration: "no-preference"
    });
    if (!support?.supported) {
      return {
        reasons: ["This browser or computer reports that it cannot encode the selected format at " + width + " × " + height + "."],
        solutions: ["Choose a lower output resolution.", "Switch to MP4 · H.264 or WebM · VP9 and retry.", "Update your browser or try a computer with supported video encoding."]
      };
    }
  } catch (error) {
    return {
      reasons: ["The browser could not verify the selected video encoder." + (error?.message ? " Technical detail: " + error.message : "")],
      solutions: ["Update Chrome or Edge to the latest version.", "Try MP4 · H.264 or WebM · VP9.", "Reduce the output resolution and retry."]
    };
  }

  return null;
}

function explainLocalConversionFailure(error) {
  const detail = String(error?.message || "Unknown conversion error.");
  const normalized = detail.toLowerCase();
  if (normalized.includes("upload-size target")) {
    return {
      title: "The export could not meet the upload-size target",
      reasons: [detail, "The download was withheld so an oversized file is not presented as ready to upload."],
      solutions: ["Try 720p instead of 1080p or higher.", "Trim the video to a shorter duration.", "If the issue persists, use a shorter source clip."]
    };
  }
  if (/memory|out of memory|allocation|quota|heap|buffer.*large|cannot allocate/.test(normalized)) {
    return {
      title: "Your device ran out of memory",
      reasons: ["The browser could not reserve enough working memory to decode, render, or save this video.", detail],
      solutions: ["Close other applications and browser tabs, then retry.", "Use a shorter or smaller source video.", "Choose 720p or a lower output resolution.", "If it continues, use a computer with more available RAM."]
    };
  }
  if (/encoder|decoder|codec|unsupported|not supported|hardware|webcodecs|offscreen/.test(normalized)) {
    return {
      title: "Your browser cannot process this video format",
      reasons: ["A required decoder, encoder, or browser media feature failed.", detail],
      solutions: ["Update Chrome or Edge to the latest version.", "Choose MP4 · H.264 or WebM · VP9.", "Try a lower output resolution or convert the source to H.264 MP4 before importing."]
    };
  }
  if (/network|fetch|download|model|onnx|webgpu|gpu/.test(normalized)) {
    return {
      title: "The local AI feature could not start",
      reasons: ["The on-device AI model or its browser runtime could not be loaded or initialized.", detail],
      solutions: ["Update Chrome or Edge and allow hardware acceleration in browser settings if available.", "Try a shorter video or lower output resolution.", "Close other applications and browser tabs before retrying."]
    };
  }
  return {
    title: "Your device could not complete this conversion",
    reasons: ["The local video-processing pipeline stopped before the export completed.", detail],
    solutions: ["Close other applications and browser tabs.", "Try a shorter video and a lower output resolution.", "Update your browser and retry. Reframe keeps conversion on your device and does not upload your video to a server."]
  };
}

async function convertVideo({ ignoreCapacityWarning = false } = {}) {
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
  const outputChoice = elements.codecSelect.value;
  let exportBudget = null;
  if (outputChoice !== "wav-audio") {
    try {
      exportBudget = getUploadSizeBudget(platform, Number(elements.sourcePreview.duration), width, height);
    } catch (error) {
      showDiagnostics({
        title: "This video needs a shorter export",
        reasons: [error.message, "The " + platform.name + " export target is under " + formatBytes(platform.maxOutputBytes) + "."],
        solutions: ["Trim the video to a shorter duration.", "Choose a lower resolution if the source is unusually long.", "Try a shorter section of the original video."]
      });
      return;
    }
  }
  const capabilityIssue = await getBrowserCapabilityIssue(outputChoice, width, height);
  if (capabilityIssue) {
    showDiagnostics({
      title: "This browser cannot run the selected conversion",
      reasons: capabilityIssue.reasons,
      solutions: capabilityIssue.solutions
    });
    return;
  }
  const capacityIssue = getLocalCapacityIssue(state.file, elements.sourcePreview, width, height);
  if (capacityIssue && !ignoreCapacityWarning) {
    showDiagnostics({
      title: "Your device may struggle with this video",
      reasons: capacityIssue.reasons,
      solutions: capacityIssue.solutions,
      allowRetry: true
    });
    return;
  }
  abortDiskOutput();
  if (elements.codecSelect.value !== "wav-audio" && state.file.size >= 40 * 1024 * 1024 && typeof window.showSaveFilePicker === "function" && typeof WritableStream === "function") {
    try {
      const outputChoice = elements.codecSelect.value;
      const outputExtension = outputChoice.startsWith("mov") ? "mov" : outputChoice.startsWith("webm") ? "webm" : outputChoice.startsWith("mkv") ? "mkv" : outputChoice.startsWith("wav") ? "wav" : "mp4";
      const outputMime = outputExtension === "mov" ? "video/quicktime" : outputExtension === "webm" ? "video/webm" : outputExtension === "mkv" ? "video/x-matroska" : outputExtension === "wav" ? "audio/wav" : "video/mp4";
      const suggestedName = safeFilename(state.file.name) + "-" + platform.id + "-" + format.id + "." + outputExtension;
      const handle = await window.showSaveFilePicker({
        suggestedName,
        types: [{ description: outputExtension.toUpperCase() + " media", accept: { [outputMime]: ["." + outputExtension] } }]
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
  if (elements.codecSelect.value === "wav-audio") state.subjectTrack = [];
  else {
    try { state.subjectTrack = await analyzeMainSubject(jobId); }
    catch { state.subjectTrack = []; }
  }
  if (state.cancelled || jobId !== state.jobId) return;

  try {
    await convertWithMediabunny(platform, format, width, height, jobId, exportBudget);
  } catch (error) {
    abortDiskOutput();
    if (!state.cancelled && jobId === state.jobId) {
      showDiagnostics(explainLocalConversionFailure(error));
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
