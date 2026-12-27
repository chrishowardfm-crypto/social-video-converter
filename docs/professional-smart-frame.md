# Professional Smart Frame engine

The converter has one framing implementation: `smart-frame-engine.js`. It owns normalized subject geometry, detector candidate selection, temporal smoothing, timestamp interpolation, destination-specific crop planning and final frame rendering. The preview renderer and the export worker both call this same module so their crop decisions stay aligned.

## How it frames

1. The analysis worker samples the source locally and uses MediaPipe Pose Landmarker to estimate visible people. Face detection provides a conservative upper-body estimate if pose detection is unavailable.
2. Candidate selection weighs subject prominence, detector confidence and continuity with the previously selected subject.
3. The sampled track is smoothed and interpolated at each encoded frame timestamp. This lets the crop follow a moving subject instead of applying one static crop to the whole video.
4. A separate crop is calculated for the selected output width and height. The subject bounds, headroom and safety margins must all fit inside that crop.
5. If the subject does not fit safely, or the detector has no confident result, the complete source frame is proportionally contained over a softened enlarged copy of the same frame. The source is never stretched and no unseen scenery is fabricated.

## Important limits

This is on-device computer vision, not generative video reconstruction. Pose/face detection is not a universal object detector: it may not track pets, vehicles, products, subtitles, graphics, or every person in a crowded scene. Occlusion, fast motion, unusual poses and low-resolution footage can reduce confidence. When confidence is inadequate, the engine chooses preservation over an unsafe crop.

A different aspect ratio creates an unavoidable trade-off: fill every pixel by cropping, or preserve every source pixel by containing the image. Without inventing new scene content, both cannot always be achieved at once. The engine chooses a safe crop only when it can protect the detected subject; otherwise it preserves the complete frame and uses a blurred source-derived backdrop to avoid empty bars.

## Browser and export requirements

Framing geometry and rendering use standard JavaScript and Canvas 2D APIs. Video analysis requires worker support, transferable ImageBitmap and the browser's ability to decode the source video. The current MP4 export path uses Mediabunny, WebCodecs and OffscreenCanvas, and requires an available H.264 encoder. Feature availability and codec support vary by browser version, operating system and device. The automated pipeline currently has Chromium end-to-end coverage; Safari, Firefox, Edge and physical mobile devices must pass the manual acceptance checklist before universal compatibility can be claimed.

## Local development

Run `python3 -m http.server 4173` from the repository root and open `http://localhost:4173`. Run `npm test` to execute syntax checks and unit tests. No GPU, paid API, account, backend, or video upload is required for the default framing path.
