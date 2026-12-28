import test from "node:test";
import assert from "node:assert/strict";
import { extractMediaCandidates } from "../functions/api/import.js";

const page = "https://creator.example/watch/123";

test("finds Open Graph video and resolves relative media URLs", () => {
  const html = '<meta property="og:video:secure_url" content="/media/clip.mp4">';
  assert.deepEqual(extractMediaCandidates(html, page), ["https://creator.example/media/clip.mp4"]);
});

test("finds video URLs in JSON-LD nested structured data", () => {
  const html = '<script type="application/ld+json">{"@type":"VideoObject","contentUrl":"https://cdn.example/clip.mp4"}</script>';
  assert.deepEqual(extractMediaCandidates(html, page), ["https://cdn.example/clip.mp4"]);
});

test("finds HTML5 lazy-loaded sources and video preloads", () => {
  const html = '<video data-src="https://cdn.example/lazy.webm"></video><link rel="preload" as="video" href="https://cdn.example/preload.mp4">';
  assert.deepEqual(extractMediaCandidates(html, page), [
    "https://cdn.example/lazy.webm",
    "https://cdn.example/preload.mp4",
  ]);
});

test("ignores insecure, private, blob and adaptive-streaming candidates", () => {
  const html = [
    '<meta property="og:video" content="http://cdn.example/insecure.mp4">',
    '<meta property="og:video" content="https://127.0.0.1/private.mp4">',
    '<meta property="og:video" content="blob:https://creator.example/abc">',
    '<meta property="og:video" content="https://cdn.example/stream.m3u8">',
    '<meta property="og:video" content="https://cdn.example/manifest.mpd">',
  ].join("");
  assert.deepEqual(extractMediaCandidates(html, page), []);
});

test("deduplicates candidate URLs and caps discovery at twelve", () => {
  const tags = Array.from({ length: 15 }, (_, i) =>
    '<video src="https://cdn.example/' + i + '.mp4"></video>'
  ).join("");
  const html = tags + '<meta property="og:video" content="https://cdn.example/0.mp4">';
  const candidates = extractMediaCandidates(html, page);
  assert.equal(candidates.length, 12);
  assert.equal(new Set(candidates).size, 12);
});
