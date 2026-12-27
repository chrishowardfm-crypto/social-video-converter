import test from "node:test";
import assert from "node:assert/strict";
import proxy from "../cloudflare/ai-proxy.js";

test("AI proxy forwards only valid job routes and keeps the worker token server-side", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url: String(url), options };
    return new Response(JSON.stringify({ status: "queued" }), {
      status: 202,
      headers: { "Content-Type": "application/json" }
    });
  };
  try {
    const request = new Request("https://proxy.example.workers.dev/api/ai-jobs/123e4567-e89b-12d3-a456-426614174000", {
      method: "GET",
      headers: { Origin: "https://reframe.example.pages.dev", "CF-Connecting-IP": "203.0.113.8" }
    });
    const response = await proxy.fetch(request, {
      APP_ORIGIN: "https://reframe.example.pages.dev",
      AI_WORKER_URL: "https://gpu.example.test/",
      AI_WORKER_TOKEN: "server-only-secret"
    });
    assert.equal(response.status, 202);
    assert.equal(captured.url, "https://gpu.example.test/api/ai-jobs/123e4567-e89b-12d3-a456-426614174000");
    assert.equal(captured.options.headers.get("Authorization"), "Bearer server-only-secret");
    assert.equal(captured.options.headers.get("X-Forwarded-For"), "203.0.113.8");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("AI proxy rejects unrelated paths and unapproved origins", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response("unexpected"); };
  try {
    const env = {
      APP_ORIGIN: "https://reframe.example.pages.dev",
      AI_WORKER_URL: "https://gpu.example.test",
      AI_WORKER_TOKEN: "server-only-secret"
    };
    const badPath = await proxy.fetch(new Request("https://proxy.example.workers.dev/admin"), env);
    assert.equal(badPath.status, 404);
    const badOrigin = await proxy.fetch(new Request("https://proxy.example.workers.dev/api/ai-jobs", {
      method: "POST",
      headers: { Origin: "https://attacker.example" },
      body: "video"
    }), env);
    assert.equal(badOrigin.status, 403);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("AI proxy preflight permits the optional scene prompt header", async () => {
  const response = await proxy.fetch(new Request("https://proxy.example.workers.dev/api/ai-jobs", {
    method: "OPTIONS",
    headers: { Origin: "https://reframe.example.pages.dev" }
  }), { APP_ORIGIN: "https://reframe.example.pages.dev" });
  assert.equal(response.status, 204);
  assert.match(response.headers.get("Access-Control-Allow-Headers"), /X-Scene-Prompt/i);
});
