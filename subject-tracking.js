// Subject tracking and crop geometry. Coordinates are normalized to the source frame.
export function selectSubjectCandidate(candidates, previous) {
  if (!candidates.length) return null;
  return [...candidates].sort((a, b) => score(b, previous) - score(a, previous))[0];
}
function score(candidate, previous) {
  const area = Math.max(0.0001, candidate.area || candidate.width * candidate.height || 0);
  if (!previous) return Math.pow(area, 0.35);
  const distance = Math.hypot(candidate.x - previous.x, candidate.y - previous.y);
  return Math.pow(area, 0.25) * (0.2 + 0.8 * Math.max(0.08, 1 - distance * 1.6));
}
export function smoothSubjectTrack(points) {
  if (points.length < 2) return points;
  const smoothed = points.map((point) => ({ ...point }));
  for (let i = 1; i < smoothed.length; i++) {
    const a = smoothed[i - 1], b = smoothed[i];
    for (const key of ["x", "y", "left", "top", "right", "bottom", "width", "height"]) {
      if (Number.isFinite(a[key]) && Number.isFinite(b[key])) b[key] = a[key] * 0.35 + b[key] * 0.65;
    }
  }
  return smoothed;
}
export function poseToSubjectCandidate(landmarks, threshold = 0.35) {
  if (!Array.isArray(landmarks) || landmarks.length < 29) return null;
  const indices = [0,11,12,13,14,15,16,23,24,25,26,27,28];
  const visible = indices.map(i => landmarks[i]).filter(p =>
    p && Number.isFinite(p.x) && Number.isFinite(p.y) && (p.visibility == null || p.visibility >= threshold)
  );
  if (visible.length < 3) return null;
  const left = Math.max(0, Math.min(...visible.map(p => p.x)));
  const right = Math.min(1, Math.max(...visible.map(p => p.x)));
  const top = Math.max(0, Math.min(...visible.map(p => p.y)));
  const bottom = Math.min(1, Math.max(...visible.map(p => p.y)));
  if (right - left < 0.025 || bottom - top < 0.04) return null;
  return { left, top, right, bottom, x:(left+right)/2, y:(top+bottom)/2,
    width:right-left, height:bottom-top, area:(right-left)*(bottom-top), kind:"person" };
}
export function faceToSubjectCandidate(box, frameWidth, frameHeight) {
  if (!box || !frameWidth || !frameHeight) return null;
  const l=box.originX/frameWidth, t=box.originY/frameHeight, w=box.width/frameWidth, h=box.height/frameHeight;
  const left=Math.max(0,l-w*1.1), right=Math.min(1,l+w*2.1);
  const top=Math.max(0,t-h*0.65), bottom=Math.min(1,t+h*5.2);
  return { left,top,right,bottom,x:(left+right)/2,y:(top+bottom)/2,width:right-left,height:bottom-top,
    area:(right-left)*(bottom-top),kind:"face-estimate" };
}
// Only return a full-bleed crop when the estimated person plus safety margin fits.
// Otherwise callers must use contain, protecting heads and bodies from being cut off.
export function getSmartFillCrop(sourceWidth, sourceHeight, targetWidth, targetHeight, subject = null) {
  if (![sourceWidth,sourceHeight,targetWidth,targetHeight].every(v => Number.isFinite(v) && v > 0))
    throw new RangeError("Frame dimensions must be positive finite numbers.");
  const ratio=targetWidth/targetHeight, sourceRatio=sourceWidth/sourceHeight;
  const cropWidth=sourceRatio>ratio ? sourceHeight*ratio : sourceWidth;
  const cropHeight=sourceRatio>ratio ? sourceHeight : sourceWidth/ratio;
  if (!subject || ![subject.left,subject.top,subject.right,subject.bottom].every(Number.isFinite))
    return { mode:"contain", reason:"no-subject-detection" };
  const bw=(subject.right-subject.left)*sourceWidth, bh=(subject.bottom-subject.top)*sourceHeight;
  // Keep a modest safety margin. The previous 10–12% padding rejected almost every full-body
  // subject in a portrait-to-portrait crop, forcing the export into the unchanged full-frame fit.
  // A small margin lets the crop fill when the detected person genuinely fits, while the
  // explicit bounds check below still prevents cutting off detected landmarks.
  const px=Math.max(bw*0.035,sourceWidth*0.005), py=Math.max(bh*0.025,sourceHeight*0.005);
  if (bw+2*px>cropWidth || bh+2*py>cropHeight)
    return { mode:"contain", reason:"subject-does-not-fit-safely" };
  const cx=(subject.left+subject.right)*sourceWidth/2, cy=(subject.top+subject.bottom)*sourceHeight/2;
  const x=Math.max(0,Math.min(sourceWidth-cropWidth,cx-cropWidth/2));
  const y=Math.max(0,Math.min(sourceHeight-cropHeight,cy-cropHeight/2));
  const fits=subject.left*sourceWidth-px>=x-0.5 && subject.right*sourceWidth+px<=x+cropWidth+0.5 &&
    subject.top*sourceHeight-py>=y-0.5 && subject.bottom*sourceHeight+py<=y+cropHeight+0.5;
  return fits ? {mode:"crop",x,y,width:cropWidth,height:cropHeight} : {mode:"contain",reason:"subject-outside-safe-crop"};
}
export function getContainRect(sourceWidth,sourceHeight,targetWidth,targetHeight,margin=0) {
  if (![sourceWidth,sourceHeight,targetWidth,targetHeight].every(v=>Number.isFinite(v)&&v>0))
    throw new RangeError("Frame dimensions must be positive finite numbers.");
  const m=Math.max(0,Math.min(0.12,Number.isFinite(margin)?margin:0));
  const scale=Math.min(targetWidth/sourceWidth,targetHeight/sourceHeight)*(1-2*m);
  const width=sourceWidth*scale,height=sourceHeight*scale;
  return {x:(targetWidth-width)/2,y:(targetHeight-height)/2,width,height,scale};
}

// Geometry for a full-canvas backdrop; foreground remains contained and undistorted.
export function getCoverRect(sourceWidth, sourceHeight, targetWidth, targetHeight) {
  if (![sourceWidth, sourceHeight, targetWidth, targetHeight].every(v => Number.isFinite(v) && v > 0))
    throw new RangeError("Frame dimensions must be positive finite numbers.");
  const scale = Math.max(targetWidth / sourceWidth, targetHeight / sourceHeight);
  const width = sourceWidth * scale, height = sourceHeight * scale;
  return { x: (targetWidth - width) / 2, y: (targetHeight - height) / 2, width, height, scale };
}
