/**
 * Professional Smart Frame Engine
 * ------------------------------
 * One source of truth for subject analysis geometry, temporal tracking,
 * aspect-ratio crop planning and frame rendering. All coordinates in tracks
 * are normalized (0..1); crop rectangles are source pixels.
 *
 * This engine never stretches source imagery. It uses a subject-safe crop when
 * possible and a centered or subject-biased fill crop when tracking is missing
 * or a detected subject is larger than the available crop window.
 */

const EPSILON = 1e-6;
const TRACK_FIELDS = ["x", "y", "left", "top", "right", "bottom", "width", "height", "area"];

function finitePositive(...values) {
  return values.every((value) => Number.isFinite(value) && value > 0);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function boxFromEdges(left, top, right, bottom, kind) {
  left = clamp(left, 0, 1);
  top = clamp(top, 0, 1);
  right = clamp(right, 0, 1);
  bottom = clamp(bottom, 0, 1);
  if (right - left < 0.012 || bottom - top < 0.018) return null;
  return {
    left, top, right, bottom,
    x: (left + right) / 2,
    y: (top + bottom) / 2,
    width: right - left,
    height: bottom - top,
    area: (right - left) * (bottom - top),
    kind
  };
}

/** Select a stable, prominent detection while penalizing implausible jumps. */
export function selectSubjectCandidate(candidates, previous) {
  if (!Array.isArray(candidates) || !candidates.length) return null;
  const valid = candidates.filter((candidate) =>
    candidate && [candidate.x, candidate.y, candidate.left, candidate.top, candidate.right, candidate.bottom]
      .every(Number.isFinite) && candidate.right > candidate.left && candidate.bottom > candidate.top
  );
  if (!valid.length) return null;
  const score = (candidate) => {
    const area = clamp(candidate.area || candidate.width * candidate.height || 0.001, 0.001, 1);
    const confidence = clamp(Number.isFinite(candidate.confidence) ? candidate.confidence : 0.7, 0, 1);
    if (!previous) return Math.pow(area, 0.28) * (0.65 + confidence * 0.35);
    const distance = Math.hypot(candidate.x - previous.x, candidate.y - previous.y);
    const continuity = Math.exp(-distance * 2.2);
    return Math.pow(area, 0.2) * (0.35 + confidence * 0.25 + continuity * 0.4);
  };
  return valid.reduce((best, candidate) => !best || score(candidate) > score(best) ? candidate : best, null);
}

/** Convert MediaPipe pose landmarks to a conservative full-body subject box. */
export function poseToSubjectCandidate(landmarks, threshold = 0.35) {
  if (!Array.isArray(landmarks) || landmarks.length < 29) return null;
  const indices = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
  const visible = indices.map((index) => landmarks[index]).filter((point) =>
    point && Number.isFinite(point.x) && Number.isFinite(point.y) &&
    (point.visibility == null || point.visibility >= threshold)
  );
  if (visible.length < 3) return null;
  const left = Math.min(...visible.map((point) => point.x));
  const right = Math.max(...visible.map((point) => point.x));
  const top = Math.min(...visible.map((point) => point.y));
  const bottom = Math.max(...visible.map((point) => point.y));
  return boxFromEdges(left, top, right, bottom, "person");
}

/** Expand a face detection into an approximate head-and-upper-body region. */
export function faceToSubjectCandidate(box, frameWidth, frameHeight) {
  if (!box || !finitePositive(frameWidth, frameHeight, box.width, box.height) ||
      !Number.isFinite(box.originX) || !Number.isFinite(box.originY)) return null;
  const left = box.originX / frameWidth;
  const top = box.originY / frameHeight;
  const width = box.width / frameWidth;
  const height = box.height / frameHeight;
  return boxFromEdges(left - width * 0.85, top - height * 0.55,
    left + width * 1.85, top + height * 5.0, "face-estimate");
}

/**
 * Remove frame-to-frame detector jitter without introducing a large tracking
 * lag. A forward and backward pass makes the smoothed track time-symmetric.
 */
export function smoothSubjectTrack(points) {
  if (!Array.isArray(points) || points.length < 2) return Array.isArray(points) ? points : [];
  const clean = points.filter((point) => point && Number.isFinite(point.time) &&
    [point.left, point.top, point.right, point.bottom].every(Number.isFinite))
    .map((point) => ({ ...point }));
  if (clean.length < 2) return clean;
  const pass = (items, alpha) => {
    const result = items.map((point) => ({ ...point }));
    for (let index = 1; index < result.length; index++) {
      const previous = result[index - 1], current = result[index];
      const dt = Math.max(0.04, current.time - previous.time);
      const weight = clamp(alpha + Math.min(0.18, dt * 0.035), 0.48, 0.78);
      for (const key of ["left", "top", "right", "bottom"]) {
        current[key] = previous[key] * (1 - weight) + current[key] * weight;
      }
      current.x = (current.left + current.right) / 2;
      current.y = (current.top + current.bottom) / 2;
      current.width = current.right - current.left;
      current.height = current.bottom - current.top;
      current.area = current.width * current.height;
    }
    return result;
  };
  return pass(pass(clean, 0.62).reverse(), 0.62).reverse();
}

/** Interpolate a tracked subject at an arbitrary decoded-frame timestamp. */
export function interpolateSubject(track, timestamp) {
  if (!Array.isArray(track) || !track.length || !Number.isFinite(timestamp)) return null;
  if (timestamp <= track[0].time) return { ...track[0] };
  const last = track[track.length - 1];
  if (timestamp >= last.time) return { ...last };
  let low = 0, high = track.length - 1;
  while (low + 1 < high) {
    const middle = (low + high) >> 1;
    if (track[middle].time <= timestamp) low = middle;
    else high = middle;
  }
  const a = track[low], b = track[high];
  const span = b.time - a.time;
  if (span > 5) return { ...(timestamp - a.time < b.time - timestamp ? a : b) };
  const t = span > EPSILON ? (timestamp - a.time) / span : 0;
  const point = { time: timestamp, kind: a.kind === b.kind ? a.kind : "tracked-subject" };
  for (const key of TRACK_FIELDS) {
    if (Number.isFinite(a[key]) && Number.isFinite(b[key])) point[key] = a[key] + (b[key] - a[key]) * t;
  }
  return point;
}

export function getContainRect(sourceWidth, sourceHeight, targetWidth, targetHeight) {
  if (!finitePositive(sourceWidth, sourceHeight, targetWidth, targetHeight)) {
    throw new RangeError("Source and output dimensions must be positive finite numbers.");
  }
  const scale = Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
  const width = sourceWidth * scale;
  const height = sourceHeight * scale;
  return { x: (targetWidth - width) / 2, y: (targetHeight - height) / 2, width, height, scale };
}

export function getCoverRect(sourceWidth, sourceHeight, targetWidth, targetHeight) {
  if (!finitePositive(sourceWidth, sourceHeight, targetWidth, targetHeight)) {
    throw new RangeError("Source and output dimensions must be positive finite numbers.");
  }
  const scale = Math.max(targetWidth / sourceWidth, targetHeight / sourceHeight);
  const width = sourceWidth * scale;
  const height = sourceHeight * scale;
  return { x: (targetWidth - width) / 2, y: (targetHeight - height) / 2, width, height, scale };
}

/**
 * Decide the crop independently for each target ratio. Subject bounds include
 * headroom and side-room; the crop is clamped to source edges and accepted only
 * if every detected bound remains visible. Missing or unsafe tracking uses a
 * source-bounded fill crop, biased toward the detected subject when available.
 */
export function getSmartFramePlan(sourceWidth, sourceHeight, targetWidth, targetHeight, subject = null) {
  if (!finitePositive(sourceWidth, sourceHeight, targetWidth, targetHeight)) {
    throw new RangeError("Source and output dimensions must be positive finite numbers.");
  }
  const fit = getContainRect(sourceWidth, sourceHeight, targetWidth, targetHeight);
  const backdrop = getCoverRect(sourceWidth, sourceHeight, targetWidth, targetHeight);
  const ratio = targetWidth / targetHeight;
  const sourceRatio = sourceWidth / sourceHeight;

  // Wide 16:9 exports are a presentation format, not a subject-zoom format.
  // Preserve the complete source frame and scale it proportionally into the
  // output. The existing contain renderer supplies a soft full-bleed backdrop
  // for any aspect-ratio difference. Other output ratios retain smart cropping.
  if (Math.abs(ratio - 16 / 9) < 0.002) {
    return { mode: "contain", reason: "wide-16x9-fit-source", fit, backdrop, crop: null };
  }
  const cropWidth = sourceRatio > ratio ? sourceHeight * ratio : sourceWidth;
  const cropHeight = sourceRatio > ratio ? sourceHeight : sourceWidth / ratio;
  const validSubject = subject && [subject.left, subject.top, subject.right, subject.bottom].every(Number.isFinite);
  const fallbackPlan = (reason, centerX = sourceWidth / 2, centerY = sourceHeight / 2) => {
    const x = clamp(centerX - cropWidth / 2, 0, sourceWidth - cropWidth);
    const y = clamp(centerY - cropHeight / 2, 0, sourceHeight - cropHeight);
    return {
      mode: "crop",
      reason: reason + "-fill",
      fit,
      backdrop,
      crop: { x, y, width: cropWidth, height: cropHeight }
    };
  };
  if (!validSubject) return fallbackPlan("subject-not-confident");

  const left = clamp(subject.left, 0, 1) * sourceWidth;
  const right = clamp(subject.right, 0, 1) * sourceWidth;
  const top = clamp(subject.top, 0, 1) * sourceHeight;
  const bottom = clamp(subject.bottom, 0, 1) * sourceHeight;
  if (right <= left || bottom <= top) {
    return fallbackPlan("invalid-subject-bounds");
  }

  const subjectWidth = right - left;
  const subjectHeight = bottom - top;
  const safeX = Math.max(sourceWidth * 0.012, subjectWidth * 0.055);
  const safeY = Math.max(sourceHeight * 0.012, subjectHeight * 0.045);
  if (subjectWidth + safeX * 2 > cropWidth || subjectHeight + safeY * 2 > cropHeight) {
    return fallbackPlan("subject-exceeds-crop-window", (left + right) / 2, (top + bottom) / 2);
  }

  const centerX = (left + right) / 2;
  // Place a little more room above the head than below the feet.
  const centerY = (top + bottom) / 2 - cropHeight * 0.035;
  const x = clamp(centerX - cropWidth / 2, 0, sourceWidth - cropWidth);
  const y = clamp(centerY - cropHeight / 2, 0, sourceHeight - cropHeight);
  const crop = { x, y, width: cropWidth, height: cropHeight };
  // Safety padding may extend beyond the source edge. Clamp it to the real
  // image bounds so a subject touching an edge is not rejected when no pixels
  // beyond that edge exist to crop away.
  const safeLeft = Math.max(0, left - safeX);
  const safeRight = Math.min(sourceWidth, right + safeX);
  const safeTop = Math.max(0, top - safeY);
  const safeBottom = Math.min(sourceHeight, bottom + safeY);
  const safe = safeLeft >= x - 0.5 && safeRight <= x + cropWidth + 0.5 &&
    safeTop >= y - 0.5 && safeBottom <= y + cropHeight + 0.5;
  return safe
    ? { mode: "crop", reason: "subject-safe-crop", fit, backdrop, crop }
    : fallbackPlan("subject-near-frame-edge", centerX, centerY);
}

/**
 * Render a complete output frame. The draw callback maps a source rectangle to
 * a destination rectangle, allowing the same code to work with HTMLVideoElement
 * and Mediabunny VideoSample sources.
 */
/**
 * Advanced AI smart crop.
 *
 * Fill the complete output canvas with one continuous, proportionate crop of
 * the original frame. The on-device person track supplies the focal point so
 * the crop follows the subject instead of blindly cropping from the center.
 * No mirrored tiles, blurred panels, stretching, or synthetic pixels are used.
 */
export function getAdvancedFramePlan(sourceWidth, sourceHeight, targetWidth, targetHeight, subject = null) {
  if (!finitePositive(sourceWidth, sourceHeight, targetWidth, targetHeight)) {
    throw new RangeError("Source and output dimensions must be positive finite numbers.");
  }
  const targetRatio = targetWidth / targetHeight;
  const sourceRatio = sourceWidth / sourceHeight;
  const cropWidth = sourceRatio > targetRatio ? sourceHeight * targetRatio : sourceWidth;
  const cropHeight = sourceRatio > targetRatio ? sourceHeight : sourceWidth / targetRatio;
  const hasBounds = subject && [subject.left, subject.top, subject.right, subject.bottom].every(Number.isFinite);
  const centerX = hasBounds ? clamp((subject.left + subject.right) / 2, 0, 1) * sourceWidth
    : (Number.isFinite(subject?.x) ? clamp(subject.x, 0, 1) * sourceWidth : sourceWidth / 2);
  let centerY = sourceHeight / 2;
  if (hasBounds) {
    const top = clamp(subject.top, 0, 1) * sourceHeight;
    const bottom = clamp(subject.bottom, 0, 1) * sourceHeight;
    const subjectHeight = Math.max(0, bottom - top);
    // If a portrait subject must be reframed into a much wider canvas, bias
    // the short vertical crop toward the head/upper torso, not the waist/feet.
    // When the subject is taller than the available crop (common when
    // converting portrait footage to landscape), anchor near the top of the
    // detected person so the head remains in frame and the crop shows the
    // upper body. A center-of-person crop would often cut off the head.
    centerY = subjectHeight > cropHeight
      ? top + cropHeight * 0.48
      : (top + bottom) / 2;
  } else if (Number.isFinite(subject?.y)) {
    centerY = clamp(subject.y, 0, 1) * sourceHeight;
  }
  const x = clamp(centerX - cropWidth / 2, 0, sourceWidth - cropWidth);
  const y = clamp(centerY - cropHeight / 2, 0, sourceHeight - cropHeight);
  return {
    mode: "cover-crop",
    reason: hasBounds ? "subject-aware-fill" : "center-fill-no-subject",
    crop: { x, y, width: cropWidth, height: cropHeight },
    focalPoint: { x: centerX / sourceWidth, y: centerY / sourceHeight }
  };
}

export function drawAdvancedSmartCrop(context, sourceWidth, sourceHeight, targetWidth, targetHeight, subject, draw) {
  if (!context || typeof draw !== "function") throw new TypeError("A 2D context and frame drawing callback are required.");
  const plan = getAdvancedFramePlan(sourceWidth, sourceHeight, targetWidth, targetHeight, subject);
  const crop = plan.crop;
  context.save();
  try {
    context.clearRect(0, 0, targetWidth, targetHeight);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    // Exactly one source draw: the selected crop fills the whole output.
    draw(context, crop.x, crop.y, crop.width, crop.height, 0, 0, targetWidth, targetHeight);
  } finally {
    context.restore();
  }
  return plan;
}

export function drawSmartFrame(context, sourceWidth, sourceHeight, targetWidth, targetHeight, subject, draw) {
  if (!context || typeof draw !== "function") throw new TypeError("A 2D context and frame drawing callback are required.");
  const plan = getSmartFramePlan(sourceWidth, sourceHeight, targetWidth, targetHeight, subject);
  context.save();
  try {
    context.clearRect(0, 0, targetWidth, targetHeight);
    context.fillStyle = "#101114";
    context.fillRect(0, 0, targetWidth, targetHeight);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";

    if (plan.mode === "contain") {
      const blur = Math.max(12, Math.round(Math.min(targetWidth, targetHeight) * 0.018));
      context.save();
      try {
        if ("filter" in context) context.filter = `blur(${blur}px) brightness(0.58) saturate(0.9)`;
        draw(context, 0, 0, sourceWidth, sourceHeight,
          plan.backdrop.x - blur * 2, plan.backdrop.y - blur * 2,
          plan.backdrop.width + blur * 4, plan.backdrop.height + blur * 4);
      } finally {
        context.restore();
      }
      context.fillStyle = "rgba(0,0,0,0.12)";
      context.fillRect(0, 0, targetWidth, targetHeight);
    }

    if (plan.mode === "crop") {
      const crop = plan.crop;
      draw(context, crop.x, crop.y, crop.width, crop.height, 0, 0, targetWidth, targetHeight);
    } else {
      const fit = plan.fit;
      draw(context, 0, 0, sourceWidth, sourceHeight, fit.x, fit.y, fit.width, fit.height);
    }
  } finally {
    context.restore();
  }
  return plan;
}
