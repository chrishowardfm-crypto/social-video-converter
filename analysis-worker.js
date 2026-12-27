import { selectSubjectCandidate } from "./subject-tracking.js?v=2";

let detector = null;
let busy = false;
let lastPoint = null;

self.onmessage = async (event) => {
  const message = event.data || {};
  if (message.type === "init") {
    try {
      const vision = await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/vision_bundle.mjs");
      const fileset = await vision.FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm");
      const options = {
        baseOptions: {
          modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite"
        },
        runningMode: "VIDEO",
        minDetectionConfidence: 0.45
      };
      lastPoint = null;
      try {
        detector = await vision.FaceDetector.createFromOptions(fileset, {
          ...options,
          baseOptions: { ...options.baseOptions, delegate: "GPU" }
        });
      } catch {
        detector = await vision.FaceDetector.createFromOptions(fileset, options);
      }
      self.postMessage({ type: "ready" });
    } catch (error) {
      self.postMessage({ type: "error", message: error?.message || "Could not load the AI face detection model." });
    }
    return;
  }

  if (message.type !== "frame" || !detector || busy) {
    message.bitmap?.close?.();
    return;
  }

  busy = true;
  const { index, timestamp, bitmap } = message;
  try {
    const result = detector.detectForVideo(bitmap, Math.round(timestamp * 1000));
    const candidates = (result.detections || []).filter((item) => item.boundingBox).map((item) => {
      const box = item.boundingBox;
      return {
        area: box.width * box.height,
        width: box.width,
        height: box.height,
        x: Math.max(0.02, Math.min(0.98, (box.originX + box.width / 2) / bitmap.width)),
        y: Math.max(0.02, Math.min(0.98, (box.originY + box.height / 2) / bitmap.height))
      };
    });
    const previous = lastPoint;
    const best = selectSubjectCandidate(candidates, previous);
    if (best) lastPoint = { x: best.x, y: best.y };
    self.postMessage({
      type: "frame-result",
      index,
      point: best ? { ...lastPoint, width: best.width / bitmap.width, height: best.height / bitmap.height } : null
    });
  } catch (error) {
    self.postMessage({ type: "error", message: error?.message || "AI face detection failed on a video frame." });
  } finally {
    bitmap?.close?.();
    busy = false;
  }
};
