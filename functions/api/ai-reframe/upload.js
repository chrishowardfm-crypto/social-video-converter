const MAX_BYTES = 100 * 1024 * 1024;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
export async function onRequestPost({ request, env }) {
  if (!env.FAL_KEY) return json({ error: "AI expansion is not configured yet. Add FAL_KEY to the Cloudflare Pages production environment." }, 503);
  const length = Number(request.headers.get("content-length") || 0);
  if (length > MAX_BYTES + 1024 * 1024) return json({ error: "AI source files must be 100 MB or smaller." }, 413);
  let incoming;
  try { incoming = await request.formData(); } catch { return json({ error: "Upload a valid video file." }, 400); }
  const file = incoming.get("file");
  if (!(file instanceof File) || !file.size) return json({ error: "No video file was received." }, 400);
  if (file.size > MAX_BYTES) return json({ error: "AI source files must be 100 MB or smaller." }, 413);
  if (!/^video\/(mp4|quicktime|webm|x-m4v)$/i.test(file.type) && !/\.(mp4|mov|webm|m4v)$/i.test(file.name)) return json({ error: "AI expansion currently accepts MP4, MOV and WebM video files." }, 415);
  const form = new FormData(); form.append("file", file, file.name || "source.mp4");
  let upstream;
  try { upstream = await fetch("https://fal.run/fal-ai/storage/upload", { method: "POST", headers: { authorization: "Key " + env.FAL_KEY }, body: form }); }
  catch { return json({ error: "Could not connect to the AI upload service. Please try again." }, 502); }
  const payload = await upstream.json().catch(() => ({}));
  if (!upstream.ok) return json({ error: payload.detail || payload.error || "The AI provider rejected the upload." }, upstream.status);
  const videoUrl = payload.url || payload.file_url;
  let parsed; try { parsed = new URL(videoUrl); } catch { return json({ error: "The AI provider returned an invalid upload reference." }, 502); }
  if (parsed.protocol !== "https:" || !parsed.hostname.endsWith(".fal.media")) return json({ error: "The AI provider returned an invalid upload reference." }, 502);
  return json({ video_url: parsed.href });
}