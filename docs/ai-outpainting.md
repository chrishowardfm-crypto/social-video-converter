# Optional self-hosted AI video outpainting

Reframe now has three separate local framing modes plus an optional AI mode:

- **AI Subject Crop (Option B):** browser-only subject tracking and safe cropping. It does not generate pixels or upload the source video.
- **Fit Full Frame / Proportional:** browser-only resize modes.
- **AI Background Fill (Option A):** only when explicitly selected, uploads the source video to the operator's separately hosted GPU worker. The worker runs an open-weight LTX 2.3 outpainting workflow through ComfyUI, then encodes the result to the requested dimensions.

AI mode is deliberately disabled until the site operator configures the proxy URL. It is not required for ordinary conversion.

## Why LTX 2.3

The official ComfyUI workflow is purpose-built for video outpainting. It takes a source video, target aspect ratio and optional scene description, pads the original frame and generates the missing canvas. It also includes video loading and output nodes. This avoids the manual per-frame mask painting required by the LanPaint example.

- Official workflow: https://github.com/Comfy-Org/workflow_templates/blob/main/templates/template_ltx2_3_lora_video_outpainting.json
- Workflow overview: https://comfy.org/hub/workflows/expand-video-frame/
- Model card and versioned licence: https://huggingface.co/Lightricks/LTX-2.3
- ComfyUI: https://github.com/comfyanonymous/ComfyUI

