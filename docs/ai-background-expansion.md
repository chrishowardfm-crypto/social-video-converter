# Optional AI Background Expansion

The default conversion path remains browser-local and free. AI expansion is a separate, explicit opt-in flow using Luma Ray 3.2 Reframe through fal.ai.

## Provider limits (important)

The current fal.ai Luma Ray 3.2 Reframe endpoint accepts source videos of **10 seconds or less**. This first integration intentionally refuses longer clips instead of silently processing only part of a video. Multi-segment processing, seamless stitching and source-audio remuxing are not implemented yet. Use local conversion for longer videos.

Supported output ratios: 9:16, 16:9, 1:1, 4:3, 3:4 and 21:9. AI output resolutions: 540p, 720p and 1080p. The UI currently requests 720p. Pricing shown by fal.ai is per started source second: $0.06/s at 540p, $0.12/s at 720p and $0.36/s at 1080p. Actual charges are controlled by fal.ai and can change; show the user the estimate and require explicit confirmation before upload/submission.

## Configure Cloudflare Pages

1. Create a fal.ai API key with model request submit/read permissions and file upload permission.
2. In Cloudflare Pages, open **Settings → Variables and secrets → Production**.
3. Add `FAL_KEY` as an encrypted secret. Never add it to browser code, HTML, a public GitHub file or a public build variable.
4. Trigger a new Pages deployment after saving the secret.
5. Configure a Cloudflare rate-limiting rule for `/api/ai-reframe/*` to reduce automated abuse of the paid endpoint.
6. Verify the API returns a clear configuration error before the secret is set, and completes an authorized short test after it is set.

The Pages Functions keep the API key server-side, upload an explicitly selected video to fal CDN, submit the Luma request, and poll the queue. The request opts out of fal request-payload history storage (`X-Fal-Store-IO: 0`); uploaded and generated CDN media have separate retention rules. CDN media is public by default unless file ACLs are configured. Do not upload confidential footage.

## Privacy and audio

Selecting AI mode uploads the chosen source video to fal for processing. The AI result is returned from fal CDN. This initial path does not promise source-audio retention or synchronization; verify output audio before publishing. The existing local converter continues to preserve its normal local processing behavior.