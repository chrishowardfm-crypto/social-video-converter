import test from "node:test";
import assert from "node:assert/strict";
import { selectSubjectCandidate, smoothSubjectTrack, getAiFitScale, getSmartFillCrop, getContainRect } from "../subject-tracking.js";

test("initial subject selection prefers the largest detected face", () => {
  const small = { x: 0.2, y: 0.5, area: 0.01 };
  const large = { x: 0.8, y: 0.5, area: 0.09 };
  assert.equal(selectSubjectCandidate([small, large], null), large);
});

test("subject selection prefers continuity over a larger distant face", () => {
  const nearby = { x: 0.53, y: 0.48, area: 0.025 };
  const distant = { x: 0.92, y: 0.5, area: 0.09 };
  assert.equal(selectSubjectCandidate([distant, nearby], { x: 0.5, y: 0.5 }), nearby);
});

test("subject selection falls back to the largest face after a subject disappears", () => {
  const candidates = [
    { x: 0.1, y: 0.1, area: 0.01 },
    { x: 0.9, y: 0.9, area: 0.16 }
  ];
  assert.equal(selectSubjectCandidate(candidates, { x: 0.5, y: 0.5 }), candidates[1]);
});

test("smoothing returns a new track and reduces abrupt position changes", () => {
  const original = [{ time: 0, x: 0.2, y: 0.2 }, { time: 1, x: 0.8, y: 0.8 }];
  const result = smoothSubjectTrack(original);
  assert.notEqual(result, original);
  assert.deepEqual(original[1], { time: 1, x: 0.8, y: 0.8 });
  assert.ok(result[1].x < 0.8 && result[1].x > 0.2);
  assert.ok(result[1].y < 0.8 && result[1].y > 0.2);
});


test("AI fit reduces the whole-frame scale for a prominent detected face", () => {
  const scale = getAiFitScale({ width: 0.42, height: 0.62 }, 1920, 1080, 1080, 1920);
  assert.ok(scale >= 0.42 && scale < 0.92);
});

test("AI fit uses a gentle margin when no face is detected", () => {
  assert.equal(getAiFitScale(null, 1920, 1080, 1080, 1920), 0.92);
  assert.equal(getAiFitScale(null, 1080, 1920, 1920, 1080), 0.92);
});


test("AI full-frame crop fills a portrait output and follows an off-centre subject", () => {
  const crop = getSmartFillCrop(1280, 674, 1080, 1920, { x: 0.72, y: 0.5 });
  assert.ok(Math.abs(crop.width / crop.height - 1080 / 1920) < 1e-9);
  assert.ok(crop.x > 0 && crop.x + crop.width <= 1280);
  assert.equal(crop.y, 0);
  assert.ok(0.72 * 1280 >= crop.x && 0.72 * 1280 <= crop.x + crop.width);
});

test("AI full-frame crop stays inside source bounds when subject is at an edge", () => {
  const crop = getSmartFillCrop(1280, 674, 1080, 1920, { x: 0.99, y: 0.01 });
  assert.ok(crop.x >= 0 && crop.y >= 0);
  assert.ok(crop.x + crop.width <= 1280 + 1e-6);
  assert.ok(crop.y + crop.height <= 674 + 1e-6);
});


test("balanced framing preserves the entire landscape frame inside portrait output", () => {
  const rect = getContainRect(1920, 1080, 1080, 1920, 0.015);
  assert.ok(rect.width <= 1080 && rect.height <= 1920);
  assert.ok(Math.abs(rect.width / rect.height - 16 / 9) < 1e-9);
  assert.ok(rect.x >= 0 && rect.y > 0);
  assert.ok(Math.abs(rect.width - 1080 * 0.97) < 1e-6);
});

test("balanced framing preserves the entire portrait frame inside landscape output", () => {
  const rect = getContainRect(1080, 1920, 1920, 1080, 0.015);
  assert.ok(rect.width <= 1920 && rect.height <= 1080);
  assert.ok(Math.abs(rect.width / rect.height - 9 / 16) < 1e-9);
  assert.ok(rect.x > 0 && rect.y >= 0);
  assert.ok(Math.abs(rect.height - 1080 * 0.97) < 1e-6);
});

test("balanced framing never crops or distorts when source and target ratios match", () => {
  const rect = getContainRect(1920, 1080, 1280, 720, 0);
  assert.equal(rect.x, 0);
  assert.equal(rect.y, 0);
  assert.equal(rect.width, 1280);
  assert.equal(rect.height, 720);
});
