import test from "node:test";
import assert from "node:assert/strict";
import { drawOriginalFitFrame } from "../output-framing.js";

test("original-fit preserves the full source frame and centers it on a softened near-black canvas", () => {
  const calls = [];
  const context = { fillStyle: "", fillRect: (...args) => calls.push(["fillRect", ...args]) };
  const draw = (...args) => calls.push(["draw", ...args]);
  const result = drawOriginalFitFrame(context, 1920, 1080, 1080, 1920, draw);
  assert.equal(context.fillStyle, "#17171f");
  assert.deepEqual(calls[0], ["fillRect", 0, 0, 1080, 1920]);
  assert.deepEqual(calls[1], ["draw", 0, 0, 1920, 1080, 0, 656.25, 1080, 607.5]);
  assert.deepEqual(result, { x: 0, y: 656.25, width: 1080, height: 607.5 });
});

test("original-fit uses the full destination when source and target aspect ratios match", () => {
  let drawn;
  const context = { fillStyle: "", fillRect() {} };
  const result = drawOriginalFitFrame(context, 1080, 1920, 1080, 1920, (...args) => { drawn = args; });
  assert.equal(context.fillStyle, "#17171f");
  assert.deepEqual(drawn, [0, 0, 1080, 1920, 0, 0, 1080, 1920]);
  assert.deepEqual(result, { x: 0, y: 0, width: 1080, height: 1920 });
});

test("original-fit rejects invalid dimensions", () => {
  assert.throws(() => drawOriginalFitFrame({}, 0, 1080, 1080, 1920, () => {}), /dimensions are invalid/);
});
