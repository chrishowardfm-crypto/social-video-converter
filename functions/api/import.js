const MAX_BYTES = 500 * 1024 * 1024;
const MAX_PAGE_BYTES = 4 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime", "video/x-m4v", "application/octet-stream", "binary/octet-stream"]);
const VIDEO_EXT = /\.(?:mp4|webm|mov|m4v)(?:$|[?#])/i;

function jsonError(message, status = 400) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function isPrivateHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      host.endsWith(".internal") || host === "metadata.google.internal") return true;
  if (host.includes(":")) {
    return host === "::" || host === "::1" || host.startsWith("fc") || host.startsWith("fd") ||
      /^fe[89ab]/.test(host) || host.startsWith("ff") || host.startsWith("::ffff:");
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    const p = host.split(".").map(Number);
    const [a,b] = p;
    return p.some((n) => n > 255) || a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
  }
  return false;
}

function validateUrl(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || isPrivateHost(url.hostname)) {
    throw new Error("Only public HTTPS video and post links are accepted.");
  }
  return url;
}

async function fetchPublic(url, accept, redirects = 0) {
  validateUrl(url.href);
  const response = await fetch(url.href, {
    method: "GET",
    redirect: "manual",
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; ReframePublicMedia/1.0)",
      Accept: accept,
    },
  });
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    if (redirects >= MAX_REDIRECTS) throw new Error("The source redirected too many times.");
    const location = response.headers.get("location");
    if (!location) throw new Error("The source returned an invalid redirect.");
    return fetchPublic(validateUrl(new URL(location, url).href), accept, redirects + 1);
  }
  return response;
}

function decodeEntities(value) {
  return value.replace(/&amp;/gi, "&").replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">");
}

