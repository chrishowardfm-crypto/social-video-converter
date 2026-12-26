# Browser acceptance test checklist

These checks exercise the real media pipeline. The Node test suite does **not** replace them: it tests deterministic subject-tracking helpers and JavaScript syntax, not the full range of browser decoding, encoding, audio muxing, or disk writes.

## Automated Chromium smoke test

The GitHub Actions workflow `.github/workflows/browser-e2e.yml` launches Chromium, creates a short synthetic WebM clip with video and an audio tone, uploads it through the actual file picker, exports an Instagram portrait MP4 using Proportional Resize, waits for the output preview, and downloads the result. This verifies the main browser worker/export/download path on each pull request and push.

This smoke test uses a synthetic clip and one browser. It does **not** prove Smart Fill/MediaPipe tracking, MOV/phone codec compatibility, audio synchronization quality, large-file File System Access API streaming, cancellation, or Safari/Firefox support.

## Manual test environment

- Use the latest stable Google Chrome or Microsoft Edge on desktop.
- Serve the repository over http://localhost for local testing, or deploy it to an HTTPS preview. Do not open index.html as a file URL.
- Keep the browser console and DevTools Network panel open. Confirm the app does not POST the selected source video to a Reframe server.
- Prepare authorized test clips: a short portrait MP4 with audio, a landscape MP4 with audio, a MOV, a WebM, a clip with rotation metadata if available, and a source file larger than 40 MB. Include a clip with a visible face moving across the frame and one with no detectable face.

## Core conversion checks

1. Load each supported test clip. Confirm the preview, duration, dimensions, and selected filename are correct.
2. Choose a vertical preset and export in **Smart Fill**. Confirm the face stays reasonably in frame as it moves; check the beginning, middle, and end. If no face is detected, confirm the crop falls back to center without failing.
3. Export the same clip in **Smart Fit**. Confirm the complete source frame remains visible over a blurred background.
4. Export in **Proportional Resize**. Confirm the complete source frame remains visible with letterboxing and is not stretched.
5. Play each output from beginning to end. Confirm it opens as MP4, has the requested dimensions, and audio remains present and synchronized.
6. Repeat with landscape input, MOV, WebM, and a rotated clip. Record unsupported source/codec cases as compatibility failures rather than assuming all browsers support them.

## Large-file and cancellation checks

1. Select a source larger than 40 MB in a browser that supports the File System Access API and is running in a secure context.
2. Start export and confirm the browser asks for a save location. Choose a writable local destination.
3. Let the export finish. Confirm the saved file is non-empty, playable, has the requested dimensions, and retains synchronized audio.
4. Repeat and cancel during encoding. Confirm the operation stops, the UI returns to an idle/usable state, and no partially written output is presented as complete.
5. Repeat and cancel or close the save picker before encoding begins. Confirm the app reports cancellation cleanly and remains usable.
6. Test a small file and, where possible, a browser without the File System Access API. Confirm the in-memory download path still works.
7. Start a conversion, then select a different source file. Confirm the previous job is cancelled and cannot overwrite or replace the new source's result.

## Record results

For every manual run, record browser/version, operating system, source container/codec, source size and duration, selected preset/resolution/framing mode, whether the save picker appeared, export duration, output size, audio sync, playback result, and console errors.

Do not mark the release as fully browser-validated until the manual core conversion checks and large-file/cancellation checks have been completed on real files in current Chrome and Edge. A successful automated Chromium smoke test confirms one synthetic WebM-to-MP4 path, not broad media compatibility.
