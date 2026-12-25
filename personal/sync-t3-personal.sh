#!/usr/bin/env bash
set -euo pipefail

export PATH="/Users/sunnybharne/.local/share/vite-plus/bin:/Users/sunnybharne/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${PATH:-}"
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

git checkout personal >/dev/null 2>&1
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

echo "Running targeted notification and weekly limits tests..."
(cd "$REPO_DIR/apps/web" && vp test run src/components/ThreadNotificationCoordinator.badge.browser.test.ts src/components/chat/ThreadDetailsWeeklyLimitsCard.test.ts --browser.headless)

echo "Building macOS arm64 desktop app..."
vp run dist:desktop:artifact --platform mac --target dir --arch arm64 --output-dir "$STAGE_DIR"

echo "Pushing personal branch to origin..."
git push --force-with-lease origin personal

echo "Installing or staging app..."
"$INSTALL_SCRIPT"
