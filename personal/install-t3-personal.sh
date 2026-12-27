#!/usr/bin/env bash
set -euo pipefail

export PATH="/Users/sunnybharne/.local/share/vite-plus/bin:/Users/sunnybharne/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${PATH:-}"

REPO_DIR="/Users/sunnybharne/code/t3code"
STAGE_DIR="$REPO_DIR/release-personal"
DEST_APP="/Applications/Sunny Code.app"
OLD_APP="/Applications/T3 Code (Personal).app"
RESTART=0

for arg in "$@"; do
  case "$arg" in
    --restart) RESTART=1 ;;
    *) echo "Unknown argument: $arg" >&2; exit 2 ;;
  esac
done

BUILT_APP="$(find "$STAGE_DIR" -maxdepth 2 -name "*.app" -type d | head -n 1 || true)"
if [[ -z "$BUILT_APP" || ! -d "$BUILT_APP" ]]; then
  echo "No staged .app found under $STAGE_DIR. Run sync-t3-personal.sh first." >&2
  exit 1
fi

is_sunny_running() {
  pgrep -af "^/Applications/Sunny Code\.app/Contents/MacOS/" >/dev/null 2>&1
}

if is_sunny_running; then
  if [[ "$RESTART" -ne 1 ]]; then
    echo "STAGED_ONLY: $DEST_APP is currently running. Quit it and re-run, or run with --restart."
    exit 0
  fi
  echo "Quitting running Sunny Code..."
  osascript -e 'tell application "/Applications/Sunny Code.app" to quit' || true
  for _ in $(seq 1 30); do
    if ! is_sunny_running; then
      break
    fi
    sleep 0.5
  done
  if is_sunny_running; then
    echo "Timed out waiting for Sunny Code to quit." >&2
    exit 1
  fi
fi

TMP_APP="/Applications/.Sunny Code.app.staging.$$"
rm -rf "$TMP_APP"
echo "Copying $BUILT_APP -> $DEST_APP..."
ditto "$BUILT_APP" "$TMP_APP"
xattr -dr com.apple.quarantine "$TMP_APP" 2>/dev/null || true
rm -rf "$DEST_APP"
mv "$TMP_APP" "$DEST_APP"
rm -rf "$OLD_APP" 2>/dev/null || true
echo "Installed: $DEST_APP"

if [[ "$RESTART" -eq 1 ]]; then
  env -u ELECTRON_RUN_AS_NODE -u T3CODE_DESKTOP_HOST_SCOPE -u T3CODE_CLI_PATH -u T3CODE_THREAD_ID -u T3_ACP_MCP_ENDPOINT -u T3_ACP_MCP_AUTHORIZATION -u T3_ACP_MCP_NODE -u T3_ACP_MCP_ENTRYPOINT -u __CFBundleIdentifier open "$DEST_APP"
fi
