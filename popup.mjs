const DEFAULT_ENDPOINT = "https://api.capturewell.app/v1";
const LOSSY_FORMATS = new Set(["jpeg", "webp", "avif"]);
const TERMINAL_STATUSES = new Set(["completed", "failed"]);
const number = new Intl.NumberFormat();
const webext = globalThis.browser ?? globalThis.chrome;

let connection;
let currentTab;
let estimateRequest = 0;
let estimateTimer;
let pollingCaptureId;

export function buildCapturePayload(values, url) {
  const isPdf = values.format === "pdf";
  const payload = {
    url,
    format: values.format,
    preset: values.preset === "custom" ? "desktop" : values.preset,
    delay_ms: Number(values.delay),
    timeout_ms: Number(values.timeout),
    wait_until: values.waitUntil,
    dark_mode: values.darkMode,
    reduced_motion: values.reducedMotion,
  };

  if (values.preset === "custom") {
    payload.viewport = {
      width: Number(values.viewportWidth),
      height: Number(values.viewportHeight),
    };
  }

  if (!isPdf) {
    payload.full_page = values.fullPage;

    if (values.density !== "preset") {
      payload.device_scale_factor = Number(values.density);
    }

    if (LOSSY_FORMATS.has(values.format)) {
      payload.quality = Number(values.quality);
    }
  }

  if (values.waitSelector.trim()) {
    payload.wait_for_selector = values.waitSelector.trim();
  }

  if (values.removeBranding) {
    payload.remove_branding = true;
  }

  if (!isPdf && values.removeBranding && values.watermarkId) {
    payload.watermark_id = values.watermarkId;
  }

  if (values.recipeId) {
    payload.recipe_id = values.recipeId;
  }

  return payload;
}

export function creditLabel(account) {
  const credits = account?.credits?.total_available;

  if (!Number.isFinite(credits)) {
    return "";
  }

  return `${number.format(credits)} ${credits === 1 ? "credit" : "credits"} available`;
}

function element(id) {
  return document.getElementById(id);
}

function setLoading(button, loading) {
  button.disabled = loading;
  button.dataset.loading = String(loading);
}

function setMessage(id, message, error = false) {
  const target = element(id);
  target.textContent = message;
  target.classList.toggle("error", error);
}

function apiUrl(path) {
  const base = new URL(`${DEFAULT_ENDPOINT}/`);
  const url = new URL(path, base);

  if (url.origin !== base.origin) {
    throw new Error("The API returned an unexpected URL.");
  }

  return url;
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  headers.set("Authorization", `Bearer ${connection.token}`);

  if (options.body) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(apiUrl(path), {
    ...options,
    headers,
    credentials: "omit",
    cache: "no-store",
  });
  const text = await response.text();
  let data = null;

  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    throw new Error(
      data?.error?.message ??
        data?.message ??
        `Capturewell returned HTTP ${response.status}.`,
    );
  }

  return data;
}

async function readCollection(resource) {
  const items = [];
  let next = resource;

  while (next) {
    const page = await api(next);
    items.push(...(page?.data ?? []));
    next = page?.next_page_url ?? null;
  }

  return items;
}

function fillSelect(id, placeholder, items) {
  const select = element(id);
  select.replaceChildren(new Option(placeholder, ""));

  for (const item of items) {
    select.add(new Option(item.name, item.id));
  }
}

async function loadResources() {
  const [recipes, watermarks] = await Promise.allSettled([
    readCollection("recipes"),
    readCollection("watermarks"),
  ]);

  fillSelect(
    "recipe",
    "No recipe",
    recipes.status === "fulfilled" ? recipes.value : [],
  );
  fillSelect(
    "watermark",
    "No custom watermark",
    watermarks.status === "fulfilled" ? watermarks.value : [],
  );
  updateOptionVisibility();
}

async function loadAccount() {
  setMessage("credit-balance", creditLabel(await api("account")));
}

function showSetup(error = "") {
  element("capture-view").hidden = true;
  element("setup-view").hidden = false;
  setMessage("setup-status", error, Boolean(error));
}

function showCapture() {
  element("setup-view").hidden = true;
  element("capture-view").hidden = false;
}

