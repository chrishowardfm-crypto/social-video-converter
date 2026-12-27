# Deploy Reframe to Cloudflare Pages

Reframe is a static browser application. Cloudflare Pages can serve it directly; no Render service, Node backend, database, environment variable, or build step is required for the browser-only converter.

## Before deployment

1. The implementation is merged into `main`. The merge commit's standard validation and synthetic Chromium WebM-to-MP4 conversion/download smoke test pass.
2. Before advertising broad browser compatibility, complete the real-file checks in [browser-acceptance-tests.md](./browser-acceptance-tests.md), especially MP4/MOV inputs, audio synchronization, Smart Fill, large-file saving and cancellation in current Chrome and Edge.
3. Confirm the repository root contains `index.html`, `app.js`, `video-worker.js`, `analysis-worker.js`, `subject-tracking.js`, `platforms.js`, `styles.css`, `favicon.svg`, and the Cloudflare Pages `_headers` file.

## Create the Pages project

1. Sign in to the Cloudflare dashboard and open **Workers & Pages**.
2. Choose **Create application** then **Pages** then **Connect to Git**.
3. Authorize GitHub access and select `chrishowardfm-crypto/social-video-converter`.
4. Select the production branch (normally `main`). Do not select the feature branch as production unless you intentionally want an unmerged preview.
5. In **Settings → Build → Branch control**, set **Production branch** to `main` and keep automatic production deployments enabled. Changing this setting does not itself promote an already-created preview; push a new commit to `main` to create a fresh production deployment.
6. Set the framework preset to **None**.
7. Leave the build command empty. If the dashboard requires a value, use no build command rather than `npm run build`.
8. Set the build output directory to `/` (the repository root).
9. Save and deploy.

Cloudflare Pages should publish the static files directly. The repository's `_headers` file adds basic browser security headers and conservative cache settings. It deliberately does not enable cross-origin isolation headers because third-party model/runtime assets and browser codec behavior still need real-browser verification.

## Verify the live site

After deployment:

1. Open the generated `*.pages.dev` HTTPS URL.
2. Confirm the page loads without console errors and the stylesheet, favicon, app module, and worker modules return successfully.
3. Select a small authorized MP4, export it, download it, and play the result.
4. Complete the full [browser acceptance checklist](./browser-acceptance-tests.md), including a source over 40 MB and cancellation during an export.
5. Test the same workflows on desktop Chrome and Edge. Test Safari and Firefox separately before advertising support.
6. Check the browser Network panel: the source video should be processed locally and should not be sent to a Reframe application server. The MediaPipe runtime/model are fetched from their public hosting locations.

## Custom domain (optional)

In the Cloudflare Pages project, open **Custom domains**, add a domain you control, and follow Cloudflare's DNS instructions. Wait for the HTTPS certificate to become active, then repeat the smoke tests using the custom domain.

## Deployment notes

- Cloudflare Pages hosts the app; conversion runs on each visitor's device.
- The free local converter needs no secrets or server-side video storage. Optional AI Background Expansion uses Pages Functions and requires the encrypted `FAL_KEY` secret; follow [the AI setup guide](./ai-background-expansion.md).
- The File System Access API path requires a secure context and supported browser. Browsers without it use the in-memory fallback.
- A successful Pages deployment proves that static files are hosted; it does not prove that every input codec or browser export path works.
- Deploy from `main`; the application code is now merged there. A Git-connected Cloudflare Pages project should build and publish the new `main` revision automatically. Verify the deployment in the Cloudflare dashboard and open the generated `*.pages.dev` URL before announcing the site as live. Keep feature previews separate from production.
