const starters = [
  { title: "Wallhaven", url: "https://wallhaven.cc/", icon: "wallhaven.ico" },
  { title: "Wikipedia", url: "https://www.wikipedia.org/", icon: "icons/wikipedia.ico" },
  { title: "Firefox Support", url: "https://support.mozilla.org/", icon: "icons/firefox-support.ico" }
];
const shortcutKey = "quick-access";
const addShortcut = document.querySelector("#add-shortcut");
const shortcutDialog = document.querySelector("#shortcut-dialog");
const shortcutForm = document.querySelector("#shortcut-form");
const shortcutError = document.querySelector("#shortcut-error");
const removeShortcut = document.querySelector("#remove-shortcut");
let suggestions = starters;
let shortcutState = { saved: [], hidden: [] };
let editingSite;
let suggestionRequest = 0;

function websiteUrl(address) {
  const url = new URL(address);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("Enter an HTTP or HTTPS website address without credentials.");
  }
  return url;
}

function shortcutTile(site) {
  const url = websiteUrl(site.url);
  const tile = document.createElement("div");
  tile.className = "shortcut-tile";
  const link = document.createElement("a");
  link.href = url.href;
  const label = document.createElement("span");
  label.className = "shortcut-label";
  label.textContent = site.title || url.hostname;
  link.title = `${label.textContent} — ${url.hostname}`;
  const icon = document.createElement("span");
  icon.className = "shortcut-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = url.hostname.replace(/^www\./i, "").charAt(0).toUpperCase();

  const image = new Image();
  image.alt = "";
  image.referrerPolicy = "no-referrer";
  const bundled = starters.find(entry => new URL(entry.url).hostname === url.hostname);
  const siteIcon = new URL("/favicon.ico", url.origin).href;
  image.onload = () => icon.replaceChildren(image);
  image.onerror = () => {
    if (image.src !== siteIcon) image.src = siteIcon;
  };
  image.src = bundled?.icon || site.favicon || siteIcon;
  link.append(icon, label);
  const manage = document.createElement("button");
  manage.type = "button";
  manage.className = "manage-shortcut";
  manage.textContent = "⋯";
  manage.title = `Manage ${label.textContent}${site.pinned ? " (pinned)" : ""}`;
  manage.setAttribute("aria-label", manage.title);
  manage.onclick = () => openShortcut(site);
  if (site.pinned) tile.classList.add("pinned");
  tile.append(link, manage);
  return tile;
}

function renderShortcuts() {
  const { saved, hidden } = shortcutState;
  const savedUrls = new Set(saved.map(site => site.url));
  const extra = suggestions.filter(site => !savedUrls.has(site.url) && !hidden.includes(site.url));
  const sites = [...saved.filter(site => site.pinned), ...saved.filter(site => !site.pinned),
    ...extra.slice(0, Math.max(0, 8 - saved.length))];
  document.querySelector("#site-links").replaceChildren(...sites.map(shortcutTile), addShortcut);
}

async function loadShortcuts() {
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[shortcutKey]) {
      shortcutState = changes[shortcutKey].newValue || { saved: [], hidden: [] };
      renderShortcuts();
    }
  });
  const stored = await browser.storage.local.get(shortcutKey);
  shortcutState = stored[shortcutKey] || shortcutState;
  renderShortcuts();
  window.addEventListener("focus", refreshSuggestions);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refreshSuggestions();
  });
  await refreshSuggestions();
}

async function refreshSuggestions() {
  const request = ++suggestionRequest;
  const valid = [];
  for (const source of [{ includePinned: true }, { newtab: true }]) {
    try {
      const sites = await browser.topSites.get({ limit: 24, includeFavicon: true, ...source });
      if (request !== suggestionRequest) return;
      for (const site of sites) {
        try {
          const url = websiteUrl(site.url).href;
          if (!valid.some(entry => entry.url === url)) valid.push({ ...site, url });
        } catch { /* Ignore missing or non-web tiles from Firefox. */ }
      }
    } catch { /* Try the other Firefox list even when one source is unavailable. */ }
  }
  if (request !== suggestionRequest) return;
  suggestions = valid.length ? valid : starters;
  renderShortcuts();
}

function openShortcut(site) {
  editingSite = site;
  document.querySelector("#shortcut-heading").textContent = site ? "Manage shortcut" : "Add shortcut";
  shortcutForm.elements.label.value = site?.title || "";
  shortcutForm.elements.address.value = site?.url || "";
  shortcutForm.elements.pinned.checked = site ? Boolean(site.pinned) : true;
  removeShortcut.hidden = !site;
  shortcutError.textContent = "";
  shortcutDialog.showModal();
}

async function commitShortcut(replacement) {
  const original = editingSite?.url;
  try {
    await navigator.locks.request(shortcutKey, async () => {
      const stored = await browser.storage.local.get(shortcutKey);
      const state = stored[shortcutKey] || { saved: [], hidden: [] };
      if (replacement && replacement.url !== original && state.saved.some(site => site.url === replacement.url)) {
        throw new Error("That shortcut is already saved.");
      }
      const index = state.saved.findIndex(site => site.url === original);
      if (index >= 0) state.saved.splice(index, 1);
      const hidden = new Set(state.hidden);
      if (original && original !== replacement?.url) hidden.add(original);
      if (replacement) {
        hidden.delete(replacement.url);
        state.saved.splice(index >= 0 ? index : state.saved.length, 0, replacement);
      }
      const next = { saved: state.saved, hidden: [...hidden] };
      await browser.storage.local.set({ [shortcutKey]: next });
      shortcutState = next;
      renderShortcuts();
    });
    shortcutDialog.close();
    addShortcut.focus();
  } catch (error) {
    shortcutError.textContent = error.message;
  }
}

addShortcut.onclick = () => openShortcut(null);
document.querySelector("#cancel-shortcut").onclick = () => shortcutDialog.close();
removeShortcut.onclick = () => commitShortcut(null);
shortcutForm.onsubmit = event => {
  event.preventDefault();
  const address = shortcutForm.elements.address.value.trim();
  try {
    const url = websiteUrl(/^[a-z][\w+.-]*:/i.test(address) ? address : `https://${address}`);
    commitShortcut({
      url: url.href, title: shortcutForm.elements.label.value.trim() || url.hostname,
      pinned: shortcutForm.elements.pinned.checked,
      favicon: editingSite?.url === url.href ? editingSite.favicon : undefined
    });
  } catch {
    shortcutError.textContent = "Enter a valid HTTP or HTTPS website address.";
  }
};
