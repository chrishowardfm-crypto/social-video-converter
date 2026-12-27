// Small, deterministic helpers for choosing and smoothing a face track.
// Coordinates are normalized to the source frame (0..1); area is normalized too.
export function selectSubjectCandidate(candidates, previous) {
  if (!candidates.length) return null;
  return [...candidates].sort((a, b) => score(b, previous) - score(a, previous))[0];
}

function score(candidate, previous) {
  const area = Math.max(0, candidate.area || 0);
  if (!previous) return Math.pow(area, 0.35);
  const distance = Math.hypot(candidate.x - previous.x, candidate.y - previous.y);
  const continuity = Math.max(0.12, 1 - distance * 1.8);
  return Math.pow(area, 0.35) * (0.15 + 0.85 * continuity);
}

export function smoothSubjectTrack(points) {
  if (points.length < 2) return points;
  const smoothed = points.map((point) => ({ ...point }));
  for (let index = 1; index < smoothed.length; index++) {
    smoothed[index].x = smoothed[index - 1].x * 0.25 + smoothed[index].x * 0.75;
    smoothed[index].y = smoothed[index - 1].y * 0.25 + smoothed[index].y * 0.75;
  }
  return smoothed;
}


export function getAiFitScale(subject, sourceWidth, sourceHeight, targetWidth, targetHeight) {
  const containScale = Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
  let scale = 0.92;
  if (subject && Number.isFinite(subject.width) && Number.isFinite(subject.height)) {
    const faceWidth = subject.width * sourceWidth * containScale;
    const faceHeight = subject.height * sourceHeight * containScale;
    if (faceWidth > 0) scale = Math.min(scale, (targetWidth * 0.24) / faceWidth);
    if (faceHeight > 0) scale = Math.min(scale, (targetHeight * 0.24) / faceHeight);
  }
  return Math.max(0.42, Math.min(1, scale));
}


// Return a full-bleed crop matching the output ratio, positioned around the
// tracked subject. Aspect-ratio mismatches require cropping or empty space;
// this mode chooses cropping so the output canvas is filled edge-to-edge.
export function getSmartFillCrop(sourceWidth, sourceHeight, targetWidth, targetHeight, subject = null) {
  const targetRatio = targetWidth / targetHeight;
  const sourceRatio = sourceWidth / sourceHeight;
  const cropWidth = sourceRatio > targetRatio ? sourceHeight * targetRatio : sourceWidth;
  const cropHeight = sourceRatio > targetRatio ? sourceHeight : sourceWidth / targetRatio;
  const focusX = Math.max(0, Math.min(1, Number.isFinite(subject?.x) ? subject.x : 0.5));
  const focusY = Math.max(0, Math.min(1, Number.isFinite(subject?.y) ? subject.y : 0.5));
  const x = Math.max(0, Math.min(sourceWidth - cropWidth, focusX * sourceWidth - cropWidth / 2));
  const y = Math.max(0, Math.min(sourceHeight - cropHeight, focusY * sourceHeight - cropHeight / 2));
  return { x, y, width: cropWidth, height: cropHeight };
}


// Fit the complete source frame inside the destination without stretching or cropping.
// The returned rectangle is centered and preserves the source aspect ratio.
export function getContainRect(sourceWidth, sourceHeight, targetWidth, targetHeight, margin = 0) {
  if (![sourceWidth, sourceHeight, targetWidth, targetHeight].every((value) => Number.isFinite(value) && value > 0)) {
    throw new RangeError("Frame dimensions must be positive finite numbers.");
  }
  const safeMargin = Math.max(0, Math.min(0.12, Number.isFinite(margin) ? margin : 0));
  const scale = Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight) * (1 - safeMargin * 2);
  const width = sourceWidth * scale;
  const height = sourceHeight * scale;
  return { x: (targetWidth - width) / 2, y: (targetHeight - height) / 2, width, height, scale };
}
