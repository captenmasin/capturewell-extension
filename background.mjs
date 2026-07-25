const API_ENDPOINT = "https://api.capturewell.app/v1";
const POLL_ALARM = "capturewell-poll";
const TERMINAL_STATUSES = new Set(["completed", "failed"]);
const webext = globalThis.browser ?? globalThis.chrome;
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
    webext.action.setBadgeText({ text: badge.text }),
    webext.action.setBadgeBackgroundColor({ color: badge.color }),
  ]);
}

async function schedulePoll() {
  await webext.alarms.create(POLL_ALARM, { delayInMinutes: 0.5 });
}

async function checkCapture() {
  const request = ++checkRequest;
  const { connection, lastCapture } = await webext.storage.local.get([
    "connection",
    "lastCapture",
  ]);

  if (!connection?.token || !lastCapture?.id) {
    await Promise.all([
      webext.alarms.clear(POLL_ALARM),
      webext.action.setBadgeText({ text: "" }),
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
      await webext.alarms.clear(POLL_ALARM);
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
    await webext.alarms.clear(POLL_ALARM);
  } else {
    await schedulePoll();
  }
}

if (webext?.alarms) {
  webext.storage.onChanged.addListener((changes, area) => {
    if (
      area === "local" &&
      ("connection" in changes || "lastCapture" in changes)
    ) {
      void checkCapture();
    }
  });

  webext.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === POLL_ALARM) {
      void checkCapture();
    }
  });

  webext.runtime.onInstalled.addListener(() => void checkCapture());
  webext.runtime.onStartup.addListener(() => void checkCapture());
}