function updateCurrentTab() {
  const url = currentTab?.url ?? "";
  const isPublicPage = /^https?:\/\//i.test(url);

  element("tab-url").textContent = url || "No page URL available";
  element("capture-button").disabled = !isPublicPage;

  if (!isPublicPage) {
    setMessage(
      "capture-status",
      "Open a public HTTP or HTTPS page before capturing.",
      true,
    );
  }
}

function updateOptionVisibility() {
  const format = element("format").value;
  const isPdf = format === "pdf";
  const customViewport = element("preset").value === "custom";
  const removeBranding = element("remove-branding").checked;
  const watermark = element("watermark");

  element("custom-viewport").hidden = !customViewport;
  element("quality-field").hidden = !LOSSY_FORMATS.has(format);
  element("density-field").hidden = isPdf;
  element("full-page").disabled = isPdf;
  element("watermark-field").hidden = isPdf;
  watermark.disabled =
    isPdf || !removeBranding || watermark.options.length === 1;
}

function captureValues() {
  return {
    format: element("format").value,
    preset: element("preset").value,
    viewportWidth: element("viewport-width").value,
    viewportHeight: element("viewport-height").value,
    quality: element("quality").value,
    density: element("density").value,
    delay: element("delay").value,
    timeout: element("timeout").value,
    waitUntil: element("wait-until").value,
    waitSelector: element("wait-selector").value,
    watermarkId: element("watermark").value,
    recipeId: element("recipe").value,
    fullPage: element("full-page").checked,
    darkMode: element("dark-mode").checked,
    reducedMotion: element("reduced-motion").checked,
    removeBranding: element("remove-branding").checked,
  };
}

async function updateEstimate() {
  const request = ++estimateRequest;
  const form = element("capture-form");

  if (
    !connection ||
    !/^https?:\/\//i.test(currentTab?.url ?? "") ||
    !form.checkValidity()
  ) {
    setMessage("credit-estimate", "");
    return;
  }

  setMessage("credit-estimate", "Estimating credit usage…");

  try {
    const estimate = await api("screenshots/estimate", {
      method: "POST",
      body: JSON.stringify(
        buildCapturePayload(captureValues(), currentTab.url),
      ),
    });

    if (request === estimateRequest) {
      setMessage(
        "credit-estimate",
        `Estimated usage: ${number.format(estimate.credits)} ${estimate.credits === 1 ? "credit" : "credits"}`,
      );
    }
  } catch (error) {
    if (request === estimateRequest) {
      setMessage("credit-estimate", error.message, true);
    }
  }
}

function safeLink(target, value) {
  if (value && /^https?:\/\//i.test(value)) {
    target.href = value;
    return true;
  }

  target.removeAttribute("href");
  return false;
}

