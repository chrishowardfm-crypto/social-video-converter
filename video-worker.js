import * as mediaModule from "https://esm.sh/mediabunny@1.66.8";
import { getAiFitScale } from "./subject-tracking.js";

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
    const backgroundScale = Math.min(1, 480 / Math.max(width, height));
    const backgroundCanvas = new OffscreenCanvas(
      Math.max(2, Math.round(width * backgroundScale)),
      Math.max(2, Math.round(height * backgroundScale))
    );
    const backgroundContext = backgroundCanvas.getContext("2d", { alpha: false });

    const subjectAt = (timestamp) => {
      const points = subjectTrack || [];
      if (!points.length) return { x: 0.5, y: 0.5, width: 0, height: 0 };
      if (timestamp <= points[0].time) return points[0];
      if (timestamp >= points[points.length - 1].time) return points[points.length - 1];
      let right = points.findIndex((point) => point.time >= timestamp);
      if (right < 1) right = 1;
      const a = points[right - 1], b = points[right];
      const ratio = (timestamp - a.time) / Math.max(0.001, b.time - a.time);
      return {
        x: a.x + (b.x - a.x) * ratio,
        y: a.y + (b.y - a.y) * ratio,
        width: (a.width || 0) + ((b.width || 0) - (a.width || 0)) * ratio,
        height: (a.height || 0) + ((b.height || 0) - (a.height || 0)) * ratio
      };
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
        const cropWidth = sourceRatio > targetRatio ? sourceHeight * targetRatio : sourceWidth;
        const cropHeight = sourceRatio > targetRatio ? sourceHeight : sourceWidth / targetRatio;
        const focus = subjectAt(sample.timestamp);
        const sx = Math.max(0, Math.min(sourceWidth - cropWidth, focus.x * sourceWidth - cropWidth / 2));
        const sy = Math.max(0, Math.min(sourceHeight - cropHeight, focus.y * sourceHeight - cropHeight / 2));
        sample.draw(context, sx, sy, cropWidth, cropHeight, 0, 0, width, height);
      } else if (framingMode === "smart-fit") {
        backgroundContext.fillStyle = "#111";
        backgroundContext.fillRect(0, 0, backgroundCanvas.width, backgroundCanvas.height);
        backgroundContext.filter = "blur(12px) brightness(.66)";
        sample.drawWithFit(backgroundContext, { fit: "cover" });
        backgroundContext.filter = "none";
        context.drawImage(backgroundCanvas, 0, 0, width, height);

        const focus = subjectAt(sample.timestamp);
        const containScale = Math.min(width / sourceWidth, height / sourceHeight);
        const aiScale = getAiFitScale(focus, sourceWidth, sourceHeight, width, height);
        const drawWidth = sourceWidth * containScale * aiScale;
        const drawHeight = sourceHeight * containScale * aiScale;
        sample.draw(context, 0, 0, sourceWidth, sourceHeight,
          (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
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
        quality: new media.Quality("high"),
        latencyMode: "quality",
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
