export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = (env.APP_ORIGIN || "").split(",").map(v => v.trim()).filter(Boolean);
    const url = new URL(request.url);
    const validPath = url.pathname === "/api/ai-jobs" || /^\/api\/ai-jobs\/[a-f0-9-]+(?:\/result)?$/i.test(url.pathname);
    if (!validPath) return new Response("Not found", { status: 404 });
    if (request.method === "OPTIONS") {
      if (allowed.length && !allowed.includes(origin)) return new Response("Origin not allowed", { status: 403 });
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, X-Target-Width, X-Target-Height, X-File-Name, X-Scene-Prompt",
          "Access-Control-Max-Age": "600",
          "Vary": "Origin"
        }
      });
    }
    if (!["GET", "POST", "DELETE"].includes(request.method)) return new Response("Method not allowed", { status: 405 });
    if (allowed.length && !allowed.includes(origin)) return new Response("Origin not allowed", { status: 403 });
    if (!env.AI_WORKER_URL || !env.AI_WORKER_TOKEN) return new Response("AI service is not configured", { status: 503 });
    const length = Number(request.headers.get("Content-Length") || 0);
    if (request.method === "POST" && length > Number(env.MAX_UPLOAD_BYTES || 104857600)) return new Response("Upload too large", { status: 413 });
    const headers = new Headers();
    for (const key of ["Content-Type", "X-Target-Width", "X-Target-Height", "X-File-Name", "X-Scene-Prompt"]) {
      const value = request.headers.get(key);
      if (value) headers.set(key, value);
    }
    headers.set("Authorization", "Bearer " + env.AI_WORKER_TOKEN);
    headers.set("Origin", env.APP_ORIGIN || origin);
    const clientIp = request.headers.get("CF-Connecting-IP");
    if (clientIp) headers.set("X-Forwarded-For", clientIp);
    const upstream = await fetch(env.AI_WORKER_URL.replace(/\/+$/, "") + url.pathname, {
      method: request.method,
      headers,
      body: request.method === "POST" ? request.body : undefined
    });
    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.set("Cache-Control", "no-store");
    if (origin) {
      responseHeaders.set("Access-Control-Allow-Origin", origin);
      responseHeaders.set("Access-Control-Expose-Headers", "Content-Disposition, Content-Length");
      responseHeaders.set("Vary", "Origin");
    }
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  }
};
