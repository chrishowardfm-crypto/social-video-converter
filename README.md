# Reframe

A no-login social video resizer. All video conversion and automatic subject-aware framing run locally in the visitor’s browser. Source videos are never sent to a Reframe server or the optional FFmpeg backend.

## Run locally

Serve this directory over HTTP (ES modules and local-file access do not work consistently from `file://`):

```sh
python3 -m http.server 4173
```

Open <http://localhost:4173>. No build step, backend, package install, API key, or account is required.

## What works today

- Local video selection, drag-and-drop, metadata inspection, preview, and download.
- Direct public video URL import when the source allows browser CORS access, including signed or extensionless CDN URLs when the response identifies a video. Standard HTTP redirects are followed. Social post pages, private/DRM media, and protected downloads are not supported.
- YouTube, Instagram, TikTok, Snapchat, and Facebook shape presets, maintained in [`platforms.js`](./platforms.js).
- Per-preset resolution options and MP4/H.264, MOV/H.264, WebM/VP9, WebM/AV1, MKV/VP9, MKV/AV1 and WAV audio output through Mediabunny + WebCodecs, subject to browser codec support, running in a dedicated module Web Worker with `OffscreenCanvas` so frame rendering and encoding do not occupy the page's main JavaScript thread. The browser chooses the available encoder acceleration mode to avoid unsupported hardware-only configurations.
- Two local AI framing modes. **Standard AI** preserves the existing Professional Smart Frame behavior. **Advanced AI (experimental)** uses the browser-based LaMa inpainting model through ONNX Runtime Web to generate an expanded scene plate from the preview frame at conversion start, then composites the complete original frame over that plate using a proportional contain fit. The original frame is never cropped or stretched. The model is downloaded to the visitor's device on first use (about 37 MB); inference runs on the visitor's GPU through WebGPU where available, with a slower local CPU fallback. No video is uploaded and no rented GPU or conversion server is used. The generated background is currently based on one preview-frame image and stays static for the clip, so camera movement, scene cuts, or large changes near the frame edges can reveal seams or mismatched scenery. This is a technical prototype, not yet a production-quality temporal video-outpainting system. When source and output ratios already match, the original frame is fitted directly without model inference.
- AI model loading and pose/face inference run in a dedicated analysis worker. The page transfers sampled frame bitmaps to that worker; frame analysis does not upload the video to a Reframe server.
- Subject selection and smoothing are isolated in tested helpers; the sampled-frame inference itself runs in `analysis-worker.js` so person tracking does not block page JavaScript. The source video is still sought and sampled by the browser media element, then individual frame bitmaps are transferred locally to the analysis worker. Tracking estimates full-body bounds from visible pose landmarks, with a conservative head/upper-body fallback when pose landmarks are unavailable. It weighs subject size and proximity to the previous sample to reduce jumps between people. Subject coordinates are interpolated between analysis samples to reduce crop jitter. If the model cannot load, no person is found, or a full-bleed crop would cut off the detected person, Professional Smart Frame falls back to fitting the entire original frame over a blurred duplicate of the source frame.
- The worker reports conversion progress and is terminated on cancellation or when a new source file is selected. The output is currently capped at 30 fps for predictable export load and file size.
- For source videos at least 40 MB, browsers with the File System Access API prompt for a save location and stream MP4 chunks directly to disk through Mediabunny `StreamTarget`; this avoids assembling the entire export in a single `ArrayBuffer`. Smaller exports and browsers without the save API retain the in-memory download path.
## Advanced AI model attribution

Advanced AI uses the LaMa (Big-LaMa) inpainting ONNX model, distributed as a 37 MB quantized WebGPU-compatible model by `othytenk/lama-int4-int8`. The model and ONNX export are Apache-2.0; the upstream model was trained on Places2, whose authors should be credited. Model source: <https://huggingface.co/othytenk/lama-int4-int8>. Runtime: ONNX Runtime Web 1.30.0. The model bytes are SHA-256 checked before use.

## Browser acceptance testing

The real-browser release checklist is in [`docs/browser-acceptance-tests.md`](./docs/browser-acceptance-tests.md). GitHub Actions checks JavaScript syntax and Node unit tests, and runs a Chromium smoke test that creates a synthetic WebM with audio, converts it to MP4/H.264, loads the result preview, and verifies a non-empty download. This automated test covers one synthetic path only; it does not validate every real phone codec, Professional Smart Frame tracking quality, audio synchronization quality, MOV rotation, large-file disk streaming, cancellation, or Safari/Firefox. Complete the manual checklist on real MP4/MOV/WebM files across Chrome, Edge, Firefox, and Safari before treating the media pipeline as broadly browser-validated.

## Important limitations

