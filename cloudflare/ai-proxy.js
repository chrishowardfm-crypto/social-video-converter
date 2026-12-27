export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = (env.APP_ORIGIN || "").split(",").map((v) => v.trim()).filter(Boolean);
    if (request.method === "OPTIONS") {
      if (allowed.length && !allowed.includes(origin)) return new Response("Origin not allowed", { status: 403 });
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, X-Target-Width, X-Target-Height, X-File-Name",
          "Access-Control-Max-Age": "600",
          "Vary": "Origin"
        }
      });
    }
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    if (allowed.length && !allowed.includes(origin)) return new Response("Origin not allowed", { status: 403 });
    const length = Number(request.headers.get("Content-Length") || 0);
    if (length > Number(env.MAX_UPLOAD_BYTES || 104857600)) return new Response("Upload too large", { status: 413 });
    if (!env.AI_WORKER_URL || !env.AI_WORKER_TOKEN) return new Response("AI service is not configured", { status: 503 });
    const headers = new Headers();
    for (const key of ["Content-Type", "Content-Length", "X-Target-Width", "X-Target-Height", "X-File-Name"]) {
      const value = request.headers.get(key);
      if (value) headers.set(key, value);
    }
    headers.set("Authorization", "Bearer " + env.AI_WORKER_TOKEN);
    headers.set("Origin", env.APP_ORIGIN || origin);
    const upstream = await fetch(env.AI_WORKER_URL.replace(/\/+$/, "") + "/api/ai-outpaint", {
      method: "POST",
      headers,
      body: request.body
    });
    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.set("Cache-Control", "no-store");
    responseHeaders.set("Access-Control-Allow-Origin", origin);
    responseHeaders.set("Vary", "Origin");
    responseHeaders.set("Access-Control-Expose-Headers", "Content-Disposition, Content-Length");
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  }
};
