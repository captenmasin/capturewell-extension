import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { badgeForStatus } from "./background.mjs";
import { buildCapturePayload } from "./popup.mjs";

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

  assert.doesNotMatch(source, /api\("account"\)/);
  assert.match(source, /api\("screenshots"\)/);
  assert.match(source, /api\("screenshots\/estimate"/);
  assert.match(source, /api\("screenshots\/async"/);
  assert.match(source, /api\(`screenshots\/\$\{id\}`\)/);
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
    deliveryUrl: " https://storage.example.com/file ",
    watermarkId: "01WATERMARK",
    recipeId: "01RECIPE",
    fullPage: true,
    darkMode: true,
    reducedMotion: false,
    removeBranding: true,
    webhook: true,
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
    webhook: true,
    delivery_url: "https://storage.example.com/file",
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
