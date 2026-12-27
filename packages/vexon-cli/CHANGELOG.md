# Changelog

## 1.3.1

- Fixed Windows Node 24 startup hang (`Warning: Detected unsettled top-level await`) caused by `extract-zip@2.0.1` when extracting downloaded `fd`/`ripgrep` archives. Vexon now bootstraps `fd` and `rg` using native `tar` (with PowerShell `Expand-Archive` fallback on Windows) and cleans up stale temp download folders before launching the engine.
- Replaced top-level `await` in `bin/vexon.mjs` with promise handling and set `process.title = 'vexon'`.

## 1.3.0

- Replaced the standalone tool-configurator implementation with a terminal coding agent harness powered by `@mariozechner/pi-coding-agent` (MIT).
- Rebranded the binary, agent config directory (`~/.vexon/agent/`), TUI header/title, and help output to Vexon.
- Added automatic Email + 6-digit OTP login on first launch with parallel discovery of all Vexon provider presets (`vexon-codex`, `vexon-anthropic`, `vexon-deepseek`, `vexon-gemini`, `vexon-grok`, `vexon-glm`, `vexon-kimi`).
- Added in-session slash commands: `/vexon-status`, `/vexon-sync`, and `/vexon-login`.
- Updated `scripts/build.mjs` and `scripts/check-packed-install.mjs` to bundle Pi runtime assets and smoke-test `--list-models` after global npm install.

## 1.2.6

- Initial npm release of `vexon-cli`.
