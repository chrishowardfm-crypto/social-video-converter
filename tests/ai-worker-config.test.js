import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workflow = path.join(root, "tests/fixtures/ltx-api-workflow-minimal.json");

function validate(extra = {}) {
  return spawnSync(process.execPath, ["backend/ai-worker.mjs"], {
    cwd: root,
    encoding: "utf8",
    timeout: 10000,
    env: {
      ...process.env,
      PORT: "0",
      AI_ACCESS_TOKEN: "test-only-token",
      AI_WORKFLOW_PATH: workflow,
      AI_WORKER_VALIDATE_ONLY: "1",
      ...extra
    }
  });
}

test("AI worker validates the expected LTX API workflow without a GPU", () => {
  const result = validate();
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /AI workflow configuration is valid/);
});

test("AI worker fails fast when an LTX API node mapping is wrong", () => {
  const result = validate({ AI_RATIO_W_NODE_ID: "missing-width-node" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /missing-width-node/);
});
