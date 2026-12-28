import * as mediaModule from "https://esm.sh/mediabunny@1.66.8";
import { drawSmartFrame, drawAdvancedFitFrame, interpolateSubject } from "./smart-frame-engine.js?v=2";

let activeJob = null;
let activeConversion = null;
let cancelledJobs = new Set();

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

  const { jobId, file, width, height, subjectTrack, platform, format, framingMode = "smart-crop", writable } = message;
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
    const output = new media.Output({
      format: new media.Mp4OutputFormat(),
      target
    });
    let outputSize = 0;
    if (writable) {
      output.target.onwrite = (start, end) => { outputSize = Math.max(outputSize, end); };
    }
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("Your browser could not create a video rendering surface.");

    const processFrame = (sample) => {
      const sourceWidth = sample.displayWidth;
      const sourceHeight = sample.displayHeight;
      const subject = interpolateSubject(subjectTrack || [], sample.timestamp);
      const draw = (target, sx, sy, sw, sh, dx, dy, dw, dh) => sample.draw(target, sx, sy, sw, sh, dx, dy, dw, dh);
      if (framingMode === "natural-fit") drawAdvancedFitFrame(context, sourceWidth, sourceHeight, width, height, subject, draw);
      else drawSmartFrame(context, sourceWidth, sourceHeight, width, height, subject, draw);
      return canvas;
    };

    const conversion = await media.Conversion.init({
      input,
      output,
      tracks: "primary",
      video: {
        codec: "avc",
        quality: new media.Quality("high"),
        latencyMode: "realtime",
        hardwareAcceleration: "no-preference",
        contentHint: "motion",
        forceTranscode: true,
        process: processFrame,
        processedWidth: width,
        processedHeight: height
      }
    });
    activeConversion = conversion;
    if (cancelledJobs.has(jobId)) {
      await conversion.cancel();
      return;
    }
    if (!conversion.isValid) {
      const reasons = conversion.discardedTracks.map((item) => item.reason).join(", ");
      throw new Error("This browser cannot encode this video to MP4/H.264. " + reasons);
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
        type: "complete", jobId, savedToDisk: true, size: outputSize,
        width, height, ratio: format.ratio, platform: platform.name,
        format: format.name, filename: file.name
      });
    } else {
      const buffer = output.target.buffer;
      if (!buffer || !buffer.byteLength) throw new Error("The encoder returned an empty MP4 file.");
      self.postMessage({
        type: "complete", jobId, buffer,
        width, height, ratio: format.ratio, platform: platform.name,
        format: format.name, filename: file.name
      }, [buffer]);
    }
  } catch (error) {
    if (!cancelledJobs.has(jobId)) {
      self.postMessage({ type: "error", jobId, message: error?.message || "The browser could not complete this video conversion." });
    }
  } finally {
    input?.dispose();
    if (activeJob === jobId) {
      activeJob = null;
      activeConversion = null;
    }
    cancelledJobs.delete(jobId);
  }
};
