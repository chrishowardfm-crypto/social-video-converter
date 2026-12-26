# Reframe FFmpeg API

This optional service provides faster native FFmpeg conversion and direct public video-file URL importing without browser CORS restrictions. It does **not** extract media from social-media post pages or bypass login, DRM, paywalls, or platform restrictions.

## Deploy with Docker

Build from the repository root:

    docker build -f backend/Dockerfile -t reframe-api .

Run:

    docker run --rm -p 8080:8080 -e REFRAME_ALLOWED_ORIGIN=https://chrishowardfm-crypto.github.io -e PORT=8080 reframe-api

Health check: GET /health.

Deploy the Dockerfile to a container host (Render, Railway, Fly.io, or your own server). Use HTTPS in production. Set:
- REFRAME_ALLOWED_ORIGIN: exact GitHub Pages origin.
- PORT: supplied automatically by most hosts, otherwise 8080.
- REFRAME_MAX_CONCURRENT: concurrent encodes (default 2).
- REFRAME_RATE_LIMIT: requests per client IP per hour (default 20).

The host must provide enough CPU, RAM, temporary disk space, and outbound HTTPS. A small shared instance may be slower than expected. Do not expose this service without TLS, resource limits, and monitoring.

## Connect the GitHub Pages frontend

After deployment, open index.html and set the content value of meta[name="reframe-api-base"] to the service's HTTPS origin, for example https://your-service.example.com (no trailing slash). Commit and publish that change to the Pages branch. If the value is empty, the existing browser-only conversion remains available.

## API

- GET /api/import?url=https%3A%2F%2Fcdn.example%2Fclip.mp4: streams a public HTTPS direct video file. Redirects are checked and limited; private/local IPs are rejected. Host CORS headers are not needed because the service retrieves the file.
- POST /api/convert?width=1080&height=1920&fps=30: send source video bytes as the request body. Set Content-Type and optional X-File-Name. Returns H.264/AAC MP4 with a full-frame foreground and blurred background fill.

Limits: 500 MB input, 4K output pixel ceiling, 15-minute FFmpeg timeout, two concurrent conversions by default, and an IP-based request rate limit. The API does not persist uploaded media; temporary files are deleted after each request.

## Speed and quality

The API uses FFmpeg's native H.264 encoder with the ultrafast preset and CRF 24. This prioritizes speed over compression efficiency. Actual speed depends on CPU, video codec, filters, dimensions, duration, and host load. It cannot guarantee a fixed conversion time or hardware-accelerated encoding.
