// Conservative Reframe export ceilings, not official platform upload limits. Platform limits vary by placement, account and upload method.
export const PLATFORMS = [
  {
    id: "youtube",
    maxOutputBytes: 450 * 1024 * 1024,
    name: "YouTube",
    icon: "▶",
    iconClass: "youtube",
    formats: [
      { id: "standard", name: "Standard video", ratio: "16:9", width: 1920, height: 1080, resolutions: [720, 1080, 1440, 2160] },
      { id: "shorts", name: "Shorts", ratio: "9:16", width: 1080, height: 1920, resolutions: [720, 1080, 1440, 2160] },
      { id: "square", name: "Square video", ratio: "1:1", width: 1080, height: 1080, resolutions: [720, 1080, 1440, 2160] },
      { id: "portrait", name: "Portrait video", ratio: "4:5", width: 1080, height: 1350, resolutions: [720, 1080, 1440] },
    ],
    note: "16:9 is the standard YouTube player shape. Vertical or square videos may be categorized as Shorts based on YouTube’s current eligibility rules.",
    sources: ["https://support.google.com/youtube/answer/1722171", "https://support.google.com/youtube/answer/10343433"],
  },
  {
    id: "instagram",
    maxOutputBytes: 270 * 1024 * 1024,
    name: "Instagram",
    icon: "◎",
    iconClass: "instagram",
    formats: [
      { id: "reels", name: "Reels", ratio: "9:16", width: 1080, height: 1920, resolutions: [720, 1080] },
      { id: "stories", name: "Stories", ratio: "9:16", width: 1080, height: 1920, resolutions: [720, 1080] },
      { id: "feed-portrait", name: "Feed · portrait", ratio: "4:5", width: 1080, height: 1350, resolutions: [720, 1080] },
      { id: "feed-square", name: "Feed · square", ratio: "1:1", width: 1080, height: 1080, resolutions: [720, 1080] },
      { id: "feed-landscape", name: "Feed · landscape", ratio: "1.91:1", width: 1080, height: 566, resolutionAxis: "width", resolutions: [720, 1080] },
      { id: "carousel", name: "Carousel video", ratio: "4:5", width: 1080, height: 1350, resolutions: [720, 1080] },
    ],
    note: "Reels and Stories are designed for vertical viewing. Feed and carousel dimensions shown are common publishing targets; placement limits can change.",
    sources: ["https://help.instagram.com/1038071743007909", "https://help.instagram.com/"],
  },
  {
    id: "tiktok",
    maxOutputBytes: 450 * 1024 * 1024,
    name: "TikTok",
    icon: "♪",
    iconClass: "tiktok",
    formats: [
      { id: "standard", name: "Standard video", ratio: "9:16", width: 1080, height: 1920, resolutions: [720, 1080] },
      { id: "portrait", name: "Portrait video", ratio: "4:5", width: 1080, height: 1350, resolutions: [720, 1080] },
      { id: "square", name: "Square video", ratio: "1:1", width: 1080, height: 1080, resolutions: [720, 1080] },
      { id: "landscape", name: "Landscape video", ratio: "16:9", width: 1920, height: 1080, resolutions: [720, 1080] },
    ],
    note: "Vertical 9:16 is the recommended full-screen layout. Availability and file constraints differ between organic posts, web uploads, and ad placements.",
    sources: ["https://support.tiktok.com/en/using-tiktok/creating-videos/making-a-post", "https://ads.tiktok.com/help/article/video-ads-specifications?lang=en"],
  },
  {
    id: "snapchat",
    maxOutputBytes: 450 * 1024 * 1024,
    name: "Snapchat",
    icon: "●",
    iconClass: "snapchat",
    formats: [
      { id: "spotlight", name: "Spotlight", ratio: "9:16", width: 1080, height: 1920, resolutions: [720, 1080] },
      { id: "stories", name: "Stories", ratio: "9:16", width: 1080, height: 1920, resolutions: [720, 1080] },
      { id: "public-story", name: "Public Story", ratio: "9:16", width: 1080, height: 1920, resolutions: [720, 1080] },
    ],
    note: "Vertical 9:16 is the standard mobile-first canvas. Organic Spotlight/Story limits are not the same as paid ad specifications.",
    sources: ["https://help.snapchat.com/hc/en-us/articles/7012329877132", "https://forbusiness.snapchat.com/advertising/ad-formats/single-image-or-video-ads"],
  },
  {
    id: "facebook",
    maxOutputBytes: 450 * 1024 * 1024,
    name: "Facebook",
    icon: "f",
    iconClass: "facebook",
    formats: [
      { id: "reels", name: "Reels", ratio: "9:16", width: 1080, height: 1920, resolutions: [720, 1080] },
      { id: "stories", name: "Stories", ratio: "9:16", width: 1080, height: 1920, resolutions: [720, 1080] },
      { id: "feed-portrait", name: "Feed · portrait", ratio: "4:5", width: 1080, height: 1350, resolutions: [720, 1080] },
      { id: "feed-square", name: "Feed · square", ratio: "1:1", width: 1080, height: 1080, resolutions: [720, 1080] },
      { id: "feed-landscape", name: "Feed · landscape", ratio: "16:9", width: 1920, height: 1080, resolutions: [720, 1080, 1440, 2160] },
      { id: "in-stream", name: "In-stream video", ratio: "16:9", width: 1920, height: 1080, resolutions: [720, 1080, 1440, 2160] },
    ],
    note: "Feed, Reels, Stories and in-stream are different placements. These are practical frame targets, not a guarantee of placement eligibility.",
    sources: ["https://www.facebook.com/business/help/103816146375741", "https://www.facebook.com/business/help/"],
  },
];

export function getFormatDimensions(format, resolution) {
  const axis = format.resolutionAxis === "width" ? "width" : "short";
  const scaleBase = axis === "width" ? format.width : Math.min(format.width, format.height);
  const scale = resolution / scaleBase;
  // Derive both dimensions from the same scale and keep encoder dimensions even.
  // The standard presets therefore stay exactly 1920×1080 and 1080×1920 at 1080.
  let width = Math.round(format.width * scale);
  let height = Math.round(format.height * scale);
  if (width % 2) width += width < format.width * scale ? 1 : -1;
  if (height % 2) height += height < format.height * scale ? 1 : -1;
  return { width, height };
}
