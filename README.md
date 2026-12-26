# Reframe

A no-login, browser-only video resizer for common social publishing formats. Select a local video, choose a platform preset, and export a WebM or MP4 using the codecs supported by the current browser.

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
- Canvas-based conversion with a full-frame foreground and blurred background fill. The source is not stretched or cropped to make it fit.
- A progress indicator tied to source playback time. Rendering occurs in real time, so a one-minute video takes at least about one minute.
- Local processing. Selected media is not uploaded to a Reframe server; URL import is fetched directly by the user's browser.

## Important limitations

This is a functional, private-by-default first release, not a server-scale media platform. Browser media codecs and `MediaRecorder` differ by device; only formats the browser reports as supported are offered. Canvas export currently renders at 30 fps and does not preserve higher source frame rates. Large videos and 4K output can exhaust memory or run slowly, especially on phones. A higher output size does not restore source detail.

Reframe does **not** currently run face/object detection, subject tracking, scene analysis, caption recognition, or generative background extension. Its deterministic blurred-fill layout preserves the complete source frame instead of making risky crop decisions. It does not provide HEVC, AV1, MOV, MKV, or GIF transcoding unless a future implementation adds a suitable encoder.

URL import is client-side, not a server proxy: browser CORS rules still apply, and the response must identify a video or provide a recognized video filename. The importer follows standard HTTP redirects and can accept signed or extensionless CDN URLs when the response headers identify the media. A URL to a social-media post page is not a direct media file and cannot be imported by this static browser-only app. Do not use sources without permission.

## Deploy

The app is static and can be deployed to GitHub Pages or another HTTPS static host. For GitHub Pages, publish the repository root from the default branch. No secrets or environment variables are needed. HTTPS is recommended for modern browser media APIs.

Before public launch, verify all values and acceptance constraints against each platform's current official organic-publishing documentation; advertising placements may have different rules. The presets are practical dimensions, not a guarantee of placement eligibility. The reference links and caveats are in [`docs/platform-specifications.md`](./docs/platform-specifications.md).

## Product and research scope

Official platform and competitor pages could not be fetched in the implementation environment because external DNS/network access was unavailable. The platform references are provided for follow-up verification; this release does not claim a current, independently verified policy matrix or competitor study. No third-party competitor assets or proprietary processing technology are used.
