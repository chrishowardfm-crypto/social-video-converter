# Platform format presets

The application keeps export shape presets in `platforms.js`, separate from rendering logic. Each entry describes an output canvas and common resolution choices. The presets are intended as convenient dimensions, **not platform acceptance guarantees**. Platform upload limits and accepted codecs vary by organic post type, account, app version, region, and ad placement. Verify the destination's current rules before publishing.

The table below distinguishes what this app emits from platform policy. Sizes are pixels; resolution labels use the shorter edge (for example 720p landscape is 1280×720 and 720p vertical is 720×1280). The app does not set duration or file-size policy. It preserves the input duration and its 500 MB client-side import ceiling is an app limit, not a platform limit.

| Platform / placement | Practical target | Options in app | Notes |
|---|---:|---|---|
| YouTube standard | 16:9, 1920×1080 | 720p, 1080p, 1440p, 2160p | Standard player shape; vertical/square eligibility is governed by current Shorts rules. |
| YouTube Shorts | 9:16, 1080×1920 | 720p, 1080p, 1440p, 2160p | Vertical/square videos may be categorized as Shorts under YouTube's current eligibility rules. |
| YouTube square / portrait | 1:1, 1080×1080 / 4:5, 1080×1350 | Up to 2160p square / 1440 short-edge portrait | Practical canvas presets; no special placement acceptance is asserted. |
| Instagram Reels / Stories | 9:16, 1080×1920 | 720p, 1080p | Vertical canvas. UI overlays and safe areas are not detected or repositioned. |
| Instagram Feed / carousel | 4:5, 1080×1350; 1:1, 1080×1080; 1.91:1, 1080×566 | 720p, 1080p short edge | Common feed shapes; carousel/feed behavior can change. |
| TikTok standard | 9:16, 1080×1920 | 720p, 1080p | Vertical is the recommended full-screen shape; other aspect ratios may be accepted in some posting flows. |
| TikTok portrait / square / landscape | 4:5, 1:1, 16:9 | 720p, 1080p short edge | Organic-post and ad specs differ; these are canvas presets only. |
| Snapchat Spotlight / Stories / Public Story | 9:16, 1080×1920 | 720p, 1080p | Vertical mobile-first canvas; paid ad specs are separate. |
| Facebook Reels / Stories | 9:16, 1080×1920 | 720p, 1080p | Placement recommendations and safe areas may differ. |
| Facebook Feed portrait / square | 4:5, 1080×1350; 1:1, 1080×1080 | 720p, 1080p short edge | Practical feed shapes. |
| Facebook Feed / in-stream landscape | 16:9, 1920×1080 | 720p, 1080p, 1440p, 2160p | Placement compatibility and maximums must be checked against current Meta rules. |

## Reference links

These are official starting points. They were not reachable from the build environment, so currentness and exact constraints have not been independently verified here.

- YouTube upload encoding: <https://support.google.com/youtube/answer/1722171>
- YouTube Shorts: <https://support.google.com/youtube/answer/10343433>
- Instagram video help: <https://help.instagram.com/1038071743007909>
- Instagram Help Center: <https://help.instagram.com/>
- TikTok post creation: <https://support.tiktok.com/en/using-tiktok/creating-videos/making-a-post>
- TikTok ad specifications (not organic-post policy): <https://ads.tiktok.com/help/article/video-ads-specifications?lang=en>
- Snapchat Help Center: <https://help.snapchat.com/hc/en-us/articles/7012329877132>
- Snapchat video ad formats (not organic-post policy): <https://forbusiness.snapchat.com/advertising/ad-formats/single-image-or-video-ads>
- Meta video ad specifications (not organic-post policy): <https://www.facebook.com/business/help/103816146375741>
- Meta Business Help Center: <https://www.facebook.com/business/help/>

No competitor free-tier, watermark, privacy, speed, or user-feedback claims are made in this release. Competitor research was not verifiable without network access.
