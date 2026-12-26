# Reframe

A no-login, browser-first social video resizer. Select a local video, choose a platform preset and framing mode, then export without uploading the source to a Reframe server.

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
- Per-preset resolution options and browser-detected MediaRecorder output types. Actual output is MP4/H.264 or WebM, depending on browser support.
- Three framing modes: AI Smart Fill (MediaPipe face detection samples the video and tracks the largest detected face), Smart Fit (full frame over blurred fill), and Proportional Resize (full frame with letterboxing).
- Subject coordinates are smoothed and interpolated between analysis samples to reduce crop jitter. If the model cannot load or no face is found, Smart Fill safely falls back to a centered crop.
- Local canvas rendering with browser MediaRecorder output. The app never uploads selected files to a Reframe server by default.
- Browser-only rendering currently follows playback time and uses the browser's MediaRecorder encoder. This is a privacy-first MVP, not yet the high-throughput Mediabunny/WebCodecs frame pipeline; a 60-second source takes at least about 60 seconds to render.
- Browser-only conversion remains available without a backend. When configured, the optional FFmpeg API temporarily receives source files for faster server-side MP4 encoding and supports direct public HTTPS video-file imports without source-host CORS.

## Optional fast backend

See [`backend/README.md`](./backend/README.md) for Docker deployment and API setup. The Render Blueprint is in [`render.yaml`](./render.yaml) and is configured for Render Free with conservative upload and concurrency limits. After deploying the service, set the `content` value of `meta[name="reframe-api-base"]` in `index.html` to the service HTTPS origin. Leave it blank to keep browser-only conversion. The backend uses native FFmpeg H.264/AAC output with a speed-first preset. Speed depends on server CPU, video codec, resolution, and current load; no fixed conversion time is guaranteed.

## Important limitations

Browser-only conversion uses browser codecs and `MediaRecorder`, which differ by device. Canvas export currently renders at 30 fps and does not preserve higher source frame rates. Large videos and 4K output can exhaust browser memory or run slowly, especially on phones. A higher output size does not restore source detail.

Reframe does **not** currently run face/object detection, subject tracking, scene analysis, caption recognition, or generative background extension. Its deterministic blurred-fill layout preserves the complete source frame instead of making risky crop decisions. It does not provide HEVC, AV1, MOV, MKV, or GIF transcoding unless a future implementation adds a suitable encoder.

Without the backend, URL import is client-side and browser CORS rules apply. With the backend configured, public HTTPS direct video-file URLs can be imported without source-host CORS, subject to redirect, DNS/IP, MIME-type, and size checks. Social-media post pages are not direct media files; official, authorized platform integrations are required. The service does not bypass login, DRM, paywalls, or platform restrictions. Do not use sources without permission.

## Deploy

The app is static and can be deployed to GitHub Pages or Cloudflare Pages at no hosting cost within free-tier allowances. HTTPS is required for modern browser media APIs. No database, account system or video-storage service is required for local conversion.

Before public launch, verify all values and acceptance constraints against each platform's current official organic-publishing documentation; advertising placements may have different rules. The presets are practical dimensions, not a guarantee of placement eligibility. The reference links and caveats are in [`docs/platform-specifications.md`](./docs/platform-specifications.md).

## Product and research scope

Official platform and competitor pages could not be fetched in the implementation environment because external DNS/network access was unavailable. The platform references are provided for follow-up verification; this release does not claim a current, independently verified policy matrix or competitor study. No third-party competitor assets or proprietary processing technology are used.