function renderCapture(capture) {
  const result = element("result");
  const image = element("result-image");
  const actions = element("result-actions");
  const status = capture.status[0].toUpperCase() + capture.status.slice(1);
  const metadata = capture.metadata;
  const details = [];

  result.hidden = false;
  element("result-status").textContent = status;
  element("result-credits").textContent =
    capture.credits_used > 0
      ? `${number.format(capture.credits_used)} ${capture.credits_used === 1 ? "credit" : "credits"}`
      : "";

  if (metadata?.format) {
    details.push(metadata.format.toUpperCase());
  }

  if (metadata?.width && metadata?.height) {
    details.push(`${number.format(metadata.width)}×${number.format(metadata.height)}`);
  }

  element("result-meta").textContent =
    details.join(" · ") ||
    (TERMINAL_STATUSES.has(capture.status)
      ? ""
      : "Your capture is being prepared.");
  element("result-error").textContent = capture.error?.message ?? "";

  if (capture.image_url) {
    image.src = capture.image_url;
    image.alt = `Capture of ${capture.target_url}`;
    image.hidden = false;
  } else {
    image.removeAttribute("src");
    image.hidden = true;
  }

  const hasOpen = safeLink(element("open-result"), capture.file_url);
  const hasDownload = safeLink(
    element("download-result"),
    capture.download_url,
  );
  actions.hidden = !hasOpen && !hasDownload;
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function pollCapture(id) {
  pollingCaptureId = id;
  let wait = 1000;

  while (pollingCaptureId === id) {
    await delay(wait);

    if (pollingCaptureId !== id) {
      return;
    }

    const capture = await api(`screenshots/${id}`);

    if (pollingCaptureId !== id) {
      return;
    }

    renderCapture(capture);

    if (TERMINAL_STATUSES.has(capture.status)) {
      pollingCaptureId = undefined;
      return;
    }

    wait = Math.min(Math.round(wait * 1.6), 5000);
  }
}

async function clearResult() {
  pollingCaptureId = undefined;
  element("result").hidden = true;
  element("result-image").removeAttribute("src");
  setMessage("capture-status", "");
  await webext.storage.local.remove("lastCapture");
}

async function resumeLastCapture(lastCapture) {
  if (!lastCapture) {
    return;
  }

  try {
    const capture = await api(`screenshots/${lastCapture.id}`);
    renderCapture(capture);

    if (!TERMINAL_STATUSES.has(capture.status)) {
      void pollCapture(capture.id).catch((error) => {
        setMessage("capture-status", error.message, true);
      });
    }
  } catch {
    await webext.storage.local.remove("lastCapture");
  }
}

async function connect(event) {
  event.preventDefault();
  const form = event.currentTarget;

  if (!form.reportValidity()) {
    return;
  }

  const button = element("connect-button");
  const candidate = { token: element("token").value.trim() };

  if (!candidate.token.startsWith("cw_")) {
    setMessage("setup-status", "Enter a Capturewell token beginning with cw_.", true);
    return;
  }

  setLoading(button, true);
  setMessage("setup-status", "");

  try {
    connection = candidate;
    await loadAccount();
    await webext.storage.local.set({ connection });
    showCapture();
    void loadResources();
    void updateEstimate();
  } catch (error) {
    setMessage("setup-status", error.message, true);
  } finally {
    setLoading(button, false);
  }
}

async function captureCurrentPage(event) {
  event.preventDefault();
  const form = event.currentTarget;

  if (!form.reportValidity() || !/^https?:\/\//i.test(currentTab?.url ?? "")) {
    return;
  }

  const button = element("capture-button");
  setLoading(button, true);
  setMessage("capture-status", "Submitting capture…");

  try {
    const capture = await api("screenshots/async", {
      method: "POST",
      body: JSON.stringify(
        buildCapturePayload(captureValues(), currentTab.url),
      ),
    });
    void loadAccount().catch(() => {});
    await webext.storage.local.set({
      lastCapture: { id: capture.id },
    });
    renderCapture(capture);
    setMessage("capture-status", "Capture queued.");
    void pollCapture(capture.id).catch((error) => {
      setMessage("capture-status", error.message, true);
    });
  } catch (error) {
    setMessage("capture-status", error.message, true);
  } finally {
    setLoading(button, false);
  }
}

async function boot() {
  element("setup-form").addEventListener("submit", connect);
  element("capture-form").addEventListener("submit", captureCurrentPage);
  element("capture-form").addEventListener("input", () => {
    clearTimeout(estimateTimer);
    estimateTimer = setTimeout(updateEstimate, 250);
  });
  element("format").addEventListener("change", updateOptionVisibility);
  element("preset").addEventListener("change", updateOptionVisibility);
  element("remove-branding").addEventListener(
    "change",
    updateOptionVisibility,
  );
  element("clear-result").addEventListener("click", clearResult);
  [currentTab] = await webext.tabs.query({
    active: true,
    currentWindow: true,
  });
  updateCurrentTab();
  updateOptionVisibility();

  const stored = await webext.storage.local.get(["connection", "lastCapture"]);

  if (!stored.connection) {
    showSetup();
    return;
  }

  connection = stored.connection;
  element("token").value = connection.token;

  try {
    await loadAccount();
    showCapture();
    void loadResources();
    void updateEstimate();
    void resumeLastCapture(stored.lastCapture);
  } catch (error) {
    showSetup(error.message);
  }
}

if (typeof document !== "undefined" && webext?.tabs?.query) {
  void boot();
}
