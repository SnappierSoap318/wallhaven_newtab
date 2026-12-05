const clockStyleKey = "clock-appearance";
const clockControls = document.querySelector("#clock-controls");
const clockEditor = document.querySelector("#clock-editor");
const sliders = [...clockControls.querySelectorAll('input[type="range"]')];
let savedClockStyle;

function selectedClockStyle() {
  const style = Object.fromEntries(sliders.map(input => [input.name, input.valueAsNumber]));
  style.showDate = clockControls.elements.showDate.checked;
  return style;
}

function previewClockStyle() {
  const style = selectedClockStyle();
  const css = document.documentElement.style;
  css.setProperty("--clock-scale", style.size / 100);
  css.setProperty("--clock-x", `${style.horizontal}%`);
  css.setProperty("--clock-top", `${style.topOffset}vh`);
  css.setProperty("--clock-opacity", style.opacity / 100);
  document.querySelector("#clock-date").hidden = !style.showDate;
  alignSubjectMask();
}

function restoreClockStyle(style = {}) {
  for (const input of sliders) input.value = style[input.name] ?? input.defaultValue;
  clockControls.elements.showDate.checked = style.showDate ?? true;
  previewClockStyle();
}

async function initializeClockEditor() {
  const toggle = document.querySelector("#edit-clock");
  try {
    savedClockStyle = (await browser.storage.local.get(clockStyleKey))[clockStyleKey];
  } catch { /* The editor can still preview changes when storage is unavailable. */ }
  restoreClockStyle(savedClockStyle);
  toggle.hidden = false;
  toggle.onclick = () => {
    document.querySelector("#clock-editor-error").textContent = "";
    clockEditor.showModal();
  };
}

clockControls.oninput = previewClockStyle;
clockControls.onreset = event => {
  event.preventDefault();
  restoreClockStyle();
};
document.querySelector("#cancel-clock").onclick = () => clockEditor.close();
clockEditor.onclose = () => restoreClockStyle(savedClockStyle);
clockControls.onsubmit = async event => {
  event.preventDefault();
  const style = selectedClockStyle();
  const save = clockControls.querySelector('[type="submit"]');
  save.disabled = true;
  try {
    await browser.storage.local.set({ [clockStyleKey]: style });
    savedClockStyle = style;
    clockEditor.close();
  } catch (error) {
    document.querySelector("#clock-editor-error").textContent = `Couldn't save the clock: ${error.message}`;
  } finally {
    save.disabled = false;
  }
};
