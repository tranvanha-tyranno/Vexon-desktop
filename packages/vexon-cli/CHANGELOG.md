# Changelog

## 1.4.0

- Completed the cutover to `https://vexon.ai.vn`, `https://api.vexon.ai.vn/v1`, and `https://api.vexon.ai.vn/mcp`. Removed active fallbacks to legacy `vexonshop.shop` endpoints while keeping automatic one-way migration of saved legacy gateway and MCP URLs in `~/.vexon/config.json` and `~/.vexon/agent/models.json`.
- Added `vexon config` (`show`, `set-lang`, `set-base-url`, `set-mcp-url`) and honored persisted `config.lang` when `VEXON_LANG` is unset.
- Added local client detection (`codex`, `claude`, `opencode`, `gemini`, `aider`) in `vexon setup list` and `vexon doctor`, highlighting configs still using legacy domains with an actionable `vexon setup <client>` hint.
- Added a non-fatal MCP reachability check to `vexon doctor` and self-install support via `vexon update --install`.
- Upgraded Desktop and Android APK downloading: supports positional platform arguments (`vexon download android`, `/vexon-download android`), `android-v*` release tag version normalization, platform-aware headings, and tab completions.

## 1.3.3

- Added TUI helpers, interactive command palette/model/balance overlays, custom Vexon dark/light themes, MCP account/key lookup, automatic AI client setup, and Vexon Desktop release downloader.

## 1.3.2

- Updated gateway defaults and CLI branding alignment toward `vexon.ai.vn`.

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
