#!/usr/bin/env python3
"""Sync portable S Code (Sunny Code) themes, keybindings, and settings.

Works on macOS (~/.sunnycode/userdata) and Windows (%USERPROFILE%\\.sunnycode\\userdata).
Never touches statev2.sqlite, secrets/, providers/, desktop-settings.json, or usage-*.json.
Exports only explicitly allowlisted portable keys (never secrets, OTLP URLs, MCP configs,
provider environment variables/paths, SSH hosts, or machine-specific overrides), and merges
portable keys over existing local settings on apply without wiping machine-local keys.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import tempfile
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_THEMES_DIR = SCRIPT_DIR.parents[2] / "t3-themes" / "themes"
DEFAULT_TARGET = Path.home() / ".sunnycode" / "userdata"

# Explicit allowlist of safe, machine-independent ServerSettings keys.
# Never include: observability, mcpServers, deviceHosts, easDeviceHosts, simlockDeviceHosts,
# sourceControlHosts, secretProviders, usageLimitSources, textGenerators, cloudSpeechCredentials,
# worktreesDirectory, previousWorktreesDirectories, addProjectBaseDirectory,
# projectSettingsOverrides, projectScriptOverrides, environmentName, or custom commands/URLs.
PORTABLE_SETTINGS_KEYS: tuple[str, ...] = (
    "favorites",
    "providerModelPreferences",
    "defaultModelSelection",
    "fallbackModelSelection",
    "subagentModelSelection",
    "voiceCompanionModelSelection",
    "defaultRuntimeMode",
    "responseStreamingMode",
    "enableProviderUpdateChecks",
    "autoUpdateProviders",
    "continueThreadsAfterServerUpdate",
    "keepAwakeWhileAgentsWork",
    "projectSettingsFolded",
    "providerDisplayNamesMigrated",
    "githubStarPromptDismissed",
    "sidebarAutoSettleAfterDays",
    "sidebarAutoSettleKeepPullRequests",
    "sidebarAutoSettleOnMerge",
    "idleCompaction",
    "snoozeLimitedThreads",
    "autoResumeLimitedThreads",
    "snoozePresets",
    "hiddenThreadTags",
    "hideTaggedThreads",
    "threadGroupsEnabled",
    "promptSuggestionsEnabled",
    "backgroundCompactionEnabled",
    "defaultTheme",
    "defaultThemeSetAt",
    "defaultAppearance",
    "defaultAppearanceSetAt",
    "defaultSidebarRowLayout",
    "defaultSidebarRowLayoutSetAt",
    "defaultThreadEnvMode",
    "newWorktreesStartFromOrigin",
    "worktreeSubmodules",
    "ghqCloneLayout",
    "branchNamingMode",
    "branchNamePrefix",
    "removeAgentCreditsOnMerge",
    "reviewGuidesEnabled",
    "pullRequestMergeMethod",
    "providerInstances",
    "usageHistoryRetentionDays",
    "fastWorktreeCheckout",
    "deleteOldToolCalls",
    "telemetryTier",
    "telemetryTierUpdatedAt",
)

# Only safe portable flags per providerInstances entry; never export environment, config, URLs, or paths.
PORTABLE_PROVIDER_INSTANCE_KEYS: tuple[str, ...] = (
    "driver",
    "enabled",
    "usageAccess",
)

# Explicit allowlist of safe, machine-independent ClientSettings keys.
# Excludes voiceMicrophone, voiceMicrophones, browserCustomSearchUrl, browserProfiles,
# pullRequestMergeMethodOverrides, sidebarProjectGroupingOverrides, and machine-specific data.
PORTABLE_CLIENT_SETTINGS_KEYS: tuple[str, ...] = (
    "notificationMode",
    "hostRequestNotificationsEnabled",
    "inAppNotificationsEnabled",
    "notificationsOnlyWhenNeeded",
    "diffColorScheme",
    "chatWidth",
    "htmlPreviewWidth",
    "usageLimitsShowUsed",
    "effortDisplay",
    "loadBalancingEnabled",
    "loadBalancingWeights",
    "appearanceContrast",
    "panelAnimationDurationMs",
    "browserDefaultViewport",
    "browserDefaultZoomFactor",
    "browserDefaultAppearance",
    "browserRecordingFrameRate",
    "browserRecordingShowKeyPresses",
    "browserRecordingShowMousePresses",
    "browserLinkTarget",
    "browserSearchEngine",
    "browserAutoShowFloatingPreview",
    "confirmQuit",
    "keepRunningInTray",
    "confirmThreadArchive",
    "confirmTerminalClose",
    "confirmThreadDelete",
    "confirmThreadUnpin",
    "diffFilesCollapsed",
    "diffIgnoreWhitespace",
    "diffLayout",
    "environmentIdentificationMode",
    "glassOpacity",
    "fontSizeInterface",
    "fontSizePrompt",
    "fontSizeCode",
    "fontSizeTerminal",
    "fontFamilyCode",
    "fontFamilyComposer",
    "fontFamilySans",
    "fontFamilyTerminal",
    "fontSmoothing",
    "onboardingCompletedAt",
    "githubStarPromptDismissed",
    "labsWarningAccepted",
    "persistComposerContextStrip",
    "sharedPanelWidth",
    "favorites",
    "providerModelPreferences",
    "pullRequestLinksOpenInApp",
    "composerRichTextEnabled",
    "sendShortcut",
    "followUpBehavior",
    "sideThreadOpenTarget",
    "fileLinkOpenTarget",
    "proactivePanelsEnabled",
    "showSkillsInSlashMenu",
    "boringSidebarEnabled",
    "boringSidebarMultilineRows",
    "threadPopoutWindowsEnabled",
    "toolCallVisibility",
    "foldBackgroundUpdates",
    "openThreadsAtLastUserMessage",
    "screenReaderAnnouncements",
    "screenReaderWindowTitle",
    "threadDetailsUsageEnabled",
    "threadDetailsItems",
    "threadDetailsOrder",
    "sidebarRowLayout",
    "sidebarRowLayoutSetAt",
    "sidebarWorkingShelfEnabled",
    "sidebarThreadGroupTint",
    "sidebarProjectGroupingMode",
    "sidebarProjectSortOrder",
    "sidebarThreadSortOrder",
    "timestampFormat",
    "voiceShortcutMode",
    "readAloud",
    "speechLanguage",
    "speechTranslateToEnglish",
    "speechSilenceFiltering",
    "speechStreaming",
    "speechRemoveFillerWords",
    "language",
    "snapShotEnabled",
    "snapShotIncludeAccessibility",
    "snapShotShortcut",
    "snapShotPlaySound",
    "snapShotSound",
    "snapShotFlash",
    "snapShotAnimations",
    "wordWrap",
    "broadcastMode",
    "mathRenderingEnabled",
    "telemetryTier",
    "telemetryTierUpdatedAt",
)

PORTABLE_READ_ALOUD_KEYS: tuple[str, ...] = (
    "provider",
    "model",
    "voice",
    "speed",
    "language",
    "skipCodeBlocks",
    "backgroundPlayback",
    "autoSpeakOnComplete",
    "autoSpeakScope",
    "autoSpeakAlerts",
)


def load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, data: Any, *, indent: int | None = 2, dry_run: bool = False) -> None:
    text = json.dumps(data, indent=indent, ensure_ascii=False) + "\n"
    if dry_run:
        print(f"[dry-run] write {path}")
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_path, path)
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise
    print(f"updated {path}")


def atomic_copy(src: Path, dest: Path, *, dry_run: bool = False, verb: str = "copy") -> None:
    if dry_run:
        print(f"[dry-run] {verb} {src} -> {dest}")
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{dest.name}.", suffix=".tmp", dir=dest.parent)
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        shutil.copy2(src, tmp_path)
        os.replace(tmp_path, dest)
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise
    print(f"{'exported' if verb == 'export' else 'copied'} {dest}")


def sanitize_provider_instances(raw: Any) -> dict[str, dict[str, Any]]:
    if not isinstance(raw, dict):
        return {}
    sanitized: dict[str, dict[str, Any]] = {}
    for instance_id, instance in raw.items():
        if not isinstance(instance_id, str) or not isinstance(instance, dict):
            continue
        driver = instance.get("driver")
        if not isinstance(driver, str) or not driver.strip():
            continue
        entry = {
            key: instance[key]
            for key in PORTABLE_PROVIDER_INSTANCE_KEYS
            if key in instance
        }
        sanitized[instance_id] = entry
    return sanitized


def sanitize_settings(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        return {}
    portable: dict[str, Any] = {}
    for key in PORTABLE_SETTINGS_KEYS:
        if key not in raw:
            continue
        if key == "providerInstances":
            portable[key] = sanitize_provider_instances(raw[key])
        else:
            portable[key] = raw[key]
    return portable


def sanitize_read_aloud(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    sanitized: dict[str, Any] = {
        key: raw[key]
        for key in PORTABLE_READ_ALOUD_KEYS
        if key in raw
    }
    sanitized["environmentId"] = None
    return sanitized


def sanitize_client_settings(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        return {}
    portable: dict[str, Any] = {}
    for key in PORTABLE_CLIENT_SETTINGS_KEYS:
        if key not in raw:
            continue
        if key == "readAloud":
            sanitized_read_aloud = sanitize_read_aloud(raw[key])
            if sanitized_read_aloud is not None:
                portable[key] = sanitized_read_aloud
        else:
            portable[key] = raw[key]
    return portable


def merge_settings(existing: dict[str, Any], portable: dict[str, Any]) -> dict[str, Any]:
    merged = dict(existing)
    for key, value in portable.items():
        if key == "providerInstances" and isinstance(value, dict):
            existing_instances = (
                dict(merged["providerInstances"])
                if isinstance(merged.get("providerInstances"), dict)
                else {}
            )
            for instance_id, portable_instance in value.items():
                if not isinstance(portable_instance, dict):
                    continue
                current = (
                    dict(existing_instances[instance_id])
                    if isinstance(existing_instances.get(instance_id), dict)
                    else {}
                )
                current.update(portable_instance)
                existing_instances[instance_id] = current
            merged["providerInstances"] = existing_instances
        else:
            merged[key] = value
    return merged


def merge_client_settings(existing: dict[str, Any], portable: dict[str, Any]) -> dict[str, Any]:
    merged = dict(existing)
    for key, value in portable.items():
        if key == "readAloud" and isinstance(value, dict):
            current = dict(merged["readAloud"]) if isinstance(merged.get("readAloud"), dict) else {}
            existing_env_id = current.get("environmentId")
            updated = dict(current)
            updated.update(value)
            if existing_env_id is not None:
                updated["environmentId"] = existing_env_id
            merged["readAloud"] = updated
        else:
            merged[key] = value
    return merged


def apply_profile(
    target: Path,
    themes_dir: Path,
    *,
    dry_run: bool = False,
    profile_dir: Path = SCRIPT_DIR,
) -> None:
    target_themes = target / "themes"
    if not dry_run:
        target_themes.mkdir(parents=True, exist_ok=True)

    # 1. Themes (from sibling ~/code/t3-themes/themes)
    if themes_dir.is_dir():
        for theme_file in sorted(themes_dir.glob("*.json")):
            if theme_file.name.startswith("."):
                continue
            atomic_copy(theme_file, target_themes / theme_file.name, dry_run=dry_run, verb="copy")
    else:
        print(f"warning: themes dir not found, skipping themes: {themes_dir}")

    # 2. Keybindings
    src_kb = profile_dir / "keybindings.json"
    if src_kb.exists():
        atomic_copy(src_kb, target / "keybindings.json", dry_run=dry_run, verb="copy")

    # 3. settings.json (merge portable keys over local settings to preserve all machine-local keys)
    src_settings = profile_dir / "settings.json"
    if src_settings.exists():
        dest_settings = target / "settings.json"
        portable = sanitize_settings(load_json(src_settings))
        existing: dict[str, Any] = {}
        if dest_settings.exists():
            loaded = load_json(dest_settings)
            if isinstance(loaded, dict):
                existing = loaded
        merged = merge_settings(existing, portable)
        write_json(dest_settings, merged, indent=2, dry_run=dry_run)

    # 4. client-settings.json (merge portable keys over local settings)
    src_client = profile_dir / "client-settings.json"
    if src_client.exists():
        dest_client = target / "client-settings.json"
        portable_client = sanitize_client_settings(load_json(src_client))
        existing_client: dict[str, Any] = {}
        if dest_client.exists():
            loaded_client = load_json(dest_client)
            if isinstance(loaded_client, dict):
                existing_client = loaded_client
        merged_client = merge_client_settings(existing_client, portable_client)
        write_json(dest_client, merged_client, indent=2, dry_run=dry_run)


def export_profile(
    source: Path,
    themes_dir: Path,
    *,
    dry_run: bool = False,
    profile_dir: Path = SCRIPT_DIR,
) -> None:
    source_themes = source / "themes"
    if source_themes.is_dir():
        for theme_file in sorted(source_themes.glob("*.json")):
            if theme_file.name.startswith("."):
                continue
            atomic_copy(theme_file, themes_dir / theme_file.name, dry_run=dry_run, verb="export")

    src_kb = source / "keybindings.json"
    if src_kb.exists():
        atomic_copy(src_kb, profile_dir / "keybindings.json", dry_run=dry_run, verb="export")

    src_settings = source / "settings.json"
    if src_settings.exists():
        portable_settings = sanitize_settings(load_json(src_settings))
        write_json(profile_dir / "settings.json", portable_settings, indent=2, dry_run=dry_run)

    src_client = source / "client-settings.json"
    if src_client.exists():
        portable_client = sanitize_client_settings(load_json(src_client))
        write_json(profile_dir / "client-settings.json", portable_client, indent=2, dry_run=dry_run)


def main() -> None:
    parser = argparse.ArgumentParser(description="Sync portable S Code (Sunny Code) profile.")
    parser.add_argument(
        "--target",
        type=Path,
        default=DEFAULT_TARGET,
        help="Path to .sunnycode/userdata (default: ~/.sunnycode/userdata)",
    )
    parser.add_argument(
        "--themes-dir",
        type=Path,
        default=DEFAULT_THEMES_DIR,
        help="Path to T3 themes folder (default: ~/code/t3-themes/themes)",
    )
    parser.add_argument(
        "--export",
        action="store_true",
        help="Export portable settings/themes from --target back into this folder",
    )
    parser.add_argument("--dry-run", action="store_true", help="Print actions without writing files")
    args = parser.parse_args()

    target = args.target.expanduser().resolve()
    themes_dir = args.themes_dir.expanduser().resolve()
    if args.export:
        export_profile(target, themes_dir, dry_run=args.dry_run)
    else:
        apply_profile(target, themes_dir, dry_run=args.dry_run)


if __name__ == "__main__":
    main()
