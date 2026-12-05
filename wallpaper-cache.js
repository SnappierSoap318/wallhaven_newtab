// Keep at most eight 8 MiB images. Larger wallpapers still display normally.
const maxImages = 8;
const maxImageBytes = 8 * 1024 * 1024;
const imageDatabase = new Promise(resolve => {
  try {
    const request = indexedDB.open("wallhaven-images", 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore("images", { keyPath: "path" });
      store.createIndex("used", "used");
      store.createIndex("preview", ["revision", "used"]);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => resolve(null);
  } catch {
    resolve(null);
  }
});

async function readCachedImage({ path, revision }) {
  try {
    const db = await imageDatabase;
    if (!db) return null;
    const store = db.transaction("images").objectStore("images");
    const request = path ? store.get(path) : store.index("preview").openCursor(
      IDBKeyRange.bound([revision, 0], [revision, Number.MAX_SAFE_INTEGER]), "prev"
    );
    return await new Promise(resolve => {
      request.onsuccess = () => resolve(path ? request.result : request.result?.value);
      request.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function rememberImage(item, blob, revision) {
  if (!blob || blob.size > maxImageBytes) return;
  try {
    const db = await imageDatabase;
    if (!db) return;
    const store = db.transaction("images", "readwrite").objectStore("images");
    store.put({ ...item, blob, revision, used: Date.now() });
    const keys = store.index("used").getAllKeys();
    keys.onsuccess = () => {
      for (const key of keys.result.slice(0, Math.max(0, keys.result.length - maxImages))) {
        store.delete(key);
      }
    };
  } catch {
    // Storage is optional; the decoded wallpaper is already visible.
  }
}
