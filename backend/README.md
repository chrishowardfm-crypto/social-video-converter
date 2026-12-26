# Reframe FFmpeg API

This optional service provides native FFmpeg conversion and direct public video-file URL importing without browser CORS restrictions. It does **not** extract media from social-media post pages or bypass login, DRM, paywalls, or platform restrictions.

## Free Render deployment

The repository's `render.yaml` Blueprint is configured for Render's **Free web-service plan** and Docker runtime. Render currently advertises free Docker web services without a credit card. Free services are intended for testing and hobby projects, not production guarantees.

Free-plan trade-offs:
- The service sleeps after 15 minutes without inbound traffic; its next request can take about a minute to wake it.
- Render may restart a free service at any time.
- The local filesystem is temporary. This API deletes each uploaded source and output after the request.
- The service has limited memory and shared CPU. Large or long videos may fail or convert slowly.
- Free web services have a shared monthly instance-hour allowance.

Deploy from the repository root using the Render Blueprint, or create a Docker Web Service manually and explicitly choose the Free instance type. Review the plan shown in Render before confirming. Do not select Starter or another paid plan if you need a no-card, zero-cost deployment.

## Run locally with Docker

Build from the repository root:

    docker build -f backend/Dockerfile -t reframe-api .

Run:

    docker run --rm -p 8080:8080 -e REFRAME_ALLOWED_ORIGIN=https://chrishowardfm-crypto.github.io -e PORT=8080 reframe-api

Health check: GET /health.

## Configuration

- `REFRAME_ALLOWED_ORIGIN`: exact GitHub Pages origin.
- `PORT`: supplied automatically by most hosts, otherwise 8080.
- `REFRAME_MAX_CONCURRENT`: concurrent encodes (free Blueprint default: 1).
- `REFRAME_RATE_LIMIT`: requests per client IP per hour (free Blueprint default: 10).
- `REFRAME_MAX_UPLOAD_MB`: maximum input file size in MiB (free Blueprint default: 100).
- `REFRAME_MAX_OUTPUT_PIXELS`: maximum output width × height (free Blueprint default: 3,686,400 pixels, enough for 1080 × 1920).

The host must provide enough CPU, RAM, temporary disk space, and outbound HTTPS. Keep HTTPS enabled. The service uses temporary local files only and does not retain uploaded media.

## Connect the GitHub Pages frontend

After deployment, open `index.html` and set the content value of `meta[name="reframe-api-base"]` to the service's HTTPS origin, for example `https://your-service.example.com` (no trailing slash). Commit and publish that change to the Pages branch. If the value is empty, the existing browser-only conversion remains available.

## API

- GET `/api/import?url=https%3A%2F%2Fcdn.example%2Fclip.mp4`: streams a public HTTPS direct video file. Redirects are checked and limited; private/local IPs are rejected. Host CORS headers are not needed because the service retrieves the file.
- POST `/api/convert?width=1080&height=1920&fps=30`: send source video bytes as the request body. Set Content-Type and optional X-File-Name. Returns H.264/AAC MP4 with a full-frame foreground and blurred background fill.

## Speed and quality

The API uses FFmpeg's native H.264 encoder with the ultrafast preset and CRF 24. On the free plan, FFmpeg is limited to one encoder thread and one conversion at a time to reduce memory pressure. This makes the service more likely to fit the free instance, but it can be slower than a larger paid server. Actual speed depends on CPU, source codec, filters, dimensions, duration, and host load. A free instance cannot guarantee a fixed conversion time or hardware-accelerated encoding.
