# Portable S Code (Sunny Code) Profile

Tracks portable `keybindings.json` and machine-independent `settings.json` / `client-settings.json`, and syncs themes (`sunny-hq`, `matrix`, `hacker-green`) from sibling `~/code/t3-themes/themes/`.

Never tracked: `statev2.sqlite*`, `secrets/`, `providers/`, `desktop-settings.json`, `usage-*.json`.

## Apply on macOS or Windows

```sh
python3 personal/profile/sync.py            # macOS (~/.sunnycode/userdata)
python personal\profile\sync.py             # Windows (%USERPROFILE%\.sunnycode\userdata)
```

Merges explicitly allowlisted portable keys into existing local settings, preserving all machine-specific keys (such as `projectSettingsOverrides`, `mcpServers`, `observability`, `deviceHosts`, `providerInstances.*.environment`, `voiceMicrophone`, and `voiceMicrophones`).

## Refresh repo from local S Code

```sh
python3 personal/profile/sync.py --export
```

`--export` copies only explicitly allowlisted portable keys and sanitizes `providerInstances` to `driver`, `enabled`, and `usageAccess`.
