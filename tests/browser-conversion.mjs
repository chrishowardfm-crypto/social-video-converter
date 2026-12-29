import { chromium } from "playwright";
import { stat } from "node:fs/promises";

const browser = await chromium.launch({
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"]
});
let failed = false;
try {
  const page = await browser.newPage({ acceptDownloads: true });
  page.on("pageerror", error => { console.error("PAGE ERROR:", error); failed = true; });
  page.on("console", message => {
    if (message.type() === "error") console.error("BROWSER:", message.text());
  });
  await page.goto("http://127.0.0.1:4173", { waitUntil: "networkidle" });

  // Generate a short local WebM test clip with moving video and a synthetic audio tone.
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 180;
    const context = canvas.getContext("2d");
    const stream = canvas.captureStream(24);
    const audioContext = new AudioContext();
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    const destination = audioContext.createMediaStreamDestination();
    gain.gain.value = 0.035;
    oscillator.frequency.value = 440;
    oscillator.connect(gain).connect(destination);
    for (const track of destination.stream.getAudioTracks()) stream.addTrack(track);
    const mimeType = ["video/webm;codecs=vp8,opus", "video/webm"].find(type => MediaRecorder.isTypeSupported(type));
    if (!mimeType) throw new Error("Chromium MediaRecorder cannot create a WebM test fixture.");
    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks = [];
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    const stopped = new Promise(resolve => { recorder.onstop = resolve; });
    oscillator.start();
    recorder.start();
    const started = performance.now();
    await new Promise(resolve => {
      const draw = () => {
        const elapsed = performance.now() - started;
        context.fillStyle = "#18213b";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = "#f5a623";
        context.beginPath();
        context.arc(45 + (elapsed / 2000) * 220, 90, 28, 0, Math.PI * 2);
        context.fill();
        if (elapsed < 2200) requestAnimationFrame(draw);
        else resolve();
      };
      requestAnimationFrame(draw);
    });
    recorder.stop();
    await stopped;
    oscillator.stop();
    await audioContext.close();
    for (const track of stream.getTracks()) track.stop();
    const blob = new Blob(chunks, { type: mimeType });
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });

  if (!bytes.length) throw new Error("Generated test video is empty.");
  await page.locator("#file-input").setInputFiles({
    name: "ci-smoke-test.webm",
    mimeType: "video/webm",
    buffer: Buffer.from(bytes)
  });
  await page.waitForFunction(() => {
    const video = document.querySelector("#source-preview");
    return video && video.readyState >= 2 && video.videoWidth > 0;
  }, undefined, { timeout: 30000 });

  await page.locator('[data-platform="instagram"]').click();
  await page.waitForFunction(() => !document.querySelector("#format-section").classList.contains("hidden"), undefined, { timeout: 10000 });
  await page.locator("#convert-button").click();

  await page.waitForFunction(() => {
    const result = document.querySelector("#result-section");
    const error = document.querySelector("#error-message");
    return (result && !result.classList.contains("hidden")) || (error && !error.classList.contains("hidden"));
  }, undefined, { timeout: 180000 });
  const conversionError = await page.locator("#error-message").textContent();
  if (conversionError?.trim()) throw new Error("Conversion UI reported: " + conversionError.trim());
  if (await page.locator("#result-section").evaluate(el => el.classList.contains("hidden"))) {
    throw new Error("Conversion ended without a result preview.");
  }
  await page.waitForFunction(() => {
    const video = document.querySelector("#result-preview");
    return video && video.readyState >= 1 && video.videoWidth > 0;
  }, undefined, { timeout: 30000 });
  const result = await page.locator("#result-preview").evaluate(video => ({
    width: video.videoWidth,
    height: video.videoHeight,
    duration: video.duration,
    readyState: video.readyState
  }));
  if (!result.width || !result.height || !Number.isFinite(result.duration) || result.duration <= 0) {
    throw new Error("The exported MP4 did not load as a playable video: " + JSON.stringify(result));
  }
  // Automatic framing must fill the full output canvas when no person is detected.
  await page.locator("#result-preview").evaluate(async video => {
    video.currentTime = 0.15;
    await new Promise(resolve => video.addEventListener("seeked", resolve, { once: true }));
  });
  const edgePixels = await page.locator("#result-preview").evaluate(video => {
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d"); ctx.drawImage(video, 0, 0);
    const x = Math.floor(canvas.width / 2);
    return {
      top: Array.from(ctx.getImageData(x, 8, 1, 1).data),
      bottom: Array.from(ctx.getImageData(x, canvas.height - 9, 1, 1).data)
    };
  });
  if (edgePixels.top[2] < 25 || edgePixels.bottom[2] < 25) {
    throw new Error("Smart framing left an empty black band at the top or bottom: " + JSON.stringify(edgePixels));
  }

  const dimensions = await page.locator("#result-dimensions").textContent();
  const resultSummary = await page.locator("#result-summary").textContent();
  if (!resultSummary.includes("upload target under 270.0 MB")) {
    throw new Error("The Instagram export size target was not displayed: " + resultSummary);
  }
  if (!dimensions.includes("1080 × 1920")) throw new Error("Unexpected output dimensions: " + dimensions);
  if (result.width !== 1080 || result.height !== 1920) throw new Error("Rendered video dimensions do not match the selected output: " + JSON.stringify(result));

  const downloadPromise = page.waitForEvent("download", { timeout: 30000 });
  await page.locator("#download-button").click();
  const download = await downloadPromise;
  const downloadPath = await download.path();
  const output = await stat(downloadPath);
  if (!output.size) throw new Error("Downloaded MP4 is empty.");
  if (output.size > 270 * 1024 * 1024) {
    throw new Error("The downloaded Instagram video exceeded Reframe's 270 MB export target: " + output.size + " bytes.");
  }

  console.log(JSON.stringify({
    status: "passed",
    fixtureBytes: bytes.length,
    outputBytes: output.size,
    outputDimensions: dimensions.trim(),
    durationSeconds: result.duration
  }, null, 2));
  if (failed) throw new Error("Browser reported uncaught page errors.");
} finally {
  await browser.close();
}
