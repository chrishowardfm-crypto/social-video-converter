import test from "node:test";
import assert from "node:assert/strict";
import {
  getSmartFramePlan, getContainRect, getCoverRect, drawAdvancedFitFrame, interpolateSubject,
  smoothSubjectTrack, selectSubjectCandidate, poseToSubjectCandidate,
  faceToSubjectCandidate
} from "../smart-frame-engine.js";

const subject = { left: 0.42, right: 0.58, top: 0.08, bottom: 0.72, x: 0.5, y: 0.4, width: 0.16, height: 0.64, area: 0.1024 };
const tallSubject = { left: 0.35, right: 0.65, top: 0.02, bottom: 0.98, x: 0.5, y: 0.5, width: 0.3, height: 0.96, area: 0.288 };

test("advanced AI fit draws the complete source proportionally and keeps it inside the selected frame", () => {
  const calls = [];
  const context = {
    filter: "none",
    save() {}, restore() {}, clearRect() {}, fillRect() {}, translate() {}, scale() {}
  };
  const sourceWidth = 1920, sourceHeight = 1080, targetWidth = 1080, targetHeight = 1920;
  const result = drawAdvancedFitFrame(context, sourceWidth, sourceHeight, targetWidth, targetHeight,
    { x: 0.72, y: 0.65 },
    (...args) => calls.push(args));
  const foreground = calls.at(-1);
  const [, sx, sy, sw, sh, dx, dy, dw, dh] = foreground;
  assert.deepEqual([sx, sy, sw, sh], [0, 0, sourceWidth, sourceHeight]);
  assert.ok(dw <= targetWidth && dh <= targetHeight);
  assert.ok(dx >= 0 && dy >= 0 && dx + dw <= targetWidth && dy + dh <= targetHeight);
  assert.ok(Math.abs(dw / dh - sourceWidth / sourceHeight) < 1e-9);
  assert.equal(result.mode, "natural-fit");
  assert.equal(result.subjectAware, true);
});

test("16:9 output fits portrait source proportionally without enlarging or cropping it", () => {
  const plan = getSmartFramePlan(1080, 1920, 1920, 1080, null);
  assert.equal(plan.mode, "contain");
  assert.equal(plan.reason, "wide-16x9-fit-source");
  assert.equal(plan.crop, null);
  assert.ok(plan.fit.width <= 1920 && plan.fit.height <= 1080);
  assert.ok(Math.abs(plan.fit.width / plan.fit.height - 1080 / 1920) < 1e-9);
  assert.ok(plan.fit.x > 0);
});

test("16:9 output fits a 4:3 landscape source without zooming or cutting off edges", () => {
  const upperSubject = { left: 0.2, right: 0.4, top: 0.05, bottom: 0.35, x: 0.3, y: 0.2, width: 0.2, height: 0.3, area: 0.06 };
  const plan = getSmartFramePlan(1920, 1440, 1920, 1080, upperSubject);
  assert.equal(plan.mode, "contain");
  assert.equal(plan.reason, "wide-16x9-fit-source");
  assert.equal(plan.crop, null);
  assert.ok(plan.fit.width <= 1920 && plan.fit.height <= 1080);
  assert.ok(Math.abs(plan.fit.width / plan.fit.height - 4 / 3) < 1e-9);
  assert.ok(plan.fit.height === 1080);
  assert.ok(plan.fit.x > 0);
});

test("matching 16:9 source and output retain the complete frame proportionally", () => {
  const plan = getSmartFramePlan(3840, 2160, 1920, 1080, subject);
  assert.equal(plan.mode, "contain");
  assert.equal(plan.reason, "wide-16x9-fit-source");
  assert.equal(plan.crop, null);
  assert.deepEqual({x:plan.fit.x,y:plan.fit.y,width:plan.fit.width,height:plan.fit.height},
    {x:0,y:0,width:1920,height:1080});
});

test("destination ratio gets a source-bounded crop that keeps the detected subject safe", () => {
  const plan = getSmartFramePlan(1920, 1080, 1080, 1920, subject);
  assert.equal(plan.mode, "crop");
  assert.ok(plan.crop.x >= 0 && plan.crop.y >= 0);
  assert.ok(plan.crop.x + plan.crop.width <= 1920);
  assert.ok(plan.crop.y + plan.crop.height <= 1080);
  assert.ok(plan.crop.width / plan.crop.height < 1);
});

test("16:9 landscape output preserves oversized portrait subjects proportionally", () => {
  const plan = getSmartFramePlan(1080, 1920, 1920, 1080, tallSubject);
  assert.equal(plan.mode, "contain");
  assert.equal(plan.reason, "wide-16x9-fit-source");
  assert.equal(plan.crop, null);
  assert.ok(plan.fit.width <= 1920 && plan.fit.height <= 1080);
});

