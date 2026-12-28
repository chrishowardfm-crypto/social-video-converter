/**
 * Browser-only scene expansion geometry and compositing.
 * The original video frame is always fitted proportionally; no source pixels are cropped.
 */
export function getContainRect(sourceWidth, sourceHeight, targetWidth, targetHeight) {
  if (![sourceWidth, sourceHeight, targetWidth, targetHeight].every((value) => Number.isFinite(value) && value > 0)) {
    throw new RangeError("Source and output dimensions must be positive finite numbers.");
  }
  const scale = Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
  const width = sourceWidth * scale;
  const height = sourceHeight * scale;
  return { x: (targetWidth - width) / 2, y: (targetHeight - height) / 2, width, height, scale };
}

export function getOutpaintGeometry(sourceWidth, sourceHeight, targetWidth, targetHeight, modelSize = 512) {
  const outputRegion = getContainRect(targetWidth, targetHeight, modelSize, modelSize);
  const sourceRect = getContainRect(sourceWidth, sourceHeight, targetWidth, targetHeight);
  const scaleX = outputRegion.width / targetWidth;
  const scaleY = outputRegion.height / targetHeight;
  const modelSourceRect = {
    x: outputRegion.x + sourceRect.x * scaleX,
    y: outputRegion.y + sourceRect.y * scaleY,
    width: sourceRect.width * scaleX,
    height: sourceRect.height * scaleY
  };
  return {
    outputRegion, sourceRect, modelSourceRect, modelSize,
    needsExpansion: Math.abs(sourceWidth / sourceHeight - targetWidth / targetHeight) > 1e-5
  };
}

export function drawAdvancedExpandedFrame(context, sourceWidth, sourceHeight, targetWidth, targetHeight, background, draw) {
  if (!context || typeof draw !== "function") throw new TypeError("A 2D context and frame drawing callback are required.");
  const sourceRect = getContainRect(sourceWidth, sourceHeight, targetWidth, targetHeight);
  context.save();
  try {
    context.clearRect(0, 0, targetWidth, targetHeight);
    if (background) {
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(background, 0, 0, targetWidth, targetHeight);
    } else {
      context.fillStyle = "#101114";
      context.fillRect(0, 0, targetWidth, targetHeight);
    }
    draw(context, 0, 0, sourceWidth, sourceHeight, sourceRect.x, sourceRect.y, sourceRect.width, sourceRect.height);
  } finally {
    context.restore();
  }
  return { mode: "ai-scene-expansion", sourceRect };
}
