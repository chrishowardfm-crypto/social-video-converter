import test from "node:test";
import assert from "node:assert/strict";
import { getAutoFramePlan } from "../auto-framing.js";

const personFits = { left: 0.42, right: 0.58, top: 0.08, bottom: 0.72, x: 0.5, y: 0.4 };
const tallPerson = { left: 0.35, right: 0.65, top: 0.02, bottom: 0.98, x: 0.5, y: 0.5 };

test("automatic framing selects a safe subject crop when the person fits", () => {
  const plan = getAutoFramePlan(1920, 1080, 1080, 1920, personFits);
  assert.equal(plan.mode, "crop");
  assert.ok(plan.crop.x >= 0 && plan.crop.y >= 0);
  assert.ok(plan.crop.x + plan.crop.width <= 1920);
  assert.ok(plan.crop.y + plan.crop.height <= 1080);
});

test("automatic framing preserves the complete frame when a crop would cut off a person", () => {
  const plan = getAutoFramePlan(1080, 1920, 1920, 1080, tallPerson);
  assert.equal(plan.mode, "contain");
  assert.ok(plan.fit.width <= 1920 && plan.fit.height <= 1080);
  assert.ok(Math.abs(plan.fit.width / plan.fit.height - 1080 / 1920) < 1e-9);
});

test("automatic framing preserves full source when no subject is detected", () => {
  const plan = getAutoFramePlan(1920, 1080, 1080, 1920, null);
  assert.equal(plan.mode, "contain");
  assert.equal(plan.reason, "no-subject-detection");
});

test("cover background always reaches every destination edge without stretching", () => {
  for (const [sw, sh, tw, th] of [[1920,1080,1080,1920],[1080,1920,1920,1080],[1280,720,1280,720]]) {
    const plan = getAutoFramePlan(sw,sh,tw,th,null);
    assert.ok(plan.backdrop.width >= tw - 0.01);
    assert.ok(plan.backdrop.height >= th - 0.01);
    assert.ok(Math.abs(plan.backdrop.width / plan.backdrop.height - sw / sh) < 1e-9);
  }
});