**Licence note:** LTX-2.3 model weights are governed by the [LTX-2 Community License](https://github.com/Lightricks/LTX-2/blob/main/LICENSE-2), not Apache 2.0. The inference code has a separate Apache 2.0 licence. The model licence grants a royalty-free limited licence subject to use restrictions, but entities with annual revenue of at least US$10 million must obtain a separate paid commercial licence. Importantly, its SaaS/redistribution section also requires the operator to include the model's use restrictions in enforceable terms for end users and provide users with a complete copy of the licence. Complete that legal/user-terms step before enabling this feature for the public. The fact that weights are downloadable without a fee does not mean every commercial use is unrestricted.

## Architecture

```text
Browser
  |  AI mode explicitly selected
  v
Cloudflare Worker (cloudflare/ai-proxy.js)
  |  injects secret token; never exposes it to browser
  v
GPU host: Reframe AI worker (backend/ai-worker.mjs)
  |  uploads video, submits workflow, polls ComfyUI
  v
ComfyUI + LTX 2.3 video outpainting workflow
  |
  v
FFmpeg final size/codec pass -> short-lived result file -> browser download
```

Cloudflare Pages serves the static site. Cloudflare Workers handle the small authenticated proxy request. Neither Pages nor Workers run the LTX model. The model must run on a separate NVIDIA GPU host. The AI worker uses an in-memory job queue and local temporary files; run one worker instance initially. This is not yet a multi-region or horizontally scaled GPU cluster.

## 1. Prepare a rented GPU machine

You do not need to buy a GPU. Rent a GPU instance from a GPU compute host when you are ready to enable this feature. There is no genuinely unlimited free hosted GPU service for this workload. GPU rental, persistent disk, bandwidth and electricity are still costs, even though this integration makes no per-video fal.ai request.

Use a CUDA NVIDIA GPU with **at least 32 GB VRAM as the starting recommendation**, plus at least 100 GB free disk for weights, cache and temporary video. The actual outpainting workflow may need more depending on resolution, frame count and precision. Do not assume that a 16 GB card is sufficient: test the exact template on a short clip before paying for a longer reservation. Keep ComfyUI private on the GPU host; do not expose its port 8188 to the public internet.

Install:
1. NVIDIA driver and a compatible CUDA runtime.
2. ComfyUI using its current official installation instructions.
3. ComfyUI Manager / Workflow Overview.
4. Load the official LTX 2.3 video-outpainting template linked above. Install every missing custom node and model the workflow overview requests. The template uses LTX 2.3 video/outpainting weights, the IC-LoRA outpainting component, a text encoder, VAE, and VideoHelperSuite.
5. Run the template manually on a very short test clip first. Confirm that it produces the `outpaint_output` MP4 and preserves the source audio.

## 2. Export the ComfyUI API workflow

The gateway needs ComfyUI's **API-format prompt JSON**, not the normal visual workflow JSON.

1. Open the official LTX 2.3 outpainting template in ComfyUI.
2. Use the ComfyUI menu to export/save the workflow in **API format**.
3. Save it on the GPU host as `/opt/reframe/ltx2.3-outpaint-api.json`.
4. Confirm the API JSON contains the video input node, the custom LTX outpainting node and the final `VHS_VideoCombine` output node.
5. The official API graph uses node `5060` for video input, `5151:5097` for target width, `5151:5098` for target height, `5151:5138` for the positive prompt, and `5152` for final video output. If your exported graph uses different IDs or input names, change the corresponding `AI_*_NODE_ID` / `AI_*_FIELD` environment settings. The worker deliberately fails at startup if those nodes/fields are missing.

The optional scene-description field is passed into the positive prompt node; if it is blank, the worker uses a conservative generic continuation prompt. The worker writes the selected aspect ratio into the workflow (for example, 9:16, 1:1 or 16:9). In the official API graph, the width and height controls are separate `PrimitiveInt` nodes `5151:5097` and `5151:5098`, and the positive prompt is `5151:5138` (`text`). The video input is node `5060` (`video`), and the final output is node `5152`. The worker validates these IDs at startup and allows them to be overridden through environment variables. It then runs an FFmpeg Lanczos scale-and-center-crop pass to exact pixel dimensions, encodes H.264/AAC MP4, and retains the original workflow audio output. Upscaling cannot restore detail that was not generated by the model.

## 3. Start the AI gateway on the GPU host

Run the gateway on the same machine as ComfyUI (or on a private network where it can reach ComfyUI). Node.js 22 and FFmpeg are required.

Example:

```sh
git clone https://github.com/chrishowardfm-crypto/social-video-converter.git
cd social-video-converter
cp backend/ai-worker.env.example .env.ai
```

Edit `.env.ai`:
- Set `COMFYUI_URL=http://127.0.0.1:8188`.
- Set `AI_ACCESS_TOKEN` to a long random secret (for example, generate one with `openssl rand -hex 32`).
- Set `AI_ALLOWED_ORIGIN` to the exact public Reframe site origin, such as `https://your-site.pages.dev`.
- Set `AI_WORKFLOW_PATH` to the API workflow JSON path.
- Check the three node IDs and input names against your exported API JSON.

Validate the exported workflow mapping without a GPU render first:

```sh
set -a
. ./.env.ai
set +a
AI_WORKER_VALIDATE_ONLY=1 node backend/ai-worker.mjs
```

If validation succeeds, start the service normally:

```sh
node backend/ai-worker.mjs
```

The health check is `http://127.0.0.1:8090/health`. Do not expose port 8090 directly without a TLS reverse proxy and firewall. Prefer a private network or authenticated tunnel between Cloudflare and the GPU host.

The worker accepts up to 100 MB by default, runs one GPU job at a time, queues up to four more, rejects excess work, and retains completed result files for two hours by default. These are configurable limits, not a promise of unlimited capacity. The queue and job state are in memory; restarting the process clears queued jobs and status records. Set `COMFYUI_INPUT_DIR` and `COMFYUI_OUTPUT_DIR` to the actual ComfyUI input/output directories (as in the example environment file) so the worker can remove the uploaded source and generated intermediate from ComfyUI after each job. If the worker runs in a separate container, mount those same directories into it. If these paths are not configured or shared, ComfyUI may retain uploaded/intermediate files and you must apply your own cleanup policy. The worker also removes its own temporary job files after failed jobs and expires completed results after the configured TTL.

## 4. Deploy the Cloudflare proxy

The repository includes `cloudflare/wrangler.toml` and the proxy source. From the repository root, set the exact Pages origin in the config, then deploy:

```sh
npx wrangler@latest deploy --config cloudflare/wrangler.toml
npx wrangler@latest secret put AI_WORKER_URL --config cloudflare/wrangler.toml
npx wrangler@latest secret put AI_WORKER_TOKEN --config cloudflare/wrangler.toml
```

When prompted, set `AI_WORKER_URL` to the HTTPS origin of the GPU-hosted Reframe AI worker (no trailing slash), and `AI_WORKER_TOKEN` to exactly the same long random value as `AI_ACCESS_TOKEN` on the GPU host. These are secrets; never put them in HTML or browser JavaScript. The `APP_ORIGIN` and `MAX_UPLOAD_BYTES` variables are in the Wrangler config. Re-deploy after changing non-secret config values.

Expose the GPU worker only through a TLS reverse proxy or Cloudflare Tunnel. Do not expose ComfyUI port 8188. The proxy only forwards the AI job endpoints and adds the secret authorization header; it does not expose ComfyUI's general API. The proxy is publicly callable by site visitors once enabled, so apply Cloudflare rate limiting and add Turnstile or account-based quotas before offering unrestricted public AI access. The worker also caps each source file, serializes GPU jobs and limits submissions per client IP, but those controls are not a replacement for user-level abuse prevention.

## 5. Enable the AI option in the website

In `index.html`, set:

```html
<meta name="reframe-ai-base" content="https://YOUR-AI-PROXY.workers.dev" />
```

Use the base URL only (no `/api/ai-jobs` suffix). Commit and deploy the Pages site. When this value is empty, the AI Background Fill option remains disabled and all local modes continue to work as before.

## 6. Test before opening it to everyone

1. Start with a 3–5 second MP4, not a long production video.
2. Test 16:9 to 9:16, then 9:16 to 16:9, then 1:1.
3. Check that the generated region is temporally coherent, that the original subject is not distorted, and that audio duration/synchronization is acceptable.
4. Confirm the final MP4 pixel dimensions match the chosen preset and that it plays in Chrome/Edge.
5. Test two simultaneous submissions: one should run and the other should queue. Test queue-full responses, cancellation, worker restart, and expired download links.
6. Test with real footage containing camera movement, fast motion, cuts, people near frame edges, subtitles and detailed backgrounds. Generated content can still flicker, invent details or distort scene elements; review every AI result.

The progress percentage shown in the page is an estimate based on the configured maximum job time, not a model-reported percentage. A long clip can take much longer than local conversion. The AI workflow is not covered by the normal browser-only Chromium smoke test because it requires a separate licensed model and GPU runtime.

## Troubleshooting

- **AI option is disabled:** the `reframe-ai-base` meta tag is empty or the site has not been redeployed.
- **401:** Cloudflare `AI_WORKER_TOKEN` and GPU-host `AI_ACCESS_TOKEN` do not match.
- **Workflow node/field missing:** re-export API format and update the environment node IDs/field names.
- **ComfyUI rejects the prompt:** install all workflow custom nodes and model files, then run the workflow manually in ComfyUI.
- **Out of memory / CUDA errors:** rent a GPU with more VRAM, reduce source resolution or clip length, and test again. Do not silently fall back to AI or claim the background was generated.
- **Worker queue full:** increase GPU capacity or wait for a job to finish. Do not increase concurrency beyond what the GPU can actually handle.
- **No output video:** confirm the configured output node ID points to the final `outpaint_output` VHS_VideoCombine node.

For production scale, replace the in-memory queue and local temporary storage with durable queueing, object storage, authenticated job ownership, cleanup policies and horizontally scaled GPU workers. Do not put ComfyUI or the GPU worker behind a public unauthenticated endpoint.