test("smart fallback fills the destination when subject tracking is missing", () => {
  const plan = getSmartFramePlan(1920, 1080, 1080, 1920, null);
  assert.equal(plan.mode, "crop");
  assert.equal(plan.reason, "subject-not-confident-fill");
  assert.ok(plan.crop.width / plan.crop.height < 1);
  assert.ok(plan.crop.x >= 0 && plan.crop.y >= 0);
  assert.ok(plan.crop.x + plan.crop.width <= 1920);
  assert.ok(plan.crop.y + plan.crop.height <= 1080);
});

test("16:9 fallback keeps the full source when subject tracking is unsafe", () => {
  const plan = getSmartFramePlan(1080, 1920, 1920, 1080, tallSubject);
  assert.equal(plan.mode, "contain");
  assert.equal(plan.reason, "wide-16x9-fit-source");
  assert.equal(plan.crop, null);
});

test("invalid subject bounds use the safe fill fallback", () => {
  assert.equal(getSmartFramePlan(1920,1080,1080,1920,{left:0.8,right:0.2,top:0,bottom:1}).mode, "crop");
});

test("matching 16:9 source keeps edge-touching subjects without cropping", () => {
  const edgeSubject = {left:0,right:.22,top:.12,bottom:.88,x:.11,y:.5,width:.22,height:.76,area:.1672};
  const plan = getSmartFramePlan(1920,1080,1920,1080,edgeSubject);
  assert.equal(plan.mode,"contain");
  assert.equal(plan.reason,"wide-16x9-fit-source");
  assert.equal(plan.crop,null);
});

test("cover backdrop reaches all target edges without changing source aspect ratio", () => {
  for (const [sw,sh,tw,th] of [[1920,1080,1080,1920],[1080,1920,1920,1080],[1280,720,1280,720]]) {
    const rect = getCoverRect(sw,sh,tw,th);
    assert.ok(rect.width >= tw - 0.01 && rect.height >= th - 0.01);
    assert.ok(Math.abs(rect.width / rect.height - sw / sh) < 1e-9);
  }
});

test("contain geometry preserves source ratio for common social dimensions", () => {
  for (const [tw,th] of [[1920,1080],[1080,1920],[1080,1080],[1080,1350]]) {
    const rect = getContainRect(3840,2160,tw,th);
    assert.ok(rect.width <= tw + 1e-8 && rect.height <= th + 1e-8);
    assert.ok(Math.abs(rect.width / rect.height - 16/9) < 1e-9);
  }
});

test("track interpolation follows motion between detector samples", () => {
  const track = [
    {time:0,left:.1,right:.3,top:.1,bottom:.7,x:.2,y:.4,width:.2,height:.6,area:.12},
    {time:2,left:.5,right:.7,top:.2,bottom:.8,x:.6,y:.5,width:.2,height:.6,area:.12}
  ];
  const middle = interpolateSubject(track,1);
  assert.ok(Math.abs(middle.x-.4)<1e-9);
  assert.ok(Math.abs(middle.top-.15)<1e-9);
});

test("track smoothing returns valid, ordered subject bounds", () => {
  const points = [
    {time:0,left:.1,right:.3,top:.1,bottom:.7},
    {time:1,left:.3,right:.5,top:.2,bottom:.8},
    {time:2,left:.2,right:.4,top:.1,bottom:.7}
  ];
  const smoothed = smoothSubjectTrack(points);
  assert.equal(smoothed.length,3);
  for (const p of smoothed) assert.ok(p.right>p.left && p.bottom>p.top);
});

test("candidate selection favors continuity rather than a distant detection", () => {
  const prior = {x:.2,y:.5};
  const selected = selectSubjectCandidate([
    {x:.22,y:.5,left:.1,right:.34,top:.1,bottom:.9,area:.19},
    {x:.82,y:.5,left:.7,right:.94,top:.1,bottom:.9,area:.19}
  ],prior);
  assert.ok(selected.x < .3);
});

test("pose and face detectors normalize into valid subject bounds", () => {
  const landmarks = Array.from({length:33},(_,i)=>({x:.45+(i%3)*.04,y:.1+(i%7)*.1,visibility:.9}));
  assert.ok(poseToSubjectCandidate(landmarks));
  assert.ok(faceToSubjectCandidate({originX:400,originY:100,width:100,height:100},1000,1000));
});

test("natural full-screen fit preserves complete source and uses mirrored extensions", () => {
  const calls = [];
  const context = { save(){}, restore(){}, clearRect(){}, fillRect(){}, translate(){}, scale(){},
    set fillStyle(value){}, set imageSmoothingEnabled(value){}, set imageSmoothingQuality(value){} };
  const result = drawAdvancedFitFrame(context,1080,1920,1920,1080,{x:.5,y:.5},(...args)=>calls.push(args));
  const foreground = calls.at(-1);
  assert.deepEqual(foreground.slice(1,5),[0,0,1080,1920]);
  assert.ok(foreground[7] <= 1920 && foreground[8] <= 1080);
  assert.equal(result.mode,"natural-fit");
  assert.equal(result.extension,"mirrored-source-edges");
  assert.ok(calls.length > 1);
});
