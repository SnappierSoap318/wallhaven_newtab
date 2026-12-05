const home = document.querySelector("#home");
function initializeHome() {
  for (const id of ["widgets", "shortcuts", "stories"]) {
    if (settings.sections.includes(id)) {
      document.getElementById(id).hidden = false;
      home.hidden = false;
    }
  }
  if (settings.sections.includes("widgets")) initializeWidgets();
  if (settings.sections.includes("shortcuts")) loadShortcuts();
  if (settings.sections.includes("stories")) loadStories();
}

function initializeWidgets() {
  initializeClockEditor();
  const clock = document.querySelector("#clock");
  const dateLine = document.querySelector("#clock-date");
  const dateFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });
  const format = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
  const tick = () => {
    const now = new Date();
    const time = format.formatToParts(now).filter(part => part.type !== "dayPeriod")
      .map(part => part.value).join("").trim();
    dateLine.textContent = dateFormat.format(now);
    clock.setAttribute("aria-label", format.format(now));
    if (clock.textContent === time) return;
    clock.textContent = time;
    alignSubjectMask();
  };
  tick();
  document.fonts.ready.then(alignSubjectMask);
  setInterval(tick, 15000);
  document.querySelector("#search-form").addEventListener("submit", async event => {
    event.preventDefault();
    const field = event.currentTarget.elements.terms;
    const query = field.value.trim();
    if (!query) return;
    try {
      const tab = await browser.tabs.getCurrent();
      await browser.search.search({ query, tabId: tab.id });
    } catch {
      field.setCustomValidity("Search is unavailable. Open Settings and apply to check permissions.");
      field.reportValidity();
      field.setCustomValidity("");
    }
  });
}

function renderLinks(container, items, limit, emptyMessage) {
  for (const item of items) {
    let url;
    try {
      url = new URL(item.url);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") continue;
    const link = document.createElement("a");
    link.href = url.href;
    link.textContent = item.title || url.hostname;
    container.append(link);
    if (container.childElementCount >= limit) break;
  }
  if (!container.childElementCount) container.textContent = emptyMessage;
}

async function loadStories() {
  const container = document.querySelector("#story-links");
  const key = "bbc-headlines-v1";
  let cached;
  try {
    cached = JSON.parse(localStorage.getItem(key));
  } catch { /* The feed can still be loaded without a cache. */ }
  let items = cached?.items;
  if (!items?.length || Date.now() - cached.time > 1800000) {
    container.textContent = "Loading headlines…";
    try {
      const response = await fetch("https://feeds.bbci.co.uk/news/rss.xml", {
        credentials: "omit", signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) throw new Error("Feed unavailable");
      const feed = new DOMParser().parseFromString(await response.text(), "application/xml");
      const headlines = Array.from(feed.querySelectorAll("item")).slice(0, 6).map(item => ({
        title: item.querySelector("title")?.textContent,
        url: item.querySelector("link")?.textContent
      }));
      if (!headlines.length) throw new Error("Empty feed");
      items = headlines;
      localStorage.setItem(key, JSON.stringify({ time: Date.now(), items }));
    } catch {
      if (!items?.length) {
        container.textContent = "BBC headlines are currently unavailable.";
        return;
      }
    }
    container.textContent = "";
  }
  renderLinks(container, items, 6, "No headlines available.");
}
