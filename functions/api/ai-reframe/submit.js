const MODEL = "https://queue.fal.run/luma/agent/ray/v3.2/reframe";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const ratios = new Set(["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"]);
export async function onRequestPost({ request, env }) {
  if (!env.FAL_KEY) return json({ error: "AI expansion is not configured. Add FAL_KEY to Cloudflare Pages production secrets." }, 503);
  let body; try { body = await request.json(); } catch { return json({ error: "Invalid AI request." }, 400); }
  let url; try { url = new URL(body.video_url); } catch { return json({ error: "The uploaded video reference is invalid." }, 400); }
  if (url.protocol !== "https:" || !url.hostname.endsWith(".fal.media")) return json({ error: "Only a video uploaded to the fal media CDN can be processed." }, 400);
  if (!ratios.has(body.aspect_ratio)) return json({ error: "Choose a supported output aspect ratio." }, 400);
  const prompt = "Reframe this exact source video to " + body.aspect_ratio + ". Preserve every original person, face, body, clothing, object, action, camera movement, timing, and original source pixels unchanged. Do not crop, zoom, stretch, duplicate, or redesign the source subject. Generate only the newly exposed background areas beyond the original frame. Continue the existing real environment with consistent perspective, lighting, weather, color, depth, and motion. Keep generated details coherent across every frame; do not add people, text, subtitles, props, or invented foreground objects.";
  const response = await fetch(MODEL, { method: "POST", headers: { authorization: "Key " + env.FAL_KEY, "content-type": "application/json", "x-fal-store-io": "0" }, body: JSON.stringify({ video_url: url.href, aspect_ratio: body.aspect_ratio, resolution: body.resolution || "720p", prompt, enable_safety_checker: true }) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) return json({ error: result.detail || result.error || "The AI provider could not start this reframe." }, response.status);
  if (!result.request_id || !result.status_url || !result.response_url) return json({ error: "The AI provider returned an incomplete job reference." }, 502);
  return json({ request_id: result.request_id, status_url: result.status_url, response_url: result.response_url, queue_position: result.queue_position ?? null });
}