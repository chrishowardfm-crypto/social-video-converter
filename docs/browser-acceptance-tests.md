# Browser acceptance test checklist

These checks exercise the real media pipeline. Automated tests do not replace real-device validation of codecs, playback, audio sync, memory pressure, or subject tracking.

## Automated Chromium smoke test

GitHub Actions launches Chromium, creates a short synthetic WebM clip with video and audio, imports it through the file picker, exports an Instagram portrait MP4 using Professional Smart Frame, loads the output preview, checks exact dimensions and edge coverage, and downloads the result.

This validates one Chromium conversion path. It does not prove compatibility with every source codec, iOS device, Safari/Firefox version, audio layout, rotated MOV, large-file save path, or every subject-tracking scenario.

## Manual test environment

- Test current Chrome, Edge, Firefox, and Safari where available.
- Test desktop Windows/macOS and at least one current iPhone/iPad and Android device.
- Serve from HTTPS (or localhost for development); modern media APIs are restricted on insecure origins.
- Prepare portrait and landscape MP4 clips with audio, MOV, WebM, a rotated clip, a moving person, a person near the edge, multiple people, no visible person, and a source larger than 40 MB.

## Core automatic-framing checks

1. Import each clip and confirm metadata and preview load.
2. Export landscape footage to portrait and portrait footage to landscape.
3. Export a person moving across the frame; inspect beginning, middle, and end for crop jumps and cut-off limbs or heads.
4. Export clips where the subject touches an edge or multiple people appear; verify the system chooses full-frame containment when a safe crop is not possible.
5. Export footage with no detectable person; verify the complete source remains visible over a full-bleed, softened source-derived background.
6. Confirm output dimensions exactly match the selected preset, foreground proportions are preserved, and there are no black bars or stretched faces.
7. Play the full output and check audio presence and synchronization.

## Large-file and cancellation checks

1. In a supported secure-context browser, select a source larger than 40 MB and verify the save-location prompt and streamed output.
2. Confirm the saved file is non-empty, playable, and has the requested dimensions and synchronized audio.
3. Cancel during analysis and during encoding; verify the UI recovers and no partial result is presented as complete.
4. Test browsers without the File System Access API and verify the in-memory download path works.
5. Replace the source during processing and confirm the old job cannot overwrite the new result.

## Release criteria

Do not claim universal browser/device compatibility based only on Chromium CI. Record browser/version, OS/device, source container/codec, file size/duration, destination dimensions, analysis result, export time, audio sync, download path, and console errors. If a browser lacks WebCodecs, OffscreenCanvas, or H.264 encoding support, the app must report the limitation clearly rather than silently producing a broken file.
