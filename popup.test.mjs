import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { badgeForStatus } from "./background.mjs";
import { buildCapturePayload, creditLabel } from "./popup.mjs";

test("every referenced popup element exists", () => {
  const html = readFileSync(new URL("./popup.html", import.meta.url), "utf8");
  const source = readFileSync(new URL("./popup.mjs", import.meta.url), "utf8");
  const ids = [...source.matchAll(/element\("([^"]+)"\)/g)].map(
    ([, id]) => id,
  );

  for (const id of new Set(ids)) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
});

test("uses routes published by the Capturewell API", () => {
  const source = readFileSync(new URL("./popup.mjs", import.meta.url), "utf8");

  assert.match(source, /api\("account"\)/);
  assert.match(source, /api\("screenshots\/estimate"/);
  assert.match(source, /api\("screenshots\/async"/);
  assert.match(source, /api\(`screenshots\/\$\{id\}`\)/);
});

test("formats the available credit balance from the account response", () => {
  assert.equal(
    creditLabel({ credits: { total_available: 135 } }),
    "135 credits available",
  );
  assert.equal(
    creditLabel({ credits: { total_available: 1 } }),
    "1 credit available",
  );
  assert.equal(creditLabel({}), "");
});

test("maps capture states to toolbar badges", () => {
  assert.deepEqual(badgeForStatus("queued"), {
    text: "1",
    color: "#005AFF",
  });
  assert.deepEqual(badgeForStatus("processing"), {
    text: "1",
    color: "#005AFF",
  });
  assert.deepEqual(badgeForStatus("completed"), {
    text: "✓",
    color: "#16A34A",
  });
  assert.deepEqual(badgeForStatus("failed"), {
    text: "!",
    color: "#B42318",
  });
});

test("clearing a result stops local and background tracking", () => {
  const source = readFileSync(new URL("./popup.mjs", import.meta.url), "utf8");

  assert.match(
    source,
    /async function clearResult\(\)[\s\S]*pollingCaptureId = undefined;[\s\S]*remove\("lastCapture"\)/,
  );
});

test("settings manages the token and removed capture options stay removed", () => {
  const popup = readFileSync(new URL("./popup.html", import.meta.url), "utf8");
  const settings = readFileSync(new URL("./settings.html", import.meta.url), "utf8");
  const source = readFileSync(new URL("./settings.mjs", import.meta.url), "utf8");
  const manifest = JSON.parse(
    readFileSync(new URL("./manifest.json", import.meta.url), "utf8"),
  );

  assert.doesNotMatch(popup, /id="(?:forget-token|webhook|delivery-url)"/);
  assert.match(popup, /href="settings.html"/);
  for (const [, id] of source.matchAll(/getElementById\("([^"]+)"\)/g)) {
    assert.match(settings, new RegExp(`id="${id}"`), id);
  }
  assert.match(source, /remove\(\["connection", "lastCapture"\]\)/);
  assert.match(source, /set\(\{ connection: \{ token: value \} \}\)/);
  assert.match(source, /fetch\(ACCOUNT_ENDPOINT/);
  assert.match(source, /startsWith\("cw_"\)/);
  assert.equal(manifest.options_ui.page, "settings.html");
});

test("shares one runtime and manifest across Chrome and Firefox", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("./manifest.json", import.meta.url), "utf8"),
  );

  assert.deepEqual(manifest.background, {
    scripts: ["background.mjs"],
    service_worker: "background.mjs",
    type: "module",
  });
  assert.equal(manifest.minimum_chrome_version, "121");
  assert.equal(manifest.browser_specific_settings.gecko.id, "capturewell@capturewell.app");
  assert.equal(manifest.browser_specific_settings.gecko.strict_min_version, "140.0");

  for (const file of ["background.mjs", "popup.mjs", "settings.mjs"]) {
    const source = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
    assert.match(source, /globalThis\.browser \?\? globalThis\.chrome/, file);
    assert.doesNotMatch(
      source,
      /\b(?:browser|chrome)\.(?:action|alarms|runtime|storage|tabs)\b/,
      file,
    );
  }
});

test("deployment rejects versions unsupported by the browser stores", () => {
  const result = spawnSync(
    "bash",
    [new URL("./build.sh", import.meta.url).pathname, "1.02.3"],
    { encoding: "utf8" },
  );

  assert.equal(result.status, 2);
  assert.match(result.stderr, /Version must be/);
});

test("builds image options and strips PDF-incompatible fields", () => {
  const values = {
    format: "webp",
    preset: "custom",
    viewportWidth: "1200",
    viewportHeight: "700",
    quality: "88",
    density: "2",
    delay: "250",
    timeout: "45000",
    waitUntil: "networkidle0",
    waitSelector: " #ready ",
    watermarkId: "01WATERMARK",
    recipeId: "01RECIPE",
    fullPage: true,
    darkMode: true,
    reducedMotion: false,
    removeBranding: true,
  };
  const image = buildCapturePayload(values, "https://example.com");

  assert.deepEqual(image, {
    url: "https://example.com",
    format: "webp",
    preset: "desktop",
    delay_ms: 250,
    timeout_ms: 45000,
    wait_until: "networkidle0",
    dark_mode: true,
    reduced_motion: false,
    viewport: { width: 1200, height: 700 },
    full_page: true,
    device_scale_factor: 2,
    quality: 88,
    wait_for_selector: "#ready",
    remove_branding: true,
    watermark_id: "01WATERMARK",
    recipe_id: "01RECIPE",
  });

  const pdf = buildCapturePayload({ ...values, format: "pdf" }, "https://example.com");

  for (const prohibited of [
    "full_page",
    "device_scale_factor",
    "quality",
    "watermark_id",
  ]) {
    assert.equal(prohibited in pdf, false);
  }
});
