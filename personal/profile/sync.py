#!/usr/bin/env python3
"""Sync portable S Code (Sunny Code) themes, keybindings, and settings.

Works on macOS (~/.sunnycode/userdata) and Windows (%USERPROFILE%\\.sunnycode\\userdata).
Never touches statev2.sqlite, secrets/, providers/, desktop-settings.json, or usage-*.json.
Preserves machine-specific keys already present on the target machine:
  - settings.json: projectSettingsOverrides
  - client-settings.json: voiceMicrophone, voiceMicrophones
"""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_THEMES_DIR = SCRIPT_DIR.parents[2] / "t3-themes" / "themes"
DEFAULT_TARGET = Path.home() / ".sunnycode" / "userdata"

SETTINGS_MACHINE_KEYS = ("projectSettingsOverrides",)
CLIENT_SETTINGS_MACHINE_DEFAULTS: dict[str, Any] = {
    "voiceMicrophone": "",
    "voiceMicrophones": [],
}


def load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, data: Any, *, indent: int | None = 2, dry_run: bool = False) -> None:
    text = json.dumps(data, indent=indent, ensure_ascii=False) + "\n"
    if dry_run:
        print(f"[dry-run] write {path}")
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    print(f"updated {path}")


def apply_profile(target: Path, themes_dir: Path, *, dry_run: bool = False) -> None:
    target_themes = target / "themes"
    if not dry_run:
        target_themes.mkdir(parents=True, exist_ok=True)

    # 1. Themes (from sibling ~/code/t3-themes/themes)
    if themes_dir.is_dir():
        for theme_file in sorted(themes_dir.glob("*.json")):
            if theme_file.name.startswith("."):
                continue
            dest = target_themes / theme_file.name
            if dry_run:
                print(f"[dry-run] copy {theme_file.name} -> {dest}")
            else:
                shutil.copy2(theme_file, dest)
                print(f"copied {dest}")
    else:
        print(f"warning: themes dir not found, skipping themes: {themes_dir}")

    # 2. Keybindings
    src_kb = SCRIPT_DIR / "keybindings.json"
    if src_kb.exists():
        dest_kb = target / "keybindings.json"
        if dry_run:
            print(f"[dry-run] copy keybindings.json -> {dest_kb}")
        else:
            dest_kb.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src_kb, dest_kb)
            print(f"copied {dest_kb}")

    # 3. settings.json (preserve local machine-specific keys)
    src_settings = SCRIPT_DIR / "settings.json"
    if src_settings.exists():
        dest_settings = target / "settings.json"
        merged = dict(load_json(src_settings))
        if dest_settings.exists():
            existing = load_json(dest_settings)
            if isinstance(existing, dict):
                for key in SETTINGS_MACHINE_KEYS:
                    if key in existing:
                        merged[key] = existing[key]
        else:
            for key in SETTINGS_MACHINE_KEYS:
                merged.pop(key, None)
        write_json(dest_settings, merged, indent=2, dry_run=dry_run)

    # 4. client-settings.json (preserve local microphone settings)
    src_client = SCRIPT_DIR / "client-settings.json"
    if src_client.exists():
        dest_client = target / "client-settings.json"
        merged_client = dict(load_json(src_client))
        if dest_client.exists():
            existing_client = load_json(dest_client)
            if isinstance(existing_client, dict):
                for key in CLIENT_SETTINGS_MACHINE_DEFAULTS:
                    if key in existing_client:
                        merged_client[key] = existing_client[key]
        write_json(dest_client, merged_client, indent=2, dry_run=dry_run)


def export_profile(source: Path, themes_dir: Path, *, dry_run: bool = False) -> None:
    source_themes = source / "themes"
    if source_themes.is_dir():
        for theme_file in sorted(source_themes.glob("*.json")):
            if theme_file.name.startswith("."):
                continue
            dest = themes_dir / theme_file.name
            if dry_run:
                print(f"[dry-run] export {theme_file} -> {dest}")
            else:
                themes_dir.mkdir(parents=True, exist_ok=True)
                shutil.copy2(theme_file, dest)
                print(f"exported {dest}")

    src_kb = source / "keybindings.json"
    if src_kb.exists():
        dest_kb = SCRIPT_DIR / "keybindings.json"
        if dry_run:
            print(f"[dry-run] export {src_kb} -> {dest_kb}")
        else:
            shutil.copy2(src_kb, dest_kb)
            print(f"exported {dest_kb}")

    src_settings = source / "settings.json"
    if src_settings.exists():
        portable_settings = dict(load_json(src_settings))
        for key in SETTINGS_MACHINE_KEYS:
            portable_settings.pop(key, None)
        write_json(SCRIPT_DIR / "settings.json", portable_settings, indent=2, dry_run=dry_run)

    src_client = source / "client-settings.json"
    if src_client.exists():
        portable_client = dict(load_json(src_client))
        for key, default_val in CLIENT_SETTINGS_MACHINE_DEFAULTS.items():
            portable_client[key] = default_val
        write_json(SCRIPT_DIR / "client-settings.json", portable_client, indent=2, dry_run=dry_run)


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
