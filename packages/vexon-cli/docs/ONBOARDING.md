# Vexon CLI Onboarding

## 1. Install

```bash
npm install -g vexon-cli@latest
```

Requires Node.js >= 20.6.0.

## 2. Launch & sign in

```bash
vexon
```

On first launch, enter your email and the 6-digit OTP sent to your inbox. Vexon fetches your keys, syncs models to `~/.vexon/agent/`, and opens the interactive coding agent TUI.

## 3. Useful commands

```bash
vexon status
vexon models
vexon sync
vexon config
vexon setup list
vexon download android
vexon doctor
vexon update --install
vexon -p "Summarize src/index.ts"
vexon -c
```

Inside the TUI: `/vexon` (`Alt+V`), `/model`, `/resume`, `/vexon-status`, `/vexon-setup`, `/vexon-keys`, `/vexon-download [android]`, `/vexon-sync`, `/vexon-login`.
