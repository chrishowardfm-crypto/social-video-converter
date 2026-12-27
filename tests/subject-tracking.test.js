import test from "node:test";
import assert from "node:assert/strict";
import { selectSubjectCandidate, smoothSubjectTrack, poseToSubjectCandidate, faceToSubjectCandidate, getSmartFillCrop, getContainRect, getCoverRect } from "../subject-tracking.js";

test("subject selection prefers continuity over a larger distant person", () => {
  const nearby={x:.53,y:.48,area:.025}, distant={x:.92,y:.5,area:.09};
  assert.equal(selectSubjectCandidate([distant,nearby],{x:.5,y:.5}),nearby);
});
test("pose landmarks produce a full-body subject box", () => {
  const points=Array.from({length:33},()=>({x:.5,y:.5,visibility:0}));
  for(const [i,x,y] of [[0,.5,.12],[11,.42,.28],[12,.58,.28],[13,.38,.45],[14,.62,.45],[15,.35,.55],[16,.65,.55],[23,.44,.58],[24,.56,.58],[25,.43,.78],[26,.57,.78],[27,.42,.96],[28,.58,.96]]) points[i]={x,y,visibility:.9};
  const subject=poseToSubjectCandidate(points);
  assert.ok(subject);
  assert.equal(subject.top,.12);
  assert.equal(subject.bottom,.96);
  assert.ok(subject.height>.8);
});
test("pose candidate rejects insufficient low-confidence landmarks",()=>{
  const points=Array.from({length:33},()=>({x:.5,y:.5,visibility:.1}));
  assert.equal(poseToSubjectCandidate(points),null);
});
test("face fallback estimates a conservative head and upper-body region",()=>{
  const subject=faceToSubjectCandidate({originX:400,originY:100,width:100,height:120},1000,1000);
  assert.ok(subject.top<.1&&subject.bottom>.65&&subject.width>.25);
});
test("smart crop fills destination only when complete detected subject fits safely",()=>{
  const subject={left:.42,right:.58,top:.08,bottom:.72,x:.5,y:.4};
  const crop=getSmartFillCrop(1920,1080,1080,1920,subject);
  assert.equal(crop.mode,"crop");
  assert.ok(subject.left*1920>=crop.x&&subject.right*1920<=crop.x+crop.width);
});
test("smart crop falls back to contain rather than cutting off a tall person",()=>{
  const subject={left:.35,right:.65,top:.02,bottom:.98,x:.5,y:.5};
  const crop=getSmartFillCrop(1080,1920,1920,1080,subject);
  assert.equal(crop.mode,"contain");
  assert.equal(crop.reason,"subject-does-not-fit-safely");
});
test("smart crop falls back to contain when no subject is detected",()=>{
  assert.equal(getSmartFillCrop(1920,1080,1080,1920,null).mode,"contain");
});
test("smoothing reduces movement while preserving bounding box fields",()=>{
  const result=smoothSubjectTrack([{time:0,x:.2,y:.2,left:.1,right:.3},{time:1,x:.8,y:.8,left:.7,right:.9}]);
  assert.ok(result[1].x<.8&&result[1].x>.2);
  assert.ok(result[1].left<.7&&result[1].left>.1);
});
test("contain geometry preserves source ratio without exceeding output dimensions",()=>{
  const rect=getContainRect(1920,1080,1080,1920,0);
  assert.ok(rect.width<=1080&&rect.height<=1920);
  assert.ok(Math.abs(rect.width/rect.height-16/9)<1e-9);
});

test("smart crop fills portrait output for a full-body subject when the detected body fits",()=>{
  const subject={left:.38,right:.62,top:.08,bottom:.94,x:.5,y:.51};
  const crop=getSmartFillCrop(1920,1080,1080,1920,subject);
  assert.equal(crop.mode,"crop");
  assert.ok(crop.x>=0&&crop.x+crop.width<=1920);
  assert.ok(crop.y>=0&&crop.y+crop.height<=1080);
});

test("cover geometry fills the entire output canvas without changing source proportions",()=>{
  const rect=getCoverRect(1920,1080,1080,1920);
  assert.ok(rect.width>=1080&&rect.height>=1920);
  assert.ok(Math.abs(rect.width/rect.height-16/9)<1e-9);
  assert.ok(rect.x<=0&&rect.y<=0);
});
