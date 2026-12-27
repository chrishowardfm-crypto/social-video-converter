import { getSmartFillCrop, getContainRect, getCoverRect } from "./subject-tracking.js?v=5";

/**
 * One framing decision for every source/target pair.
 * Safe subject crop = edge-to-edge original pixels.
 * Unsafe/unknown crop = full source contained over a softened source-derived backdrop.
 */
export function getAutoFramePlan(sourceWidth, sourceHeight, targetWidth, targetHeight, subject = null) {
  const crop = getSmartFillCrop(sourceWidth, sourceHeight, targetWidth, targetHeight, subject);
  return {
    mode: crop.mode === "crop" ? "crop" : "contain",
    reason: crop.reason || "subject-fits",
    crop: crop.mode === "crop" ? crop : null,
    fit: getContainRect(sourceWidth, sourceHeight, targetWidth, targetHeight),
    backdrop: getCoverRect(sourceWidth, sourceHeight, targetWidth, targetHeight)
  };
}

/**
 * draw(sourceRect -> destinationRect) abstracts HTMLVideoElement.drawImage and
 * Mediabunny's VideoSample.draw, keeping preview and exported frames identical.
 */
export function drawAutoFrame(context, sourceWidth, sourceHeight, targetWidth, targetHeight, subject, draw) {
  if (typeof draw !== "function") throw new TypeError("A frame drawing function is required.");
  const plan = getAutoFramePlan(sourceWidth, sourceHeight, targetWidth, targetHeight, subject);
  context.save();
  context.clearRect(0, 0, targetWidth, targetHeight);
  context.fillStyle = "#111";
  context.fillRect(0, 0, targetWidth, targetHeight);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";

  // Full-bleed background uses only the current source frame. Blur when supported;
  // otherwise darken the cover image rather than leaving black or empty bars.
  const blur = Math.max(16, Math.round(Math.min(targetWidth, targetHeight) * 0.022));
  context.save();
  if ("filter" in context) context.filter = "blur(" + blur + "px) brightness(0.62) saturate(1.06)";
  draw(context, 0, 0, sourceWidth, sourceHeight,
    plan.backdrop.x - blur * 2, plan.backdrop.y - blur * 2,
    plan.backdrop.width + blur * 4, plan.backdrop.height + blur * 4);
  context.restore();
  context.fillStyle = "rgba(0, 0, 0, 0.14)";
  context.fillRect(0, 0, targetWidth, targetHeight);

  if (plan.mode === "crop") {
    const crop = plan.crop;
    draw(context, crop.x, crop.y, crop.width, crop.height, 0, 0, targetWidth, targetHeight);
  } else {
    const fit = plan.fit;
    draw(context, 0, 0, sourceWidth, sourceHeight, fit.x, fit.y, fit.width, fit.height);
  }
  context.restore();
  return plan;
}
