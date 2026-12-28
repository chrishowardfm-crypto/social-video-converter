import test from "node:test";
import assert from "node:assert/strict";
import { getContainRect, getOutpaintGeometry, drawAdvancedExpandedFrame } from "../local-outpaint.js";

test("portrait source is fitted completely inside a landscape output", () => {
  const rect = getContainRect(1080, 1920, 1920, 1080);
  assert.deepEqual(rect, { x: 656.25, y: 0, width: 607.5, height: 1080, scale: 0.5625 });
});

test("landscape source is fitted completely inside a portrait output", () => {
  const rect = getContainRect(1920, 1080, 1080, 1920);
  assert.deepEqual(rect, { x: 0, y: 656.25, width: 1080, height: 607.5, scale: 0.5625 });
});

test("outpaint model geometry maps the complete source into the output region", () => {
  const geometry = getOutpaintGeometry(1080, 1920, 1920, 1080);
  assert.equal(geometry.needsExpansion, true);
  assert.ok(geometry.modelSourceRect.x > geometry.outputRegion.x);
  assert.ok(geometry.modelSourceRect.x + geometry.modelSourceRect.width < geometry.outputRegion.x + geometry.outputRegion.width);
  assert.ok(Math.abs(geometry.sourceRect.width / geometry.sourceRect.height - 1080 / 1920) < 1e-9);
});

test("matching aspect ratios do not request generated expansion", () => {
  const geometry = getOutpaintGeometry(1920, 1080, 1280, 720);
  assert.equal(geometry.needsExpansion, false);
  assert.deepEqual(geometry.sourceRect, { x: 0, y: 0, width: 1280, height: 720, scale: 2 / 3 });
});

test("advanced compositor draws the generated plate then the full source frame", () => {
  const calls = [];
  const context = { save() {}, restore() {}, clearRect() {}, drawImage(...args) { calls.push(["background", ...args]); }, fillRect() {} };
  const source = (...args) => calls.push(["source", ...args]);
  const plan = drawAdvancedExpandedFrame(context, 1080, 1920, 1920, 1080, {}, source);
  assert.equal(calls.length, 2);
  assert.equal(calls[0][0], "background");
  assert.equal(calls[1][0], "source");
  assert.deepEqual(calls[1].slice(-4), [656.25, 0, 607.5, 1080]);
  assert.equal(plan.mode, "ai-scene-expansion");
});
