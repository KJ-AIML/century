#!/usr/bin/env bash
# Build a local, unsigned Century.app (macOS) with the Tauri CLI and print its path.
#
#   tools/build-mac-app.sh [--target-dir DIR]
#
# - The Tauri CLI is pinned (TAURI_CLI_VERSION) and installed into a private root
#   (TAURI_CLI_ROOT, default $TMPDIR/century-tauri-cli) on first use; nothing global.
# - The cargo build is --locked against src-tauri/Cargo.lock. Output goes to
#   DIR/release/bundle/macos/Century.app (DIR defaults to $CARGO_TARGET_DIR, else
#   src-tauri/target).
# - No signing or notarization: the bundle is ad-hoc signed only, for this Mac.
set -euo pipefail

TAURI_CLI_VERSION="${TAURI_CLI_VERSION:-2.13.0}"
TAURI_CLI_ROOT="${TAURI_CLI_ROOT:-${TMPDIR:-/tmp}/century-tauri-cli}"
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
target_dir="${CARGO_TARGET_DIR:-$repo/src-tauri/target}"

while [ $# -gt 0 ]; do
  case "$1" in
    --target-dir) target_dir="${2:?--target-dir needs a directory}"; shift 2 ;;
    --target-dir=*) target_dir="${1#*=}"; shift ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "build-mac-app: unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [ "$(uname -s)" != "Darwin" ]; then
  echo "build-mac-app: macOS only (Windows installers: cargo tauri build --bundles nsis,msi)." >&2
  exit 1
fi
mkdir -p "$target_dir"
target_dir="$(cd "$target_dir" && pwd)"

cli="$TAURI_CLI_ROOT/bin/cargo-tauri"
if [ ! -x "$cli" ] || [ "$("$cli" --version 2>/dev/null | awk '{print $2}')" != "$TAURI_CLI_VERSION" ]; then
  echo "build-mac-app: installing tauri-cli $TAURI_CLI_VERSION into $TAURI_CLI_ROOT" >&2
  CARGO_TARGET_DIR="$TAURI_CLI_ROOT/build" \
    cargo install tauri-cli --version "=$TAURI_CLI_VERSION" --locked --root "$TAURI_CLI_ROOT"
fi

# Unsigned: never pick up a signing identity or notarization credentials from the environment.
unset APPLE_SIGNING_IDENTITY APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_ID APPLE_PASSWORD \
  APPLE_TEAM_ID APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_PATH TAURI_SIGNING_PRIVATE_KEY \
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD

cd "$repo/src-tauri"
CARGO_TARGET_DIR="$target_dir" "$cli" tauri build --bundles app --ci --no-sign -- --locked >&2

app="$target_dir/release/bundle/macos/Century.app"
plist="$app/Contents/Info.plist"
[ -x "$app/Contents/MacOS/Century" ] || { echo "build-mac-app: $app has no Century executable" >&2; exit 1; }
[ -x "$app/Contents/MacOS/century-board" ] || { echo "build-mac-app: century-board is missing next to Century" >&2; exit 1; }
id="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$plist")"
[ "$id" = "dev.century.desktop" ] || { echo "build-mac-app: unexpected bundle id $id" >&2; exit 1; }
# The bundler copies every [[bin]]; the windowless E2E host is a test harness, not part of the app.
rm -f "$app/Contents/MacOS/century-e2e-host"
# Seal the bundle ad-hoc (no identity) so macOS sees one consistent code signature.
codesign --force --deep --sign - "$app" >&2
codesign --verify --deep --strict "$app" >&2
echo "$app"
