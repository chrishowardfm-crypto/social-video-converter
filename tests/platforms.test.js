import test from "node:test";
import assert from "node:assert/strict";
import { PLATFORMS, getFormatDimensions } from "../platforms.js";

test("platform presets cover all five destinations and include usable dimensions", () => {
  assert.deepEqual(PLATFORMS.map((platform) => platform.id), ["youtube", "instagram", "tiktok", "snapchat", "facebook"]);
  for (const platform of PLATFORMS) {
    assert.ok(platform.formats.length > 0, `${platform.name} has formats`);
    for (const format of platform.formats) {
      assert.ok(format.width > 0 && format.height > 0, `${platform.name} ${format.name} has positive dimensions`);
      assert.ok(format.resolutions.length > 0, `${platform.name} ${format.name} has resolution choices`);
      for (const resolution of format.resolutions) {
        const output = getFormatDimensions(format, resolution);
        assert.equal(output.width % 2, 0);
        assert.equal(output.height % 2, 0);
        assert.ok(output.width > 0 && output.height > 0);
        const ratioError = Math.abs(output.width / output.height - format.width / format.height) / (format.width / format.height);
        assert.ok(ratioError < 0.005);
      }
    }
  }
});

test("Instagram feed landscape preserves its 1080 by 566 publishing target", () => {
  const format = PLATFORMS.find((platform) => platform.id === "instagram").formats.find((item) => item.id === "feed-landscape");
  assert.deepEqual(getFormatDimensions(format, 1080), { width: 1080, height: 566 });
  assert.deepEqual(getFormatDimensions(format, 720), { width: 720, height: 378 });
});


test("standard 16:9 and 9:16 exports retain full HD dimensions", () => {
  const find = (platformId, formatId) =>
    PLATFORMS.find((platform) => platform.id === platformId).formats.find((format) => format.id === formatId);

  for (const [platformId, formatId] of [
    ["youtube", "standard"], ["facebook", "feed-landscape"], ["facebook", "in-stream"], ["tiktok", "landscape"]
  ]) {
    const format = find(platformId, formatId);
    assert.deepEqual(getFormatDimensions(format, 1080), { width: 1920, height: 1080 }, `${platformId}/${formatId}`);
  }

  for (const [platformId, formatId] of [
    ["youtube", "shorts"], ["instagram", "reels"], ["instagram", "stories"],
    ["tiktok", "standard"], ["snapchat", "spotlight"], ["facebook", "reels"]
  ]) {
    const format = find(platformId, formatId);
    assert.deepEqual(getFormatDimensions(format, 1080), { width: 1080, height: 1920 }, `${platformId}/${formatId}`);
  }
});
