#!/usr/bin/env bash
set -euo pipefail

source_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
dist_dir="$source_dir/dist"
manifest="$source_dir/manifest.json"
files=(
  background.mjs
  popup.html
  popup.css
  popup.mjs
  settings.html
  settings.mjs
  capturewell-logo.svg
  capturewell-icon-16.png
  capturewell-icon-32.png
  capturewell-icon-48.png
  capturewell-icon-128.png
)

if (( $# > 1 )); then
  printf 'Usage: %s [version]\n' "$0" >&2
  exit 2
fi

version=${1:-$(node -e 'console.log(JSON.parse(require("node:fs").readFileSync(process.argv[1])).version)' "$manifest")}
node - "$version" <<'NODE'
const version = process.argv[2];
const parts = version.split(".");
const valid =
  parts.length <= 4 &&
  parts.every((part) => /^(0|[1-9]\d*)$/.test(part) && Number(part) <= 65535) &&
  parts.some(Number);

if (!valid) {
  console.error("Version must be 1–4 dot-separated integers from 0–65535, not all zero.");
  process.exit(2);
}
NODE

node --test "$source_dir/popup.test.mjs"
rm -rf -- "$dist_dir"
mkdir -p "$dist_dir"

for target in chrome firefox; do
  output_dir="$dist_dir/$target"
  mkdir -p "$output_dir"

  for file in "${files[@]}"; do
    cp "$source_dir/$file" "$output_dir/$file"
  done

  cp "$manifest" "$output_dir/manifest.json"
  node --input-type=module - "$target" "$output_dir/manifest.json" "$version" <<'NODE'
import { readFile, writeFile } from "node:fs/promises";

const [target, path, version] = process.argv.slice(2);
const manifest = JSON.parse(await readFile(path, "utf8"));
manifest.version = version;

if (target === "chrome") {
  delete manifest.browser_specific_settings;
  delete manifest.background.scripts;
} else {
  delete manifest.minimum_chrome_version;
  delete manifest.background.service_worker;
}

await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`);
NODE

  (
    cd "$output_dir"
    zip -qr "../capturewell-$target-v$version.zip" .
  )
done

if (( $# == 1 )); then
  node --input-type=module - "$manifest" "$version" <<'NODE'
import { readFile, writeFile } from "node:fs/promises";

const [path, version] = process.argv.slice(2);
const source = await readFile(path, "utf8");
await writeFile(path, source.replace(/("version"\s*:\s*")[^"]+/, `$1${version}`));
NODE
fi

printf 'Built Chrome and Firefox %s packages in %s\n' "$version" "$dist_dir"
