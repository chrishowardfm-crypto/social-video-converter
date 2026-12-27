# Reframe

A no-login social video resizer. Local conversion and intelligent subject-aware reframing run in your browser by default. If you explicitly choose optional AI Background Fill, the source video is uploaded to the operator's separately configured self-hosted GPU worker.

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
- Per-preset resolution options and MP4/H.264 output through Mediabunny + WebCodecs, running in a dedicated module Web Worker with `OffscreenCanvas` so frame rendering and encoding do not occupy the page's main JavaScript thread. The browser chooses the available encoder acceleration mode to avoid unsupported hardware-only configurations.
- Three local framing modes plus an optional self-hosted AI Background Fill mode. AI Background Fill is disabled until a separately hosted GPU worker is configured; it uploads the source video only when explicitly selected. See [AI outpainting deployment](./docs/ai-outpainting.md).
- Local framing modes: AI Subject Crop (on-device MediaPipe pose tracking plus face fallback; crops only when the detected person fits safely; otherwise the original frame remains centered and proportional over a softly blurred, enlarged copy of itself), CPU Scene Extend (the same safe subject crop, with mirrored source-edge strips extending any remaining bands when the full frame must be preserved), Fit Full Frame (no foreground crop), and Proportional Resize (exact source frame with no foreground crop). Every mode fills the output canvas edge-to-edge without stretching the main footage.
- AI model loading and pose/face inference run in a dedicated analysis worker. The page transfers sampled frame bitmaps to that worker; frame analysis does not upload the video to a Reframe server.
- Subject selection and smoothing are isolated in tested helpers; the sampled-frame inference itself runs in `analysis-worker.js` so person tracking does not block page JavaScript. The source video is still sought and sampled by the browser media element, then individual frame bitmaps are transferred locally to the analysis worker. Tracking estimates full-body bounds from visible pose landmarks, with a conservative head/upper-body fallback when pose landmarks are unavailable. It weighs subject size and proximity to the previous sample to reduce jumps between people. Subject coordinates are interpolated between analysis samples to reduce crop jitter. If the model cannot load, no person is found, or a full-bleed crop would cut off the detected person, AI Subject Crop falls back to fitting the entire original frame inside the output. This may leave plain dark space; it never invents new scene content; the full-canvas fallback uses a blurred duplicate of the source frame.
- The worker reports conversion progress and is terminated on cancellation or when a new source file is selected. The output is currently capped at 30 fps for predictable export load and file size.
- For source videos at least 40 MB, browsers with the File System Access API prompt for a save location and stream MP4 chunks directly to disk through Mediabunny `StreamTarget`; this avoids assembling the entire export in a single `ArrayBuffer`. Smaller exports and browsers without the save API retain the in-memory download path.
## Browser acceptance testing

The real-browser release checklist is in [`docs/browser-acceptance-tests.md`](./docs/browser-acceptance-tests.md). GitHub Actions checks JavaScript syntax and Node unit tests, and runs a Chromium smoke test that creates a synthetic WebM with audio, converts it to MP4/H.264, loads the result preview, and verifies a non-empty download. This automated test covers one synthetic path only; it does not validate every real phone codec, Smart Fill tracking quality, audio synchronization quality, MOV rotation, large-file disk streaming, cancellation, or Safari/Firefox. Complete the manual checklist on real MP4/MOV/WebM files in current Chrome and Edge before treating the media pipeline as broadly browser-validated.

## Important limitations

Video decode/encode runs in a dedicated worker using Mediabunny over WebCodecs and requests hardware acceleration where available. Audio tracks are retained. Actual speed varies with device, browser, codec, duration and resolution. When direct-to-disk saving is unavailable, the MP4 output is assembled in browser memory, so very large exports can exhaust memory. Large videos and 4K output may still be slow on phones. A higher output size does not restore source detail.

Reframe uses MediaPipe Pose Landmarker to estimate visible human-body bounds, with face detection as a fallback. It samples frames locally, selects a continuous subject track, smooths/interpolates movement, and crops only when the complete estimated subject plus safety margins fits inside the destination crop. Otherwise it preserves the complete source frame in proportion over a softly blurred, enlarged copy of the same frame, so the output canvas remains edge-to-edge. This backdrop is derived only from the user's own video; no new scene content is generated and no video is uploaded. It does not detect every non-human object or subtitle region. The export pipeline uses Mediabunny's conversion API with a custom per-frame crop callback. H.264 output requires WebCodecs support in the browser.

Direct video URL import is client-side and browser CORS rules apply. Social-media post pages are not direct media files; official, authorized platform integrations are required. The application does not bypass login, DRM, paywalls, or platform restrictions. Do not use sources without permission.

## Deploy

Follow the step-by-step [Cloudflare Pages deployment guide](./docs/cloudflare-pages-deployment.md). The app is static and can be deployed to GitHub Pages or Cloudflare Pages at no hosting cost within free-tier allowances. It currently keeps the existing no-build JavaScript interface; a React/Vite/TypeScript migration is not part of this change. HTTPS is required for modern browser media APIs. No database, account system or video-storage service is required for local conversion.

Before public launch, verify all values and acceptance constraints against each platform's current official organic-publishing documentation; advertising placements may have different rules. The presets are practical dimensions, not a guarantee of placement eligibility. The reference links and caveats are in [`docs/platform-specifications.md`](./docs/platform-specifications.md).

## Product and research scope

Official platform and competitor pages could not be fetched in the implementation environment because external DNS/network access was unavailable. The platform references are provided for follow-up verification; this release does not claim a current, independently verified policy matrix or competitor study. The optional AI outpainting integration uses the official LTX 2.3 ComfyUI workflow and its model-specific community licence; see [AI outpainting deployment](./docs/ai-outpainting.md).
