#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/share/vite-plus/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${PATH:-}"
if [[ -d "/Library/Developer/CommandLineTools" ]]; then
  export DEVELOPER_DIR="/Library/Developer/CommandLineTools"
  export SDKROOT="/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk"
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
STAGE_DIR="$REPO_DIR/release-personal"
DEST_APP="/Applications/Sunny Code.app"
INSTALL_SCRIPT="$SCRIPT_DIR/install-t3-personal.sh"
FORCE_BUILD=0

for arg in "$@"; do
  case "$arg" in
    --force-build) FORCE_BUILD=1 ;;
    *) echo "Unknown argument: $arg" >&2; exit 2 ;;
  esac
done

cd "$REPO_DIR"

if [[ -n "$(git status --porcelain)" ]]; then
  echo "Working tree in $REPO_DIR is dirty; aborting." >&2
  git status -sb >&2
  exit 1
fi

git checkout personal >/dev/null
OLD_UPSTREAM="$(git rev-parse upstream/main 2>/dev/null || true)"
OLD_LOCK_HASH="$(shasum pnpm-lock.yaml | awk '{print $1}')"

echo "Fetching upstream/main..."
git fetch upstream main

NEW_UPSTREAM="$(git rev-parse upstream/main)"
ALREADY_UP_TO_DATE=0
if git merge-base --is-ancestor "$NEW_UPSTREAM" HEAD; then
  ALREADY_UP_TO_DATE=1
fi

if [[ "$ALREADY_UP_TO_DATE" -eq 1 && "$FORCE_BUILD" -eq 0 && -d "$DEST_APP" ]]; then
  echo "Already up to date with upstream/main ($NEW_UPSTREAM)."
  exit 0
fi

if [[ "$ALREADY_UP_TO_DATE" -eq 0 ]]; then
  echo "Rebasing personal onto upstream/main ($OLD_UPSTREAM -> $NEW_UPSTREAM)..."
  git rebase upstream/main
fi

NEW_LOCK_HASH="$(shasum pnpm-lock.yaml | awk '{print $1}')"
if [[ "$OLD_LOCK_HASH" != "$NEW_LOCK_HASH" || ! -d "$REPO_DIR/node_modules" ]]; then
  echo "Installing dependencies..."
  vp i
fi

WIN_TEST_RUNNER="/Users/sunnybharne/code/sunnybharne-youtube/scripts/run-tests-on-windows.py"
echo "Running targeted notification, usage limits, and system load tests on Windows (tuf-asus)..."
WIN_TEST_CMD='set "PATH=%LOCALAPPDATA%\vite-plus\bin;%PATH%"'
if [[ "$OLD_LOCK_HASH" != "$NEW_LOCK_HASH" ]]; then
  WIN_TEST_CMD="$WIN_TEST_CMD && vp i"
else
  WIN_TEST_CMD="$WIN_TEST_CMD && (if not exist node_modules (vp i) else (ver >nul))"
fi
WIN_TEST_CMD="$WIN_TEST_CMD && cd /d apps\\web && vp test run src/components/ThreadNotificationCoordinator.badge.browser.test.ts src/components/chat/ThreadDetailsWeeklyLimitsCard.test.ts src/components/chat/ThreadDetailsSystemLoadCard.test.ts --browser.headless"
python3.12 "$WIN_TEST_RUNNER" --repo "$REPO_DIR" --skip-install --cmd "$WIN_TEST_CMD"

mkdir -p "$STAGE_DIR"
BUILD_STAGE_DIR="$(mktemp -d "$STAGE_DIR/.staging.XXXXXX")"
cleanup() {
  rm -rf "$BUILD_STAGE_DIR"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

echo "Building macOS arm64 desktop app..."
vp run dist:desktop:artifact --platform mac --target dir --arch arm64 --output-dir "$BUILD_STAGE_DIR"

find "$STAGE_DIR" -mindepth 1 -maxdepth 1 ! -path "$BUILD_STAGE_DIR" -exec rm -rf -- {} +
find "$BUILD_STAGE_DIR" -mindepth 1 -maxdepth 1 -exec mv -- {} "$STAGE_DIR/" \;
rmdir "$BUILD_STAGE_DIR"

ORIGIN_PERSONAL="$(git rev-parse origin/personal 2>/dev/null || true)"
LOCAL_HEAD="$(git rev-parse HEAD)"
if [[ "$ALREADY_UP_TO_DATE" -eq 0 || "$LOCAL_HEAD" != "$ORIGIN_PERSONAL" ]]; then
  echo "Pushing personal branch to origin..."
  git push --force-with-lease origin personal
fi

echo "Installing or staging app..."
"$INSTALL_SCRIPT"
