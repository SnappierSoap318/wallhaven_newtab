const settingsKey = "wallhaven-settings";
const defaults = {
  categories: ["general", "anime", "people"],
  purity: ["sfw"],
  sections: [],
  query: "", sorting: "random", resolution: "1920x1080", ratio: "landscape",
  fit: "cover", theme: "glass", apiKey: "", revision: "default"
};
let settings = defaults;
const wallpaper = document.querySelector("#wallpaper");
const statusText = document.querySelector("#status");
const source = document.querySelector("#source");
const retry = document.querySelector("#retry");
const skip = document.querySelector("#skip");
let currentId = null;
const form = document.querySelector("#preferences");
const dialog = document.querySelector("dialog");
const formError = document.querySelector("#form-error");
const fields = ["query", "sorting", "resolution", "ratio", "fit", "theme", "apiKey"];
let granted = { permissions: [], origins: [] };

document.querySelector("#settings").addEventListener("click", async () => {
  for (const input of form.querySelectorAll('[type="checkbox"]')) {
    input.checked = settings[input.name].includes(input.value);
  }
  for (const name of fields) form.elements[name].value = settings[name];
  formError.textContent = "";
  dialog.showModal();
  const apply = form.querySelector('[type="submit"]');
  apply.disabled = true;
  try {
    granted = await browser.permissions.getAll();
  } catch {
    granted = { permissions: [], origins: [] };
  } finally {
    apply.disabled = false;
  }
});
document.querySelector("#cancel").addEventListener("click", () => dialog.close());

form.addEventListener("submit", event => {
  event.preventDefault();
  const data = new FormData(form);
  const next = Object.fromEntries(fields.map(name => [name, data.get(name).trim()]));
  next.categories = data.getAll("categories");
  next.purity = data.getAll("purity");
  next.sections = data.getAll("sections");
  if (!next.categories.length || !next.purity.length) {
    formError.textContent = "Select at least one category and one content rating.";
    return;
  }
  if (next.purity.includes("nsfw") && !next.apiKey) {
    formError.textContent = "Enter an API key or uncheck NSFW.";
    return;
  }
  saveSettings(next);
});

function requestSectionPermissions(sections) {
  const permissions = [];
  if (sections.includes("shortcuts") && !granted.permissions.includes("topSites")) permissions.push("topSites");
  if (sections.includes("widgets") && !granted.permissions.includes("search")) permissions.push("search");
  const feedOrigin = "https://feeds.bbci.co.uk/*";
  const origins = sections.includes("stories") && !granted.origins.includes(feedOrigin) ? [feedOrigin] : [];
  if (!permissions.length && !origins.length) return true;
  return browser.permissions.request({ permissions, origins });
}

async function saveSettings(next) {
  const apply = form.querySelector('[type="submit"]');
  apply.disabled = true;
  let operation = "request section permissions";
  try {
    if (!await requestSectionPermissions(next.sections)) {
      formError.textContent = "Permission declined. Uncheck the section or apply again to allow it.";
      return;
    }
    operation = "write extension preferences";
    const searchFields = ["query", "sorting", "resolution", "ratio", "apiKey", "categories", "purity"];
    const searchChanged = searchFields.some(key => JSON.stringify(next[key]) !== JSON.stringify(settings[key]));
    next.revision = searchChanged ? Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-") : settings.revision;
    await browser.storage.local.set({ [settingsKey]: next });
  } catch (error) {
    formError.textContent = `Firefox couldn’t ${operation}: ${error.message}`;
    return;
  } finally {
    apply.disabled = false;
  }
  try {
    localStorage.removeItem(settingsKey);
  } catch {
    // The extension preferences have already been saved.
  }
  location.reload();
}

function searchUrl(query) {
  const url = new URL("https://wallhaven.cc/api/v1/search");
  const mask = (order, selected) => order.map(value => selected.includes(value) ? "1" : "0").join("");
  url.searchParams.set("categories", mask(defaults.categories, settings.categories));
  url.searchParams.set("purity", mask(["sfw", "sketchy", "nsfw"], settings.purity));
  url.searchParams.set("sorting", settings.sorting);
  if (query) url.searchParams.set("q", query);
  if (settings.resolution) url.searchParams.set("atleast", settings.resolution);
  if (settings.ratio) url.searchParams.set("ratios", settings.ratio);
  if (settings.sorting === "toplist") url.searchParams.set("topRange", "1M");
  return url;
}

class SearchError extends Error {}

async function getWallpapers(query, index) {
  const cacheKey = `wallhaven-list-v3-${index}`;
  let cached;
  try {
    cached = JSON.parse(localStorage.getItem(cacheKey));
  } catch {
    // Storage may be unavailable in a restricted profile.
  }
  const hasCache = cached?.revision === settings.revision && cached.query === query && Array.isArray(cached.items);
  if (hasCache && Date.now() - cached.time < 3600000) return cached.items;

  let items;
  try {
    const response = await fetch(searchUrl(query), {
      headers: settings.apiKey ? { "X-API-Key": settings.apiKey } : {},
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(12000)
    });
    if (response.status === 401 || response.status === 403) {
      throw new SearchError("Access denied by Wallhaven. Check your API key in Settings.");
    }
    if (response.status === 429) throw new SearchError("Wallhaven rate limit reached. Try again in a minute.");
    if (!response.ok) throw new Error(`Wallhaven returned ${response.status}`);
    const { data } = await response.json();
    items = data.filter(item =>
      settings.purity.includes(item.purity) && settings.categories.includes(item.category) && /^[a-z0-9]+$/.test(item.id) &&
      item.path?.startsWith("https://w.wallhaven.cc/")
    ).map(({ id, path }) => ({ id, path }));
  } catch (error) {
    if (hasCache && !(error instanceof SearchError)) return cached.items;
    throw error;
  }

  try {
    localStorage.setItem(cacheKey, JSON.stringify({ revision: settings.revision, query, time: Date.now(), items }));
  } catch {
    // The current tab can still use the downloaded list.
  }
  return items;
}

