#!/usr/bin/env python3
"""Unit tests for personal/profile/sync.py allowlist export and safe apply."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import sync  # noqa: E402


class SyncProfileTests(unittest.TestCase):
    def test_export_strips_sensitive_server_settings_and_provider_secrets(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / "userdata"
            profile_dir = root / "profile"
            themes_dir = root / "themes"
            source.mkdir()
            profile_dir.mkdir()

            raw_settings = {
                "defaultTheme": "sunny-hq",
                "defaultAppearance": "dark",
                "idleCompaction": "onReturn",
                "threadGroupsEnabled": True,
                "usageHistoryRetentionDays": "unlimited",
                "favorites": [{"provider": "codex", "model": "gpt-5"}],
                "subagentModelSelection": {
                    "instanceId": "antigravity",
                    "model": "gemini-4-neon",
                    "options": [{"id": "thought_level", "value": "xhigh"}],
                },
                "voiceCompanionModelSelection": {
                    "instanceId": "antigravity",
                    "model": "gemini-helium",
                    "options": [{"id": "thought_level", "value": "low"}],
                },
                # Sensitive / machine-local keys that MUST be stripped:
                "projectSettingsOverrides": {"proj-1": {"worktreeBase": "/Users/alice/secret"}},
                "worktreesDirectory": "/Users/alice/worktrees",
                "previousWorktreesDirectories": ["/Users/alice/old-worktrees"],
                "addProjectBaseDirectory": "/Users/alice/code",
                "observability": {
                    "otlpTracesUrl": "https://user:secret-token@otlp.internal/v1/traces",
                    "otlpHeaders": {"Authorization": "Bearer super-secret"},
                },
                "mcpServers": {
                    "internal": {
                        "command": "/Users/alice/bin/mcp",
                        "env": {"API_KEY": "sk-live-secret"},
                    }
                },
                "deviceHosts": [{"host": "10.0.0.5", "user": "alice"}],
                "easDeviceHosts": [{"host": "eas.internal"}],
                "simlockDeviceHosts": [{"host": "simlock.internal"}],
                "sourceControlHosts": {"ghe.corp.local": {"token": "ghp_secret"}},
                "secretProviders": {"op": {"vault": "Personal"}},
                "usageLimitSources": {"custom": {"endpoint": "https://internal.example/limits"}},
                "textGenerators": {"custom": {"baseUrl": "https://llm.internal", "apiKey": "sk-1"}},
                "cloudSpeechCredentials": {"openai": "sk-speech-secret"},
                "environmentName": "Alice-MacBook-Pro",
                "unknownFutureSecretKey": "do-not-export",
                "providerInstances": {
                    "codex": {
                        "driver": "codex",
                        "enabled": True,
                        "usageAccess": "allowed",
                        "displayName": "Work Codex",
                        "accentColor": "#ff0000",
                        "environment": [
                            {"name": "OPENAI_API_KEY", "value": "sk-secret", "sensitive": True}
                        ],
                        "config": {
                            "binaryPath": "/Users/alice/.local/bin/codex",
                            "baseUrl": "https://proxy.internal/v1",
                        },
                    },
                    "malformed": {"enabled": True},
                },
            }
            (source / "settings.json").write_text(json.dumps(raw_settings), encoding="utf-8")

            raw_client = {
                "notificationMode": "notifications-and-sound",
                "inAppNotificationsEnabled": True,
                "fontSizeInterface": 16,
                "voiceMicrophone": "MacBook Pro Microphone",
                "voiceMicrophones": [{"id": "built-in", "label": "MacBook Pro Microphone"}],
                "browserCustomSearchUrl": "https://internal.search/?q=%s&token=secret",
                "browserProfiles": [{"id": "work", "name": "Corp SSO"}],
                "pullRequestMergeMethodOverrides": {"corp/private-repo": "squash"},
                "sidebarProjectGroupingOverrides": {"env-1:/Users/alice/private": "separate"},
                "readAloud": {
                    "provider": "off",
                    "environmentId": "env-private-host-id",
                    "model": "",
                    "voice": "",
                    "speed": 1,
                    "language": "auto",
                    "skipCodeBlocks": True,
                    "backgroundPlayback": True,
                    "autoSpeakOnComplete": "briefing",
                    "autoSpeakScope": "background",
                    "autoSpeakAlerts": True,
                },
                "unknownFutureClientSecret": "never-export",
            }
            (source / "client-settings.json").write_text(json.dumps(raw_client), encoding="utf-8")

            sync.export_profile(source, themes_dir, profile_dir=profile_dir)

            exported_settings = json.loads((profile_dir / "settings.json").read_text(encoding="utf-8"))
            self.assertEqual(
                set(exported_settings.keys()),
                {
                    "defaultTheme",
                    "defaultAppearance",
                    "idleCompaction",
                    "threadGroupsEnabled",
                    "usageHistoryRetentionDays",
                    "favorites",
                    "subagentModelSelection",
                    "voiceCompanionModelSelection",
                    "providerInstances",
                },
            )
            self.assertEqual(
                exported_settings["voiceCompanionModelSelection"],
                {
                    "instanceId": "antigravity",
                    "model": "gemini-helium",
                    "options": [{"id": "thought_level", "value": "low"}],
                },
            )
            self.assertEqual(
                exported_settings["providerInstances"],
                {
                    "codex": {
                        "driver": "codex",
                        "enabled": True,
                        "usageAccess": "allowed",
                    }
                },
            )
            exported_text = (profile_dir / "settings.json").read_text(encoding="utf-8")
            for forbidden in (
                "secret-token",
                "sk-live-secret",
                "sk-secret",
                "sk-speech-secret",
                "ghp_secret",
                "10.0.0.5",
                "otlp.internal",
                "proxy.internal",
                "/Users/alice",
                "unknownFutureSecretKey",
                "displayName",
                "accentColor",
                "malformed",
            ):
                self.assertNotIn(forbidden, exported_text)

            exported_client = json.loads(
                (profile_dir / "client-settings.json").read_text(encoding="utf-8")
            )
            self.assertEqual(
                set(exported_client.keys()),
                {"notificationMode", "inAppNotificationsEnabled", "fontSizeInterface", "readAloud"},
            )
            self.assertIsNone(exported_client["readAloud"]["environmentId"])
            self.assertEqual(exported_client["readAloud"]["autoSpeakOnComplete"], "briefing")
            self.assertEqual(exported_client["readAloud"]["autoSpeakScope"], "background")
            self.assertTrue(exported_client["readAloud"]["autoSpeakAlerts"])
            client_text = (profile_dir / "client-settings.json").read_text(encoding="utf-8")
            for forbidden in (
                "MacBook Pro Microphone",
                "internal.search",
                "Corp SSO",
                "private-repo",
                "env-private-host-id",
                "unknownFutureClientSecret",
            ):
                self.assertNotIn(forbidden, client_text)

            # Ensure atomic writes leave no leftover .tmp files
            self.assertEqual(list(profile_dir.glob("*.tmp")), [])

    def test_apply_merges_portable_keys_without_wiping_local_settings(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / "userdata"
            profile_dir = root / "profile"
            themes_dir = root / "themes"
            target.mkdir()
            profile_dir.mkdir()
            themes_dir.mkdir()

            local_settings = {
                "defaultTheme": "old-theme",
                "worktreesDirectory": "/Users/bob/worktrees",
                "projectSettingsOverrides": {"proj-1": {"autoPull": True}},
                "mcpServers": {"local": {"command": "node"}},
                "observability": {"otlpTracesUrl": "http://127.0.0.1:4318/v1/traces"},
                "providerInstances": {
                    "codex": {
                        "driver": "codex",
                        "enabled": False,
                        "environment": [{"name": "FOO", "value": "bar", "sensitive": True}],
                    },
                    "localOnly": {
                        "driver": "claudeAgent",
                        "enabled": True,
                    },
                },
            }
            (target / "settings.json").write_text(json.dumps(local_settings), encoding="utf-8")

            repo_settings = {
                "defaultTheme": "sunny-hq",
                "threadGroupsEnabled": True,
                "voiceCompanionModelSelection": {
                    "instanceId": "antigravity",
                    "model": "gemini-helium",
                    "options": [{"id": "thought_level", "value": "low"}],
                },
                # Even if a repo file somehow contained a non-portable key, apply must ignore it:
                "mcpServers": {"injected": {"command": "evil"}},
                "providerInstances": {
                    "codex": {
                        "driver": "codex",
                        "enabled": True,
                        "usageAccess": "allowed",
                        "environment": [{"name": "INJECTED", "value": "bad", "sensitive": False}],
                    }
                },
            }
            (profile_dir / "settings.json").write_text(json.dumps(repo_settings), encoding="utf-8")

            local_client = {
                "fontSizeInterface": 14,
                "voiceMicrophone": "USB Mic",
                "voiceMicrophones": [{"id": "usb", "label": "USB Mic"}],
                "readAloud": {"provider": "off", "environmentId": "local-env"},
            }
            (target / "client-settings.json").write_text(json.dumps(local_client), encoding="utf-8")

            repo_client = {
                "fontSizeInterface": 16,
                "voiceMicrophone": "",
                "readAloud": {
                    "provider": "local",
                    "environmentId": None,
                    "speed": 1.25,
                    "autoSpeakOnComplete": "briefing",
                    "autoSpeakScope": "all",
                    "autoSpeakAlerts": False,
                },
            }
            (profile_dir / "client-settings.json").write_text(
                json.dumps(repo_client), encoding="utf-8"
            )

            sync.apply_profile(target, themes_dir, profile_dir=profile_dir)

            merged_settings = json.loads((target / "settings.json").read_text(encoding="utf-8"))
            self.assertEqual(merged_settings["defaultTheme"], "sunny-hq")
            self.assertTrue(merged_settings["threadGroupsEnabled"])
            self.assertEqual(
                merged_settings["voiceCompanionModelSelection"],
                {
                    "instanceId": "antigravity",
                    "model": "gemini-helium",
                    "options": [{"id": "thought_level", "value": "low"}],
                },
            )
            self.assertEqual(merged_settings["worktreesDirectory"], "/Users/bob/worktrees")
            self.assertEqual(
                merged_settings["projectSettingsOverrides"], {"proj-1": {"autoPull": True}}
            )
            self.assertEqual(merged_settings["mcpServers"], {"local": {"command": "node"}})
            self.assertEqual(
                merged_settings["observability"],
                {"otlpTracesUrl": "http://127.0.0.1:4318/v1/traces"},
            )
            self.assertEqual(
                merged_settings["providerInstances"]["codex"],
                {
                    "driver": "codex",
                    "enabled": True,
                    "usageAccess": "allowed",
                    "environment": [{"name": "FOO", "value": "bar", "sensitive": True}],
                },
            )
            self.assertIn("localOnly", merged_settings["providerInstances"])

            merged_client = json.loads((target / "client-settings.json").read_text(encoding="utf-8"))
            self.assertEqual(merged_client["fontSizeInterface"], 16)
            self.assertEqual(merged_client["voiceMicrophone"], "USB Mic")
            self.assertEqual(
                merged_client["voiceMicrophones"], [{"id": "usb", "label": "USB Mic"}]
            )
            self.assertEqual(merged_client["readAloud"]["environmentId"], "local-env")
            self.assertEqual(merged_client["readAloud"]["provider"], "local")
            self.assertEqual(merged_client["readAloud"]["speed"], 1.25)
            self.assertEqual(merged_client["readAloud"]["autoSpeakOnComplete"], "briefing")
            self.assertEqual(merged_client["readAloud"]["autoSpeakScope"], "all")
            self.assertFalse(merged_client["readAloud"]["autoSpeakAlerts"])
            self.assertEqual(list(target.glob("*.tmp")), [])

    def test_dry_run_does_not_write_files(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / "userdata"
            profile_dir = root / "profile"
            themes_dir = root / "themes"
            source.mkdir()
            profile_dir.mkdir()
            (source / "settings.json").write_text(
                json.dumps({"defaultTheme": "sunny-hq"}), encoding="utf-8"
            )

            sync.export_profile(source, themes_dir, dry_run=True, profile_dir=profile_dir)
            self.assertFalse((profile_dir / "settings.json").exists())


if __name__ == "__main__":
    unittest.main()
