const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
function safeQueueUrl(value) { try { const url = new URL(value); return url.protocol === "https:" && url.hostname === "queue.fal.run" ? url : null; } catch { return null; } }
export async function onRequestGet({ request, env }) {
  if (!env.FAL_KEY) return json({ error: "AI expansion is not configured." }, 503);
  const params = new URL(request.url).searchParams;
  const statusUrl = safeQueueUrl(params.get("status_url")); const responseUrl = safeQueueUrl(params.get("response_url"));
  if (!statusUrl || !responseUrl) return json({ error: "The AI job reference is invalid." }, 400);
  const headers = { authorization: "Key " + env.FAL_KEY };
  const statusResponse = await fetch(statusUrl, { headers }); const status = await statusResponse.json().catch(() => ({}));
  if (!statusResponse.ok) return json({ error: status.detail || "Could not check AI processing status." }, statusResponse.status);
  if (status.status !== "COMPLETED") return json({ status: status.status || "IN_QUEUE", queue_position: status.queue_position ?? null });
  const resultResponse = await fetch(responseUrl, { headers }); const result = await resultResponse.json().catch(() => ({}));
  if (!resultResponse.ok) return json({ error: result.detail || "Could not retrieve the AI result." }, resultResponse.status);
  if (!result.video?.url) return json({ error: "The AI provider completed without returning a video." }, 502);
  return json({ status: "COMPLETED", video: result.video });
}