async function chooseWallpaper(excludedId) {
  const queries = [...new Set(settings.query.split(",").map(term => term.trim()).filter(Boolean))];
  if (!queries.length) queries.push("");
  const start = Math.floor(Math.random() * queries.length);
  for (let offset = 0; offset < queries.length; offset++) {
    const index = (start + offset) % queries.length;
    const items = await getWallpapers(queries[index], index);
    const choices = items.filter(item => item.id !== excludedId);
    if (choices.length) return choices[Math.floor(Math.random() * choices.length)];
  }
  throw new SearchError(currentId
    ? "No other wallpaper matches. Try broader filters in Settings."
    : "No wallpapers match. Try broader filters in Settings.");
}

function updateWallpaperContrast(image) {
  const root = document.documentElement;
  if (!image.naturalWidth || !image.naturalHeight) return;
  const frame = wallpaper.getBoundingClientRect();
  if (!frame.width || !frame.height) return;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext("2d");
  try {
    // Sample the actual viewport crop, including the dark bars in “Fit entire image”.
    const scale = settings.fit === "contain" ? Math.min : Math.max;
    const ratio = scale(frame.width / image.naturalWidth, frame.height / image.naturalHeight);
    const w = 32 * image.naturalWidth * ratio / frame.width;
    const h = 32 * image.naturalHeight * ratio / frame.height;
    ctx.fillStyle = "#192830";
    ctx.fillRect(0, 0, 32, 32);
    ctx.filter = getComputedStyle(wallpaper).filter;
    ctx.drawImage(image, (32 - w) / 2, (32 - h) / 2, w, h);
    const pixels = ctx.getImageData(0, 0, 32, 32).data;
    let bright = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const luma = 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
      if (luma >= 180) bright++;
    }
    root.toggleAttribute("data-bright-wallpaper", bright > 32 * 32 / 2);
  } catch {
    root.removeAttribute("data-bright-wallpaper");
  }
}

let contrastResizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(contrastResizeTimer);
  contrastResizeTimer = setTimeout(() => updateWallpaperContrast(wallpaper), 120);
});

async function displayWallpaper(item, blob) {
  const url = blob ? URL.createObjectURL(blob) : item.path;
  const nextImage = new Image();
  nextImage.src = url;
  try {
    await nextImage.decode();
  } catch (error) {
    if (blob) URL.revokeObjectURL(url);
    throw error;
  }
  const previous = wallpaper.src;
  wallpaper.style.objectFit = settings.fit;
  wallpaper.src = url;
  if (previous.startsWith("blob:")) URL.revokeObjectURL(previous);
  currentId = item.id;
  wallpaper.hidden = false;
  updateWallpaperContrast(nextImage);
  if (settings.sections.includes("widgets")) updateClockDepth(nextImage, item.id);
  source.href = `https://wallhaven.cc/w/${item.id}`;
  source.hidden = false;
  skip.hidden = false;
}

async function loadImage(item) {
  const cached = await readCachedImage(item);
  let blob = cached?.blob;
  try {
    if (!blob) {
      const response = await fetch(item.path, {
        credentials: "omit", signal: AbortSignal.timeout(20000)
      });
      if (!response.ok) throw new Error("Image unavailable");
      blob = await response.blob();
    }
    await displayWallpaper(item, blob);
    rememberImage(item, blob, settings.revision);
  } catch {
    // Direct image loading also works in profiles that restrict extension fetches.
    await displayWallpaper(item);
  }
}

async function showWallpaper(initial = false) {
  retry.hidden = true;
  skip.disabled = true;
  statusText.hidden = false;
  statusText.textContent = "Loading wallpaper…";
  try {
    if (initial) {
      const preview = await readCachedImage({ revision: settings.revision });
      if (preview) {
        try {
          await displayWallpaper(preview, preview.blob);
        } catch {
          // Ignore an unreadable preview and continue with the selected image.
        }
      }
    }
    const item = await chooseWallpaper(initial ? null : currentId);
    if (item.id !== currentId) await loadImage(item);
    statusText.hidden = true;
    skip.hidden = false;
  } catch (error) {
    statusText.textContent = error instanceof SearchError ? error.message : "Couldn’t load a Wallhaven wallpaper.";
    retry.hidden = Boolean(currentId);
  } finally {
    skip.disabled = false;
  }
}

retry.addEventListener("click", () => showWallpaper());
skip.addEventListener("click", () => showWallpaper());
async function initializeNewTab() {
  const settingsButton = document.querySelector("#settings");
  settingsButton.disabled = true;
  try {
    const stored = await browser.storage.local.get(settingsKey);
    let saved = stored[settingsKey];
    if (!saved) {
      try {
        saved = JSON.parse(localStorage.getItem(settingsKey));
      } catch {
        // No usable preferences from an earlier version.
      }
    }
    settings = { ...defaults, ...saved };
  } catch (error) {
    statusText.textContent = `Couldn’t read extension preferences. Reload the extension and open a new tab. (${error.message})`;
    return;
  }
  settingsButton.disabled = false;
  document.documentElement.dataset.theme = settings.theme;
  initializeHome();
  showWallpaper(true);
}

initializeNewTab();
