# Vexon CLI

## Ownership

`packages/vexon-cli` owns the `vexon-cli` npm package (binaries `vexon` and `vexon-cli`), built on `@mariozechner/pi-coding-agent` (MIT). It owns Vexon's Email + 6-digit OTP authentication flow, gateway model discovery against `https://api.vexon.ai.vn/v1`, syncing Vexon providers/credentials into `~/.vexon/agent/{models,auth,settings}.json`, auto-repairing legacy gateway and MCP configs, user-scoped Vexon MCP lookup (`https://api.vexon.ai.vn/mcp`) for account profile/keys/timestamps, automatic client setup and local client detection (`codex`, `claude`, `opencode`, `gemini`, `aider`, `vexon`), latest Vexon Desktop and Android APK release downloads, the Vexon TUI branding extension + LLM tools (`vexon_account_keys`, `vexon_setup_client`, `vexon_download_desktop`), and management subcommands (`login`, `logout`, `sync`, `status`, `models`, `balance`, `keys`, `profile`, `setup`, `config`, `download`, `doctor`, `update`, `help`).

## Invariants

- `packages/vexon-cli/package.json` sets `"piConfig": { "name": "vexon", "configDir": ".vexon" }` so the Pi engine natively uses `APP_NAME = "vexon"`, `CONFIG_DIR_NAME = ".vexon"`, `ENV_AGENT_DIR = "VEXON_CODING_AGENT_DIR"`, and `~/.vexon/agent`.
- `bin/vexon.mjs` sets `process.env.PI_PACKAGE_DIR` to the `vexon-cli` package root before importing `dist/index.mjs`, so built-in themes and export templates resolve from `packages/vexon-cli/dist/`.
- `scripts/build.mjs` keeps `@mariozechner/*` external, copies Pi's non-JS runtime assets (`modes/interactive/theme`, `core/export-html`, `modes/interactive/assets`) into `dist/`, and overlays Vexon's custom `themes/dark.json` and `themes/light.json` into `dist/modes/interactive/theme/`.
- `src/index.ts` sets `PI_SKIP_VERSION_CHECK=1` so Pi's upstream `pi-mono` update banner does not appear inside Vexon TUI.
- `src/vexon-extension.ts`, `src/vexon-overlays.ts`, and `src/ui.ts` own the Vexon-branded wordmark header, footer with live balance/thinking pill/context bar, `aboveEditor` live activity bar widget, interactive overlays (`/vexon` / `Alt+V` Command Palette, `/vexon-models` searchable model & pricing picker, `/vexon-balance` & `/vexon-status` dashboard modal), `/vexon-thinking`, `/vexon-theme`, and styled CLI subcommand output (`--help`, `balance`, `status`, `models`, `doctor`, `update`, `login`, `sync`, `logout`), staying ANSI-free in `--json`, `NO_COLOR`, and non-TTY modes.
- `https://api.vexon.ai.vn/v1` is the canonical Vexon API gateway URL and `https://api.vexon.ai.vn/mcp` is the canonical Vexon MCP URL (`https://vexon.ai.vn` is the dashboard). Legacy URLs (`https://api.vexonshop.shop/v1`, `https://vexonshop.shop/v1`, `https://vexon.luminostech.tech/v1`, and their `/mcp` counterparts) are migrated one-way to `vexon.ai.vn` on read/repair with no active fallback to legacy hosts.
- `vexon config` inspects masked account metadata, effective `baseUrl`/`mcpUrl`, `dashboardUrl`, and `lang`, and updates `lang`, `baseUrl`, or `mcpUrl` in `~/.vexon/config.json` without exposing raw API keys or session tokens. `resolveLang` honors `env.VEXON_LANG`, then `config.lang`, then `'vi'`.
- `detectLocalClients` inspects `codex`, `claude`, `opencode`, `gemini`, and `aider` configs read-only for `vexon setup list` and `vexon doctor`, flagging configs that still point to legacy hosts.
- `vexon doctor` includes a non-fatal MCP connectivity check when signed in and online, plus local client migration status; `healthy` remains gated on auth, synced models, and gateway reachability.
- `vexon update --install` runs `npm install -g vexon-cli@<channel>` only when a newer version is available and `--check` is not set.
- `syncVexonToPiAgentDir` writes `apiKey` on each Vexon provider in `models.json` alongside `auth.json` because Pi's `ModelRegistry` rejects custom providers without `apiKey`.
- `syncVexonToPiAgentDir` sets `enabledModels: ["vexon*/**"]` (and `quietStartup: true` when unset) in `settings.json` so built-in third-party providers do not hijack sessions when shell env keys such as `OPENAI_API_KEY` are present.
- `syncVexonToPiAgentDir` replaces only `vexon` and `vexon-*` entries in `models.json` and `auth.json`, preserving any unrelated providers the user added.
- `clearVexonFromPiAgentDir` removes only `vexon` and `vexon-*` entries, clears `defaultProvider`/`defaultModel` only when they pointed at a Vexon provider, and removes `enabledModels` only when it contains solely `vexon*/**`.
- `src/mcp-client.ts` connects to the Vexon MCP server (`POST /mcp`, Streamable HTTP JSON-RPC 2.0 + SSE support) strictly with the signed-in user's Email + OTP credential (`sessionToken` if issued by `/auth/verify`, otherwise automatically trying keys returned in `~/.vexon/config.json`) and `x-vexon-scope: user` header (`role: "user"`), calling `vexon_get_profile`, `vexon_list_keys`, `vexon_get_key_secret`, and optionally `vexon_get_latest_desktop_release`. Public key listings and LLM tool responses always mask secrets; raw API keys are resolved only during file writes and never serialized into tool output or logs.
- `src/client-setup.ts` updates local tool configs atomically with `0o600` permissions while preserving unrelated sections/fields (e.g. `~/.codex/config.toml` + `~/.codex/auth.json`, `~/.claude/settings.json`, OpenCode `opencode.json` + `auth.json`, `~/.gemini/.env`, `~/.aider.conf.yml`). It refuses expired keys by default, refuses malformed JSON configs, and refuses unmatched key queries instead of silently writing a random key.
- `src/desktop-download.ts` resolves the latest Vexon Desktop or Android release via Vexon MCP (if available) or GitHub Releases (`tranvanha-tyranno/Vexon-desktop`), strips `v` / `android-v` tag prefixes when reporting versions, selects the platform/arch installer while ignoring `.blockmap` and `.yml` manifests, and streams to a `.part` temp file before atomic rename into `~/Downloads`.

## Decisions

### Why `@mariozechner/pi-coding-agent` and not a custom harness or Rust fork

Pi is MIT-licensed, TypeScript/Node-native (~130k GitHub stars), and exports `main()` plus `ExtensionFactory`, so `npm install -g vexon-cli@latest` ships a single cross-platform package with full TUI, read/edit/write/bash/diff tools, and session management without maintaining 6 Rust binary release targets.

### Why Email + OTP syncs into Pi's `models.json` and `auth.json`

Writing standard Pi `models.json` (`api: "openai-completions"`) and `auth.json` (`type: "api_key"`) files keeps `/model`, `--list-models`, credential lookup, and session resume working natively inside Pi without patching Pi's source.
