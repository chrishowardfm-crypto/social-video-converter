// Fit the complete source frame inside the destination canvas without cropping or stretching.
// Any unused canvas area is deliberately filled with slightly softened near-black.
export function drawOriginalFitFrame(context, sourceWidth, sourceHeight, targetWidth, targetHeight, draw) {
  if (![sourceWidth, sourceHeight, targetWidth, targetHeight].every((value) => Number.isFinite(value) && value > 0)) {
    throw new Error("The source or output frame dimensions are invalid.");
  }
  const scale = Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;
  const x = (targetWidth - drawWidth) / 2;
  const y = (targetHeight - drawHeight) / 2;
  context.fillStyle = "#17171f";
  context.fillRect(0, 0, targetWidth, targetHeight);
  draw(context, 0, 0, sourceWidth, sourceHeight, x, y, drawWidth, drawHeight);
  return { x, y, width: drawWidth, height: drawHeight };
}
