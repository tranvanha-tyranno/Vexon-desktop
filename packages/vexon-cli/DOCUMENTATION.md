# Vexon CLI

## Ownership

`packages/vexon-cli` owns the `vexon-cli` npm package (binaries `vexon` and `vexon-cli`), built on `@mariozechner/pi-coding-agent` (MIT). It owns Vexon's Email + 6-digit OTP authentication flow, gateway model discovery against `https://api.vexonshop.shop/v1`, syncing Vexon providers/credentials into `~/.vexon/agent/{models,auth,settings}.json`, auto-repairing legacy gateway configs, the Vexon TUI branding extension (`/vexon-status`, `/vexon-sync`, `/vexon-login`), and the management subcommands (`login`, `logout`, `sync`, `status`, `models`, `doctor`, `update`, `help`).

## Invariants

- `packages/vexon-cli/package.json` sets `"piConfig": { "name": "vexon", "configDir": ".vexon" }` so the Pi engine natively uses `APP_NAME = "vexon"`, `CONFIG_DIR_NAME = ".vexon"`, `ENV_AGENT_DIR = "VEXON_CODING_AGENT_DIR"`, and `~/.vexon/agent`.
- `bin/vexon.mjs` sets `process.env.PI_PACKAGE_DIR` to the `vexon-cli` package root before importing `dist/index.mjs`, so built-in themes and export templates resolve from `packages/vexon-cli/dist/`.
- `scripts/build.mjs` keeps `@mariozechner/*` external, copies Pi's non-JS runtime assets (`modes/interactive/theme`, `core/export-html`, `modes/interactive/assets`) into `dist/`, and overlays Vexon's custom `themes/dark.json` and `themes/light.json` into `dist/modes/interactive/theme/`.
- `src/index.ts` sets `PI_SKIP_VERSION_CHECK=1` so Pi's upstream `pi-mono` update banner does not appear inside Vexon TUI.
- `src/vexon-extension.ts`, `src/vexon-overlays.ts`, and `src/ui.ts` own the Vexon-branded wordmark header, footer with live balance/thinking pill/context bar, `aboveEditor` live activity bar widget, interactive overlays (`/vexon` / `Alt+V` Command Palette, `/vexon-models` searchable model & pricing picker, `/vexon-balance` & `/vexon-status` dashboard modal), `/vexon-thinking`, `/vexon-theme`, and styled CLI subcommand output (`--help`, `balance`, `status`, `models`, `doctor`, `update`, `login`, `sync`, `logout`), staying ANSI-free in `--json`, `NO_COLOR`, and non-TTY modes.
- `https://api.vexonshop.shop/v1` is the sole canonical Vexon API gateway URL. Legacy URLs (`https://vexonshop.shop/v1`, `https://vexon.luminostech.tech/v1`) are migrated on read/repair and are never used as request fallbacks.
- `syncVexonToPiAgentDir` writes `apiKey` on each Vexon provider in `models.json` alongside `auth.json` because Pi's `ModelRegistry` rejects custom providers without `apiKey`.
- `syncVexonToPiAgentDir` sets `enabledModels: ["vexon*/**"]` (and `quietStartup: true` when unset) in `settings.json` so built-in third-party providers do not hijack sessions when shell env keys such as `OPENAI_API_KEY` are present.
- `syncVexonToPiAgentDir` replaces only `vexon` and `vexon-*` entries in `models.json` and `auth.json`, preserving any unrelated providers the user added.
- `clearVexonFromPiAgentDir` removes only `vexon` and `vexon-*` entries, clears `defaultProvider`/`defaultModel` only when they pointed at a Vexon provider, and removes `enabledModels` only when it contains solely `vexon*/**`.

## Decisions

### Why `@mariozechner/pi-coding-agent` and not a custom harness or Rust fork

Pi is MIT-licensed, TypeScript/Node-native (~130k GitHub stars), and exports `main()` plus `ExtensionFactory`, so `npm install -g vexon-cli@latest` ships a single cross-platform package with full TUI, read/edit/write/bash/diff tools, and session management without maintaining 6 Rust binary release targets.

### Why Email + OTP syncs into Pi's `models.json` and `auth.json`

Writing standard Pi `models.json` (`api: "openai-completions"`) and `auth.json` (`type: "api_key"`) files keeps `/model`, `--list-models`, credential lookup, and session resume working natively inside Pi without patching Pi's source.
