import * as mediaModule from "https://esm.sh/mediabunny@1.66.8";
import { getSmartFillCrop, getContainRect, getCoverRect } from "./subject-tracking.js?v=5";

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

  const { jobId, file, width, height, framingMode, subjectTrack, platform, format, writable } = message;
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

    const subjectAt = (timestamp) => {
      const points = subjectTrack || [];
      if (!points.length) return null;
      if (timestamp <= points[0].time) return points[0];
      if (timestamp >= points[points.length - 1].time) return points[points.length - 1];
      let right = points.findIndex((point) => point.time >= timestamp);
      if (right < 1) right = 1;
      const a = points[right - 1], b = points[right];
      const ratio = (timestamp - a.time) / Math.max(0.001, b.time - a.time);
      const point = { time: timestamp };
      for (const key of ["x", "y", "left", "top", "right", "bottom", "width", "height", "area"]) {
        if (Number.isFinite(a[key]) && Number.isFinite(b[key])) point[key] = a[key] + (b[key] - a[key]) * ratio;
      }
      return point;
    };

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

      if (framingMode === "smart-fill") {
        // Draw the source-derived full-bleed background first. Keep the foreground
        // drawing explicit below: drawWithFit() may clear/paint its own fit canvas
        // and can therefore reintroduce black letterbox bands over this backdrop.
        const backdrop = getCoverRect(sourceWidth, sourceHeight, width, height);
        const blur = Math.max(18, Math.round(Math.min(width, height) * 0.025));
        context.save();
        context.filter = "blur(" + blur + "px) brightness(0.58) saturate(1.08)";
        sample.draw(context, 0, 0, sourceWidth, sourceHeight,
          backdrop.x - blur * 2, backdrop.y - blur * 2,
          backdrop.width + blur * 4, backdrop.height + blur * 4);
        context.restore();
        context.fillStyle = "rgba(0, 0, 0, 0.12)";
        context.fillRect(0, 0, width, height);
      }

      if (framingMode === "smart-fill") {
        const crop = getSmartFillCrop(sourceWidth, sourceHeight, width, height, subjectAt(sample.timestamp));
        if (crop.mode === "crop") {
          sample.draw(context, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
        } else {
          // Exact proportional foreground placement. Never use drawWithFit here:
          // its internal canvas fill can overwrite the full-bleed backdrop.
          const fit = getContainRect(sourceWidth, sourceHeight, width, height);
          sample.draw(context, 0, 0, sourceWidth, sourceHeight, fit.x, fit.y, fit.width, fit.height);
        }
      } else {
        // Fit Full Frame intentionally keeps the original picture intact.
        const fit = getContainRect(sourceWidth, sourceHeight, width, height);
        sample.draw(context, 0, 0, sourceWidth, sourceHeight, fit.x, fit.y, fit.width, fit.height);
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
