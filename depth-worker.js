importScripts("vendor/depth/ort.wasm.min.js");

// A continuous blue sky above a ridge is often missed by a salient-object model.
// Accept this shortcut only when most columns agree on a coherent interior skyline.
function maskClearSkyline(pixels, width, height) {
  const ridge = [];
  const isSky = (x, y) => {
    const i = 4 * (y * 320 + x);
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    return b > r + 12 && g > r + 5 && b >= g && b > 55;
  };
  let plausible = 0;
  let roughEdges = 0;
  for (let x = 0; x < width; x++) {
    let run = 0;
    let boundary = height;
    for (let y = 0; y < height; y++) {
      run = isSky(x, y) ? 0 : run + 1;
      if (run === 4) {
        boundary = y - 3;
        break;
      }
    }
    if (boundary > height * 0.15 && boundary < height * 0.8) plausible++;
    if (x && Math.abs(boundary - ridge[x - 1]) > height * 0.06) roughEdges++;
    ridge.push(boundary);
  }
  if (plausible < width * 0.88 || roughEdges > width * 0.07 ||
      Math.max(...ridge) - Math.min(...ridge) < height * 0.08) return false;
  for (let x = 0; x < width; x++) {
    const neighbors = ridge.slice(Math.max(0, x - 2), x + 3).sort((a, b) => a - b);
    const edge = neighbors[Math.floor(neighbors.length / 2)];
    for (let y = 0; y < height; y++) {
      const i = 4 * (y * 320 + x);
      pixels[i] = pixels[i + 1] = pixels[i + 2] = 255;
      pixels[i + 3] = y === edge ? 128 : y > edge ? 255 : 0;
    }
  }
  return true;
}

self.onmessage = async ({ data: { pixels, width, height } }) => {
  try {
    if (maskClearSkyline(pixels, width, height)) {
      self.postMessage(pixels, [pixels.buffer]);
      return;
    }
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = new URL("vendor/depth/", self.location.href).href;
    const session = await ort.InferenceSession.create("vendor/depth/u2netp.onnx", {
      executionProviders: ["wasm"]
    });
    const area = 320 * 320;
    const input = new Float32Array(area * 3);
    const mean = [0.485, 0.456, 0.406];
    const deviation = [0.229, 0.224, 0.225];
    for (let channel = 0; channel < 3; channel++) {
      for (let i = 0; i < area; i++) {
        if (pixels[i * 4 + 3]) {
          input[channel * area + i] = (pixels[i * 4 + channel] / 255 - mean[channel]) / deviation[channel];
        }
      }
    }
    const tensor = new ort.Tensor("float32", input, [1, 3, 320, 320]);
    const output = session.outputNames[0];
    const result = await session.run({ [session.inputNames[0]]: tensor }, [output]);
    const confidence = result[output].data;
    // A short transition keeps the outline antialiased without ghosting the clock.
    for (let i = 0; i < area; i++) {
      pixels[i * 4] = pixels[i * 4 + 1] = pixels[i * 4 + 2] = 255;
      pixels[i * 4 + 3] = (confidence[i] - 0.25) * 510;
    }
    self.postMessage(pixels, [pixels.buffer]);
  } catch (error) {
    console.warn("Clock foreground detection unavailable:", error.message);
    self.postMessage(null);
  }
};
