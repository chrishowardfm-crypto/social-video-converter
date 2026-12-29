import * as mediaModule from "https://esm.sh/mediabunny@1.66.8";
import { drawSmartFrame, interpolateSubject } from "./smart-frame-engine.js?v=8";
import { drawAdvancedExpandedFrame } from "./local-outpaint.js?v=1";

let activeJob = null;
let activeConversion = null;
let cancelledJobs = new Set();
let lastPreviewAt = 0;
let previewPending = false;

self.onmessage = async (event) => {
  const message = event.data || {};
  if (message.type === "cancel") {
    cancelledJobs.add(message.jobId);
    if (activeJob === message.jobId && activeConversion) {
      try { await activeConversion.cancel(); } catch {}
    }
    return;
  }
  if (message.type !== "convert") return;

  const { jobId, file, width, height, subjectTrack, platform, format, outputChoice = "mp4-avc", framingMode = "standard", advancedBackground = null, writable, maxOutputBytes, videoBitrate, audioBitrate } = message;
  activeJob = jobId;
  let input = null;
  try {
    if (cancelledJobs.has(jobId)) return;
    const media = mediaModule;
    input = new media.Input({
      source: new media.BlobSource(file),
      formats: media.ALL_FORMATS
    });
    const target = writable
      ? new media.StreamTarget(writable, { chunked: true, chunkSize: 4 * 1024 * 1024 })
      : new media.BufferTarget();
    const outputDefinitions = {
      "mp4-avc": { format: new media.Mp4OutputFormat(), codec: "avc", extension: "mp4", mimeType: "video/mp4", label: "MP4 · H.264" },
      "mov-avc": { format: new media.MovOutputFormat(), codec: "avc", extension: "mov", mimeType: "video/quicktime", label: "MOV · H.264" },
      "webm-vp9": { format: new media.WebMOutputFormat(), codec: "vp9", extension: "webm", mimeType: "video/webm", label: "WebM · VP9" },
      "webm-av1": { format: new media.WebMOutputFormat(), codec: "av1", extension: "webm", mimeType: "video/webm", label: "WebM · AV1" },
      "mkv-vp9": { format: new media.MkvOutputFormat(), codec: "vp9", extension: "mkv", mimeType: "video/x-matroska", label: "MKV · VP9" },
      "mkv-av1": { format: new media.MkvOutputFormat(), codec: "av1", extension: "mkv", mimeType: "video/x-matroska", label: "MKV · AV1" },
      "wav-audio": { format: new media.WavOutputFormat(), codec: null, extension: "wav", mimeType: "audio/wav", label: "WAV · PCM audio", audioOnly: true }
    };
    const selectedOutput = outputDefinitions[outputChoice];
    if (!selectedOutput) throw new Error("Choose a supported output format.");
    const output = new media.Output({ format: selectedOutput.format, target });
    let outputSize = 0;
    if (writable) {
      output.target.onwrite = (start, end) => { outputSize = Math.max(outputSize, end); };
    }
    const canvas = selectedOutput.audioOnly ? null : new OffscreenCanvas(width, height);
    const context = canvas?.getContext("2d", { alpha: false });
    if (!selectedOutput.audioOnly && !context) throw new Error("Your browser could not create a video rendering surface.");

    const processFrame = (sample) => {
      const sourceWidth = sample.displayWidth;
      const sourceHeight = sample.displayHeight;
      const subject = interpolateSubject(subjectTrack || [], sample.timestamp);
      const draw = (target, sx, sy, sw, sh, dx, dy, dw, dh) => sample.draw(target, sx, sy, sw, sh, dx, dy, dw, dh);
      if (framingMode === "advanced") {
        drawAdvancedExpandedFrame(context, sourceWidth, sourceHeight, width, height, advancedBackground, draw);
      } else {
        drawSmartFrame(context, sourceWidth, sourceHeight, width, height, subject, draw);
      }
      const now = performance.now();
      if (now - lastPreviewAt >= 300 && !previewPending) {
        lastPreviewAt = now;
        previewPending = true;
        createImageBitmap(canvas).then((bitmap) => {
          if (activeJob === jobId && !cancelledJobs.has(jobId)) {
            self.postMessage({ type: "preview-frame", jobId, bitmap }, [bitmap]);
          } else {
            bitmap.close?.();
          }
        }).catch(() => {}).finally(() => { previewPending = false; });
      }
      return canvas;
    };

    const conversion = await media.Conversion.init({
      input,
      output,
      tracks: "primary",
      video: selectedOutput.audioOnly ? { discard: true } : {
        codec: selectedOutput.codec,
        quality: new media.Quality({ bitrate: videoBitrate, bitrateMode: "constant" }),
        frameRate: 30,
        latencyMode: "quality",
        hardwareAcceleration: "no-preference",
        contentHint: "motion",
        forceTranscode: true,
        process: processFrame,
        processedWidth: width,
        processedHeight: height
      },
      audio: selectedOutput.audioOnly ? {} : {
        quality: new media.Quality({ bitrate: audioBitrate, bitrateMode: "constant" }),
        forceTranscode: true
      }
    });
    activeConversion = conversion;
    if (cancelledJobs.has(jobId)) {
      await conversion.cancel();
      return;
    }
    if (!conversion.isValid) {
      const reasons = conversion.discardedTracks.map((item) => item.reason).join(", ");
      throw new Error("This browser cannot encode the selected output codec/container. Try MP4/H.264, MOV/H.264 or WebM/VP9 instead. " + reasons);
    }
    conversion.onProgress = (progress) => {
      if (activeJob === jobId && !cancelledJobs.has(jobId)) {
        self.postMessage({ type: "progress", jobId, progress });
      }
    };
    await conversion.execute();
    if (cancelledJobs.has(jobId)) return;
    if (writable) {
      if (!outputSize) throw new Error("The encoder returned an empty MP4 file.");
      self.postMessage({
        type: "complete", jobId, savedToDisk: true, size: outputSize, maxOutputBytes,
        width, height, ratio: format.ratio, platform: platform.name,
        format: format.name, filename: file.name, mimeType: selectedOutput.mimeType,
        extension: selectedOutput.extension, label: selectedOutput.label, audioOnly: !!selectedOutput.audioOnly
      });
    } else {
      const buffer = output.target.buffer;
      if (!buffer || !buffer.byteLength) throw new Error("The encoder returned an empty MP4 file.");
      self.postMessage({
        type: "complete", jobId, buffer, maxOutputBytes,
        width, height, ratio: format.ratio, platform: platform.name,
        format: format.name, filename: file.name, mimeType: selectedOutput.mimeType,
        extension: selectedOutput.extension, label: selectedOutput.label, audioOnly: !!selectedOutput.audioOnly
      }, [buffer]);
    }
  } catch (error) {
    if (!cancelledJobs.has(jobId)) {
      self.postMessage({ type: "error", jobId, message: error?.message || "The browser could not complete this video conversion." });
    }
  } finally {
    input?.dispose();
    advancedBackground?.close?.();
    if (activeJob === jobId) {
      activeJob = null;
      activeConversion = null;
    }
    cancelledJobs.delete(jobId);
  }
};
