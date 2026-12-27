# Subject-aware reframing

The default **AI Subject Crop** mode runs entirely in the browser. It uses MediaPipe Pose Landmarker to estimate visible human-body bounds across sampled frames, tracks a consistent subject, smooths the path, and applies a frame-by-frame crop in the local video worker. Face detection supplies a conservative head/upper-body estimate when pose landmarks are unavailable.

## Safety-first crop policy

A destination with a different aspect ratio cannot simultaneously show every source pixel and fill every output pixel without adding new image content. This implementation does not add new content. It fills the output only when the detected subject plus safety margins fits inside the crop. If a crop would cut off the estimated person, or if no subject is detected, it fits the complete original frame inside the output over a blurred, enlarged copy of that same frame. This fills the canvas without stretching the foreground, cropping off the person, or inventing new scene content.

This intentionally prefers a complete person over edge-to-edge fill. For example, converting a full-length portrait person into a wide landscape frame may leave side space rather than cutting off their head or legs. Close-ups and subjects whose bounds fit the destination crop can still fill the screen.

## Current boundaries

- Pose tracking focuses on visible people; it is not a general-purpose object or subtitle detector.
- The subject path is based on a limited number of locally sampled frames and interpolated between them. Very fast movement, occlusion, multiple equally prominent people, or unusual poses can reduce tracking accuracy.
- The face fallback estimates a generous upper-body region, not a true full-body segmentation mask.
- All source frames remain on the user's device. No video is uploaded to an AI provider, and no new background scene is generated. The edge fill is made only from a blurred, enlarged copy of the same source frame.
- The user can select **Fit Full Frame** or **Proportional** to disable cropping entirely.
