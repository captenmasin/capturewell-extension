const API_ENDPOINT = "https://api.capturewell.app/v1";
const POLL_ALARM = "capturewell-poll";
const TERMINAL_STATUSES = new Set(["completed", "failed"]);
let checkRequest = 0;

export function badgeForStatus(status) {
  if (status === "completed") {
    return { text: "✓", color: "#16A34A" };
  }

  if (status === "failed") {
    return { text: "!", color: "#B42318" };
  }

  return { text: "1", color: "#005AFF" };
}

async function setBadge(status) {
  const badge = badgeForStatus(status);

  await Promise.all([
    chrome.action.setBadgeText({ text: badge.text }),
    chrome.action.setBadgeBackgroundColor({ color: badge.color }),
  ]);
}

async function schedulePoll() {
  await chrome.alarms.create(POLL_ALARM, { delayInMinutes: 0.5 });
}

async function checkCapture() {
  const request = ++checkRequest;
  const { connection, lastCapture } = await chrome.storage.local.get([
    "connection",
    "lastCapture",
  ]);

  if (!connection?.token || !lastCapture?.id) {
    await Promise.all([
      chrome.alarms.clear(POLL_ALARM),
      chrome.action.setBadgeText({ text: "" }),
    ]);
    return;
  }

  await setBadge("queued");

  let response;

  try {
    response = await fetch(
      `${API_ENDPOINT}/screenshots/${encodeURIComponent(lastCapture.id)}`,
      {
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${connection.token}`,
        },
        credentials: "omit",
        cache: "no-store",
      },
    );
  } catch {
    if (request === checkRequest) {
      await schedulePoll();
    }
    return;
  }

  if (request !== checkRequest) {
    return;
  }

  if (!response.ok) {
    if ([401, 403, 404].includes(response.status)) {
      await setBadge("failed");
      await chrome.alarms.clear(POLL_ALARM);
    } else {
      await schedulePoll();
    }
    return;
  }

  let capture;

  try {
    capture = await response.json();
  } catch {
    if (request === checkRequest) {
      await schedulePoll();
    }
    return;
  }

  if (request !== checkRequest) {
    return;
  }

  await setBadge(capture.status);

  if (TERMINAL_STATUSES.has(capture.status)) {
    await chrome.alarms.clear(POLL_ALARM);
  } else {
    await schedulePoll();
  }
}

if (globalThis.chrome?.alarms) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (
      area === "local" &&
      ("connection" in changes || "lastCapture" in changes)
    ) {
      void checkCapture();
    }
  });

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === POLL_ALARM) {
      void checkCapture();
    }
  });

  chrome.runtime.onInstalled.addListener(() => void checkCapture());
  chrome.runtime.onStartup.addListener(() => void checkCapture());
}