function htmlAttributes(tag) {
  const attrs = {};
  for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    attrs[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attrs;
}

export function extractMediaCandidates(html, pageUrl) {
  const candidates = [];
  const normalized = html
    .replace(/\\u0026/gi, "&")
    .replace(/\\u003d/gi, "=")
    .replace(/\\u002f/gi, "/")
    .replace(/\\\//g, "/")
    .replace(/&amp;/gi, "&");
  const add = (value) => {
    if (!value || typeof value !== "string") return;
    const cleaned = decodeEntities(value.trim()).replace(/^\\u003[fF]/, "?");
    if (!cleaned || /^(?:data|blob|javascript):/i.test(cleaned)) return;
    try {
      const url = validateUrl(new URL(cleaned, pageUrl).href);
      if (/\\.m3u8(?:$|[?#])/i.test(url.href) || /\\.mpd(?:$|[?#])/i.test(url.href)) return;
      if (!candidates.includes(url.href)) candidates.push(url.href);
    } catch {}
  };

  // Standard Open Graph, Twitter, HTML5 video and preload declarations.
  for (const match of normalized.matchAll(/<(?:meta|video|source|link)\\b[^>]*>/gi)) {
    const tag = match[0];
    const attrs = htmlAttributes(tag);
    const tagName = tag.slice(1).split(/[\\s>]/)[0].toLowerCase();
    const key = (attrs.property || attrs.name || attrs.itemprop || "").toLowerCase();
    if (["og:video", "og:video:url", "og:video:secure_url", "twitter:player:stream", "contenturl"].includes(key)) {
      add(attrs.content || attrs.src);
    }
    if (tagName === "video" || tagName === "source") {
      add(attrs.src || attrs["data-src"] || attrs["data-video-url"] || attrs["data-original"]);
    }
    if (tagName === "link" && attrs.rel?.toLowerCase().split(/\\s+/).includes("preload") && attrs.as?.toLowerCase() === "video") {
      add(attrs.href);
    }
    if (attrs.itemprop?.toLowerCase() === "contenturl") add(attrs.content || attrs.src);
    for (const keyName of ["data-src", "data-video-url", "data-playback-url"]) add(attrs[keyName]);
  }

  // Parse structured metadata instead of relying only on regex over minified JSON.
  for (const match of normalized.matchAll(/<script\\b[^>]*type\\s*=\\s*["']application\\/ld\\+json["'][^>]*>([\\s\\S]*?)<\\/script>/gi)) {
    try {
      const parsed = JSON.parse(decodeEntities(match[1]).trim());
      const visit = (value, depth = 0) => {
        if (!value || depth > 12) return;
        if (Array.isArray(value)) { for (const item of value) visit(item, depth + 1); return; }
        if (typeof value !== "object") return;
        for (const [key, child] of Object.entries(value)) {
          if (["contentUrl", "content_url", "videoUrl", "video_url", "playbackUrl", "playback_url"].includes(key)) {
            if (typeof child === "string") add(child);
            else if (child && typeof child === "object") add(child.url || child.contentUrl);
          }
          if (key === "video" || key === "subjectOf" || key === "@graph" || key === "associatedMedia") visit(child, depth + 1);
          else if (child && typeof child === "object") visit(child, depth + 1);
        }
      };
      visit(parsed);
    } catch { /* Ignore malformed structured data and continue with other hints. */ }
  }

  // Common serialized player configuration keys; candidate URLs must still pass HTTPS validation.
  const jsonUrl = /["'](?:contentUrl|content_url|videoUrl|video_url|playbackUrl|playback_url|progressive_url)["']\\s*:\\s*["'](https?:\\\\?\\/\\\\?\\/[^"']+)["']/gi;
  for (const match of normalized.matchAll(jsonUrl)) add(match[1].replace(/\\\\\\//g, "/").replace(/\\\\u0026/gi, "&"));
  return candidates.slice(0, 12);
}
async function readLimitedText(response, limit) {
  const length = Number(response.headers.get("content-length"));
  if (length > limit) throw new Error("The public page is too large to inspect safely.");
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new Error("The public page is too large to inspect safely.");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

function safeFilename(value, fallback = "imported-video.mp4") {
  const name = String(value || "").split(/[\\/]/).pop().replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100);
  return /\.(mp4|webm|mov|m4v)$/i.test(name) ? name : fallback;
}

function mediaResponse(upstream, filename) {
  const type = (upstream.headers.get("content-type") || "application/octet-stream").split(";")[0].trim().toLowerCase();
  if (!VIDEO_TYPES.has(type) && !type.startsWith("video/")) return null;
  const length = Number(upstream.headers.get("content-length"));
  if (length > MAX_BYTES) throw new Error("The video is larger than the 500 MB import limit.");
  if (!upstream.body) throw new Error("The source returned an empty video.");
  const limiter = new TransformStream({
    transform(chunk, controller) {
      this.total = (this.total || 0) + chunk.byteLength;
      if (this.total > MAX_BYTES) {
        controller.error(new Error("The video is larger than the 500 MB import limit."));
        return;
      }
      controller.enqueue(chunk);
    },
  });
  const headers = new Headers({
    "Content-Type": type,
    "Content-Disposition": 'attachment; filename="' + safeFilename(filename) + '"',
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  if (Number.isFinite(length) && length > 0) headers.set("Content-Length", String(length));
  return new Response(upstream.body.pipeThrough(limiter), { status: 200, headers });
}

export async function onRequestGet({ request }) {
  const requestUrl = new URL(request.url);
  const origin = request.headers.get("origin");
  if (origin && origin !== requestUrl.origin) return jsonError("Cross-site requests are not allowed.", 403);
  const raw = requestUrl.searchParams.get("url");
  if (!raw) return jsonError("Paste a public video or post URL first.");
  if (raw.length > 4096) return jsonError("That link is too long to import.");
  let pageUrl;
  try { pageUrl = validateUrl(raw); }
  catch (error) { return jsonError(error.message); }

  const hostname = pageUrl.hostname.toLowerCase();
  if (hostname === "youtube.com" || hostname.endsWith(".youtube.com") || hostname === "youtu.be") {
    return jsonError("YouTube watch-page downloads are not supported. Use your original video file or an authorized export from your account.");
  }

  try {
    const pageResponse = await fetchPublic(pageUrl, "video/*,text/html,application/xhtml+xml;q=0.9,*/*;q=0.5");
    if (!pageResponse.ok) return jsonError("The public page returned HTTP " + pageResponse.status + ".", 422);
    const finalPageUrl = validateUrl(pageResponse.url || pageUrl.href);
    const pageType = (pageResponse.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const direct = mediaResponse(pageResponse, finalPageUrl.pathname.split("/").pop());
    if (direct) return direct;
    if (pageType && pageType !== "text/html" && pageType !== "application/xhtml+xml") {
      return jsonError("That link did not return a supported video file or a readable public web page.", 422);
    }

    const html = await readLimitedText(pageResponse, MAX_PAGE_BYTES);
    const candidates = extractMediaCandidates(html, finalPageUrl);
    if (!candidates.length) {
      return jsonError("No openly downloadable video file was found on that page. The post may require login, use protected streaming, or hide its media URL.", 422);
    }

    for (const candidate of candidates) {
      try {
        const mediaUrl = validateUrl(candidate);
        const media = await fetchPublic(mediaUrl, "video/*,application/octet-stream;q=0.9,*/*;q=0.1");
        if (!media.ok) { media.body?.cancel(); continue; }
        const result = mediaResponse(media, mediaUrl.pathname.split("/").pop());
        if (result) return result;
        media.body?.cancel();
      } catch (error) {
        if (String(error.message).includes("500 MB")) throw error;
      }
    }
    return jsonError("The page listed media, but none of its video files could be downloaded publicly. The platform may require a session or block automated access.", 422);
  } catch (error) {
    return jsonError(error.message || "Could not import a video from that public page.", 400);
  }
}
