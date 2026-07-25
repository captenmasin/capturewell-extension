const ACCOUNT_ENDPOINT = "https://api.capturewell.app/v1/account";
const webext = globalThis.browser ?? globalThis.chrome;
const description = document.getElementById("token-description");
const forgetButton = document.getElementById("forget-token");
const form = document.getElementById("token-form");
const tokenInput = document.getElementById("settings-token");
const saveButton = document.getElementById("save-token");
const status = document.getElementById("settings-status");

function showConnection(connected) {
  forgetButton.hidden = !connected;
  form.hidden = connected;
  description.textContent = connected
    ? "An API token is saved in this browser."
    : "Add a Capturewell API token to connect this browser.";

  if (!connected) {
    tokenInput.focus();
  }
}

function setStatus(message, error = false) {
  status.textContent = message;
  status.classList.toggle("error", error);
}

forgetButton.addEventListener("click", async () => {
  forgetButton.disabled = true;
  setStatus("");

  try {
    await webext.storage.local.remove(["connection", "lastCapture"]);
    tokenInput.value = "";
    showConnection(false);
    setStatus("API token forgotten.");
  } catch {
    setStatus("Could not forget the API token. Try again.", true);
  } finally {
    forgetButton.disabled = false;
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  if (!form.reportValidity()) {
    return;
  }

  const value = tokenInput.value.trim();

  if (!value.startsWith("cw_")) {
    setStatus("Enter a Capturewell token beginning with cw_.", true);
    return;
  }

  saveButton.disabled = true;
  saveButton.dataset.loading = "true";
  setStatus("");

  try {
    const response = await fetch(ACCOUNT_ENDPOINT, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${value}`,
      },
      credentials: "omit",
      cache: "no-store",
    });
    const data = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(
        data?.error?.message ??
          data?.message ??
          `Capturewell returned HTTP ${response.status}.`,
      );
    }

    await webext.storage.local.set({ connection: { token: value } });
    tokenInput.value = "";
    showConnection(true);
    setStatus("API token saved.");
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    saveButton.disabled = false;
    saveButton.dataset.loading = "false";
  }
});

const { connection } = await webext.storage.local.get("connection");
showConnection(Boolean(connection?.token));
