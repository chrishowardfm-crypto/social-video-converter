import { getOutpaintGeometry } from "./local-outpaint.js";

const MODEL_URL = "https://huggingface.co/othytenk/lama-int4-int8/resolve/b52ebb642126086fe3da1524a3b1d7629ae4c6a9/lama_int4_int8_r4.onnx";
const MODEL_SHA256 = "4e3b78a253eb4abf21896811c928ffa91214b916e5d6ced24cecdd7999b4aaa1";
const MODEL_SIZE = 512;
let runtimePromise = null;
let sessionPromise = null;

async function loadRuntime() {
  if (!runtimePromise) runtimePromise = import("https://esm.sh/onnxruntime-web@1.30.0/webgpu");
  return runtimePromise;
}

async function loadSession() {
  if (sessionPromise) return sessionPromise;
  sessionPromise = (async () => {
    const ort = await loadRuntime();
    if (ort.env?.wasm) {
      ort.env.wasm.wasmPaths = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/";
      ort.env.wasm.numThreads = Math.max(1, Math.min(4, Number(self.navigator?.hardwareConcurrency) || 2));
    }
    self.postMessage({ type: "status", message: "Loading the on-device scene model (about 37 MB, first use only)…" });
    const response = await fetch(MODEL_URL, { mode: "cors", cache: "force-cache" });
    if (!response.ok) throw new Error("Could not download the local scene-expansion model.");
    const model = await response.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", model);
    const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    if (hash !== MODEL_SHA256) throw new Error("The downloaded scene model failed its integrity check.");
    const options = { extra: { session: { disable_quant_qdq: "1" } }, graphOptimizationLevel: "all" };
    try {
      self.postMessage({ type: "status", message: "Starting local GPU inference…" });
      return await ort.InferenceSession.create(new Uint8Array(model.slice(0)), { ...options, executionProviders: ["webgpu"] });
    } catch (gpuError) {
      self.postMessage({ type: "status", message: "WebGPU is unavailable; trying slower local CPU inference…" });
      try {
        return await ort.InferenceSession.create(new Uint8Array(model.slice(0)), { ...options, executionProviders: ["wasm"] });
      } catch (cpuError) {
        throw new Error("This browser could not run the local AI model. Try a current desktop browser on a more capable computer. " + (cpuError?.message || gpuError?.message || ""));
      }
    }
  })().catch((error) => {
    sessionPromise = null;
    throw error;
  });
  return sessionPromise;
}

function buildModelInputs(bitmap, targetWidth, targetHeight) {
  const geometry = getOutpaintGeometry(bitmap.width, bitmap.height, targetWidth, targetHeight, MODEL_SIZE);
  const canvas = new OffscreenCanvas(MODEL_SIZE, MODEL_SIZE);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.fillStyle = "#777777";
  context.fillRect(0, 0, MODEL_SIZE, MODEL_SIZE);
  const rect = geometry.modelSourceRect;
  context.drawImage(bitmap, rect.x, rect.y, rect.width, rect.height);
  const pixels = context.getImageData(0, 0, MODEL_SIZE, MODEL_SIZE).data;
  const image = new Float32Array(3 * MODEL_SIZE * MODEL_SIZE);
  const mask = new Float32Array(MODEL_SIZE * MODEL_SIZE);
  const left = Math.floor(rect.x), top = Math.floor(rect.y);
  const right = Math.ceil(rect.x + rect.width), bottom = Math.ceil(rect.y + rect.height);
  const plane = MODEL_SIZE * MODEL_SIZE;
  for (let y = 0; y < MODEL_SIZE; y++) {
    for (let x = 0; x < MODEL_SIZE; x++) {
      const pixel = y * MODEL_SIZE + x;
      const offset = pixel * 4;
      image[pixel] = pixels[offset] / 255;
      image[plane + pixel] = pixels[offset + 1] / 255;
      image[2 * plane + pixel] = pixels[offset + 2] / 255;
      mask[pixel] = x >= left && x < right && y >= top && y < bottom ? 0 : 1;
    }
  }
  return { geometry, image, mask };
}

async function expand(bitmap, targetWidth, targetHeight) {
  const ort = await loadRuntime();
  const session = await loadSession();
  const { geometry, image, mask } = buildModelInputs(bitmap, targetWidth, targetHeight);
  self.postMessage({ type: "status", message: "Generating the expanded scene locally…" });
  const result = await session.run({
    image: new ort.Tensor("float32", image, [1, 3, MODEL_SIZE, MODEL_SIZE]),
    mask: new ort.Tensor("float32", mask, [1, 1, MODEL_SIZE, MODEL_SIZE])
  });
  const output = result.output?.data;
  const plane = MODEL_SIZE * MODEL_SIZE;
  if (!output || output.length !== 3 * plane) throw new Error("The local AI model returned an unexpected image.");
  const rgba = new Uint8ClampedArray(plane * 4);
  for (let pixel = 0; pixel < plane; pixel++) {
    const offset = pixel * 4;
    rgba[offset] = Math.max(0, Math.min(255, output[pixel]));
    rgba[offset + 1] = Math.max(0, Math.min(255, output[plane + pixel]));
    rgba[offset + 2] = Math.max(0, Math.min(255, output[2 * plane + pixel]));
    rgba[offset + 3] = 255;
  }
  const generated = new OffscreenCanvas(MODEL_SIZE, MODEL_SIZE);
  generated.getContext("2d").putImageData(new ImageData(rgba, MODEL_SIZE, MODEL_SIZE), 0, 0);
  const region = geometry.outputRegion;
  const expanded = new OffscreenCanvas(Math.max(1, Math.round(region.width)), Math.max(1, Math.round(region.height)));
  expanded.getContext("2d").drawImage(generated, region.x, region.y, region.width, region.height, 0, 0, expanded.width, expanded.height);
  return { bitmap: await createImageBitmap(expanded), sourceRect: geometry.sourceRect };
}

self.onmessage = async (event) => {
  const message = event.data || {};
  if (message.type !== "outpaint") return;
  const { bitmap, targetWidth, targetHeight, jobId } = message;
  try {
    if (!bitmap || !(targetWidth > 0) || !(targetHeight > 0)) throw new Error("A valid source frame and output size are required.");
    const result = await expand(bitmap, targetWidth, targetHeight);
    bitmap.close?.();
    self.postMessage({ type: "complete", jobId, bitmap: result.bitmap, sourceRect: result.sourceRect }, [result.bitmap]);
  } catch (error) {
    bitmap?.close?.();
    self.postMessage({ type: "error", jobId, message: error?.message || "The browser could not expand this scene." });
  }
};
