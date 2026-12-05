const clockFace = document.querySelector("#clock-face");
let depthWorker;
let subjectImage;
let depthGeneration = 0;

// Test each character separately: even a small subject can hide an entire digit.
function timeRemainsReadable(left, top, width, height) {
  const text = document.querySelector("#clock").firstChild;
  if (!text?.length) return false;
  const { data, width: cols, height: rows } = subjectImage.alphaMap;
  const range = document.createRange();
  for (let i = 0; i < text.length; i++) {
    if (!text.data[i].trim()) continue;
    range.setStart(text, i);
    range.setEnd(text, i + 1);
    const box = range.getBoundingClientRect();
    let hidden = 0;
    let upperHidden = 0;
    // Sample inside the glyph bounds, excluding the font's ascender/descender space.
    for (let sy = 0; sy < 8; sy++) {
      const y = Math.floor((box.top + box.height * (0.16 + sy * 0.09) - top) / height * rows);
      if (y < 0 || y >= rows) continue;
      for (let sx = 0; sx < 6; sx++) {
        const x = Math.floor((box.left + box.width * (0.1 + sx * 0.16) - left) / width * cols);
        if (x >= 0 && x < cols) {
          const alpha = data[(y * cols + x) * 4 + 3] / 255;
          hidden += alpha;
          if (sy < 4) upperHidden += alpha;
        }
      }
    }
    // A ridge may cover the base of a digit while its upper half is still clear.
    if (hidden > 48 * 0.55 || (hidden > 48 * 0.25 && upperHidden > 24 * 0.30)) return false;
  }
  return true;
}

function alignSubjectMask() {
  if (!subjectImage) return;
  const frame = wallpaper.getBoundingClientRect();
  const face = clockFace.getBoundingClientRect();
  const scale = settings.fit === "contain" ? Math.min : Math.max;
  const ratio = scale(frame.width / subjectImage.width, frame.height / subjectImage.height);
  const width = subjectImage.width * ratio;
  const height = subjectImage.height * ratio;
  const x = frame.left + (frame.width - width) / 2 - face.left;
  const y = frame.top + (frame.height - height) / 2 - face.top;
  clockFace.style.setProperty("--subject-size", `${width}px ${height}px`);
  clockFace.style.setProperty("--subject-offset", `${x}px ${y}px`);
  clockFace.classList.toggle("has-depth", timeRemainsReadable(face.left + x, face.top + y, width, height));
}

function applySubjectMask(image, mask, canvas) {
  const alphaMap = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  subjectImage = { width: image.naturalWidth, height: image.naturalHeight, alphaMap };
  alignSubjectMask();
  clockFace.style.setProperty("--subject-mask", `url("${mask}")`);
  clockFace.style.setProperty("--subject-photo", `url("${image.src}")`);
}

window.addEventListener("resize", alignSubjectMask);
window.addEventListener("scroll", alignSubjectMask, { passive: true });

async function updateClockDepth(image, id) {
  const generation = ++depthGeneration;
  depthWorker?.terminate();
  depthWorker = null;
  subjectImage = null;
  clockFace.classList.remove("has-depth");
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  try {
    const cached = JSON.parse(localStorage.getItem("last-clock-mask"));
    if (cached?.version === 2 && cached.id === id && cached.png?.startsWith("data:image/png;base64,")) {
      const mask = new Image();
      mask.src = cached.png;
      await mask.decode();
      if (generation !== depthGeneration) return;
      canvas.width = mask.naturalWidth;
      canvas.height = mask.naturalHeight;
      context.drawImage(mask, 0, 0);
      applySubjectMask(image, cached.png, canvas);
      return;
    }
  } catch { /* Depth also works without persistent storage. */ }
  if (generation !== depthGeneration) return;

  // Preserve the subject's proportions inside the model's square input.
  const size = 320;
  const scale = size / Math.max(image.naturalWidth, image.naturalHeight);
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  canvas.width = canvas.height = size;
  try {
    context.drawImage(image, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, size, size).data;
    const worker = new Worker("depth-worker.js");
    depthWorker = worker;
    worker.onmessage = ({ data }) => {
      worker.terminate();
      if (worker !== depthWorker) return;
      depthWorker = null;
      if (!data) return;
      canvas.width = width;
      canvas.height = height;
      context.putImageData(new ImageData(data, size, size), 0, 0);
      const png = canvas.toDataURL();
      applySubjectMask(image, png, canvas);
      try {
        localStorage.setItem("last-clock-mask", JSON.stringify({ version: 2, id, png }));
      } catch { /* Keep the in-memory mask. */ }
    };
    worker.onerror = () => worker.terminate();
    worker.postMessage({ pixels, width, height }, [pixels.buffer]);
  } catch {
    // If Firefox restricts pixel access, keep the unmasked clock.
  }
}