Video decode/encode runs in a dedicated worker using Mediabunny over WebCodecs and requests hardware acceleration where available. Audio tracks are retained. Actual speed varies with device, browser, codec, duration and resolution. When direct-to-disk saving is unavailable, the MP4 output is assembled in browser memory, so very large exports can exhaust memory. Large videos and 4K output may still be slow on phones. A higher output size does not restore source detail.

Professional Smart Frame uses MediaPipe Pose Landmarker to estimate visible human-body bounds, with face detection as a fallback. It samples frames locally, selects a continuous subject track, smooths/interpolates movement, and makes one automatic framing decision for every output frame. A safe subject-aware crop fills the canvas; when the subject is larger than the crop window, the crop prioritizes the detected focal point. The output is a single continuous source image, not a blurred or tiled background. This preserves all source pixels without stretching and avoids black bars. The background is not generative and cannot reconstruct unseen scenery. It does not reliably detect every non-human object, subtitle, or graphic. The export pipeline uses Mediabunny with the single `smart-frame-engine.js` renderer for both preview and final frames. Crop geometry is recalculated for each destination ratio and subject position is interpolated at every encoded frame timestamp. H.264 output requires WebCodecs support in the browser.

Public video-page imports are handled by the same-origin Cloudflare Pages Function at `/api/import`, so the visitor's browser does not need CORS permission from the source host. The resolver accepts direct public video files and searches Open Graph/Twitter metadata, HTML5 video/source tags, video preloads, common lazy-load attributes, JSON-LD structured data and common public player-configuration fields for openly exposed media URLs. It validates candidate URLs and skips adaptive/protected HLS and DASH manifests. It does not run a downloader binary, execute page JavaScript, sign in, or bypass DRM, paywalls or platform restrictions. Some Instagram, TikTok, Snapchat and Facebook posts may work when their page exposes a public media URL; many will not. YouTube watch-page downloading is deliberately not supported. The resolver streams media and enforces a 500 MB ceiling, but the source platform can block requests, require a session, or change its page format. Only import videos you own or are authorized to use.

## Public link-import resolver tests

Run `npm test` to execute the repository syntax checks and Node test suite, including focused tests for public media URL discovery, JSON-LD metadata, lazy-loaded sources, URL safety filtering and duplicate limits.

## Deploy

Follow the step-by-step [Cloudflare Pages deployment guide](./docs/cloudflare-pages-deployment.md). The app can be deployed to GitHub Pages or Cloudflare Pages at no hosting cost within free-tier allowances. The new `/api/import` public-page resolver requires Cloudflare Pages Functions and therefore works on the Cloudflare Pages deployment, not on GitHub Pages. It currently keeps the existing no-build JavaScript interface; a React/Vite/TypeScript migration is not part of this change. HTTPS is required for modern browser media APIs. No database, account system or video-storage service is required for local conversion.

Before public launch, verify all values and acceptance constraints against each platform's current official organic-publishing documentation; advertising placements may have different rules. The presets are practical dimensions, not a guarantee of placement eligibility. The reference links and caveats are in [`docs/platform-specifications.md`](./docs/platform-specifications.md).

## Product and research scope

Official platform and competitor pages could not be fetched in the implementation environment because external DNS/network access was unavailable. The platform references are provided for follow-up verification; this release does not claim a current, independently verified policy matrix or competitor study. The optional AI outpainting integration uses the official LTX 2.3 ComfyUI workflow and its model-specific community licence; see [AI outpainting deployment](./docs/ai-outpainting.md).


## Output format support

The browser pipeline can export MP4/H.264, MOV/H.264, WebM/VP9, WebM/AV1, MKV/VP9, MKV/AV1, and WAV audio-only files. Video codecs are provided by the browser's WebCodecs implementation; AV1/VP9/H.264 availability varies by browser, OS, hardware and codec profile. If a selected codec cannot be initialized, conversion fails with a fallback recommendation rather than producing a mislabeled file. WAV extraction uses the browser media decoder and PCM output. MP3 and GIF are not exposed as options yet: MP3 needs an encoder polyfill where WebCodecs does not provide one, and GIF needs a separate palette-optimized animation pipeline. These formats should not be offered as if they were supported until those paths are implemented and tested.

The 500 MB limit is an input acceptance ceiling, not a promise that every 500 MB file will convert on every phone. The app uses local workers and direct-to-disk streaming where the File System Access API is available. On browsers without that API, the completed output is held in memory; on low-memory devices, use shorter clips or lower resolutions. Local browser processing scales per user's device rather than sharing one server-side encoding queue. Public-page imports are fetched by the same-origin Cloudflare Pages Function, which streams a public media file into the visitor’s browser. The browser application does not call the optional FFmpeg backend for imports or conversion. There is no server-side conversion fallback: if a device or browser cannot process a video, the app explains the limitation and asks the visitor to use a more capable computer or reduce the video demands.
