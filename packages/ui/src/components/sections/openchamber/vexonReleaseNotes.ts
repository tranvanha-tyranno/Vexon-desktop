import type { ReleaseNotesRelease } from '@/components/update/releaseNotes';

export const VEXON_RELEASE_NOTES: ReleaseNotesRelease[] = [
  {
    version: '1.3.0',
    date: '2026-12-28',
    title: 'Upstream OpenChamber v2.12.1 Sync & OpenCode 2.6.7',
    intro: null,
    groups: [
      {
        key: 'new',
        bullets: [
          'Synced upstream OpenChamber v2.9.0 through v2.12.1 (2,278 commits) and upgraded bundled OpenCode to 2.6.7',
          'Added Machines and Account management in one window (new @openchamber/account-core workspace), hands-free voice chat, Squads, and background server mode on desktop',
          'Added suggested replies under agent questions, inline video playback with client-side compression before sending, and file menu actions to reveal, rename, or delete the current file',
          'Added Italian and Galician localizations alongside full Vietnamese (Tiếng Việt) support across UI, settings, Electron menus, and notifications',
        ],
      },
      {
        key: 'improvements',
        bullets: [
          'Faster session opening, smoother scrolling, lower idle server work, and faster large Git diffs across the app',
          'Reopening a diff or side chat restores your previous scroll position, and switching back to a session restores the message you were reading',
          'Expanded Vexon sign-in and billing hardening: canonical api.vexonshop.shop/v1 gateway URL with legacy migration, HTTP 408 delivery-unknown handling without code replay, and account-scoped billing request epochs',
        ],
      },
      {
        key: 'fixes',
        bullets: [
          'Preserved all Vexon features across the upstream sync: Vexon gateway providers, live pricing/balance SSE, Desktop host switcher layering, 1.x OpenCode 2 capability checks, and vexon:// OAuth focus deep-links',
          'Fixed Windows terminal paths with special characters, IPv6 localhost dev-server detection, and conversation-only rewind after subagent runs',
        ],
      },
    ],
  },
  {
    version: '1.2.6',
    date: '2026-12-06',
    title: 'Reliable Instance Switching & Local Compatibility Fix',
    intro: null,
    groups: [
      {
        key: 'fixes',
        bullets: [
          'Fixed direct host compatibility checks marking Vexon 1.x Local and direct servers as Incompatible by recognizing OpenCode 2 server capabilities',
          'Fixed the instance switcher dialog opening behind the Server Unavailable overlay on Desktop, which locked the window when a connected server closed',
          'Always show the instance switcher on the Desktop Server Unavailable screen and classify non-OK health responses from closed servers as server downtime',
        ],
      },
    ],
  },
  {
    version: '1.2.5',
    date: '2026-12-03',
    title: 'Automatic Vexon Gateway Failover',
    intro: null,
    groups: [
      {
        key: 'fixes',
        bullets: [
          'Automatically probes Vexon gateway domains before starting OpenCode and switches opencode.json provider baseURLs to a reachable fallback domain when the primary domain is blocked',
          'Syncs provider baseURLs automatically when pricing or balance requests succeed on a fallback domain after switching networks, while preserving custom provider URLs',
        ],
      },
    ],
  },
  {
    version: '1.2.4',
    date: '2026-12-03',
    title: 'Vietnamese Language Support',
    intro: null,
    groups: [
      {
        key: 'new',
        bullets: [
          'Added full Vietnamese (Tiếng Việt) localization across the UI, settings, Electron menus/tray, server notifications, and shared pages',
          'Added Vietnamese developer-humor easter eggs for draft titles, clean Git status, late-night/Friday pushes, thinking states, and deletion commits',
        ],
      },
      {
        key: 'fixes',
        bullets: [
          'Fixed Windows path separator handling in share-document message generation',
        ],
      },
    ],
  },
  {
    version: '1.2.3',
    date: '2026-12-03',
    title: 'Header Vexon Shortcut & In-App Release Notes',
    intro: null,
    groups: [
      {
        key: 'new',
        bullets: [
          'Added the Vexon brand logo button next to the balance coin in the header — click to open vexonshop.shop directly',
          'Added detailed per-version Vexon release history directly inside Settings → About and the About dialog',
        ],
      },
      {
        key: 'improvements',
        bullets: [
          'Bundled recent Vexon release notes locally as a fallback so update details load immediately even offline',
        ],
      },
    ],
  },
  {
    version: '1.2.2',
    date: '2026-12-03',
    title: 'New Vexon Brand Logo & Cross-Platform App Icons',
    intro: null,
    groups: [
      {
        key: 'new',
        bullets: [
          'Updated the Vexon app icon to the new rounded-hexagon V mark on an ice-blue tile across Windows, macOS, Linux, Android, iOS, VS Code, and web favicons',
        ],
      },
      {
        key: 'improvements',
        bullets: [
          'Added a high-contrast rounded-square tile for Windows taskbar, installer, and browser tabs on both light and dark themes',
          'Added custom macOS DMG installer styling, ad-hoc arm64/x64 signing, and a one-line macOS install script',
        ],
      },
    ],
  },
  {
    version: '1.2.1',
    date: '2026-12-01',
    title: 'Instant Balance Load & Animated Credit Effects',
    intro: null,
    groups: [
      {
        key: 'new',
        bullets: [
          'Load Vexon balance immediately on app startup once OpenCode connects, with automatic retry and credential-change sync',
          'Upgraded credit and debit animations with a smooth rolling balance counter, pill glow/sheen, and floating delta badges',
        ],
      },
    ],
  },
  {
    version: '1.2.0',
    date: '2026-12-01',
    title: 'Upstream OpenChamber Sync, OpenCode 2.4.3 & OAuth Focus Fix',
    intro: null,
    groups: [
      {
        key: 'new',
        bullets: [
          'Synced 87 upstream OpenChamber commits (post-v2.8.1) and upgraded bundled OpenCode to 2.4.3',
          'Show the last session immediately on startup from local cache before the server responds',
          'Group running dev servers by project and worktree in the Browser panel with authentication prompts',
        ],
      },
      {
        key: 'improvements',
        bullets: [
          'Smooth 180ms sidebar, header, and context panel transitions; reduced desktop RAM and heap growth',
        ],
      },
      {
        key: 'fixes',
        bullets: [
          'Bring Vexon Desktop back to the foreground on Windows after completing OAuth flows via vexon:// focus deep-links',
        ],
      },
    ],
  },
  {
    version: '1.1.11',
    date: '2026-12-01',
    title: 'Vexon Live Model Pricing & Realtime Balance',
    intro: null,
    groups: [
      {
        key: 'new',
        bullets: [
          'Fetch live per-million-token model pricing from Vexon API and show input/output/cache pricing on hover in the model picker',
          'Display live Vexon balance in the header and Vexon Account settings with realtime SSE sync and credit deduction animations',
        ],
      },
    ],
  },
];

export function findBundledReleaseNote(version: string | null | undefined): ReleaseNotesRelease | null {
  if (!version) return VEXON_RELEASE_NOTES[0] ?? null;
  const normalized = version.trim().replace(/^v/i, '');
  return VEXON_RELEASE_NOTES.find((item) => item.version === normalized) ?? VEXON_RELEASE_NOTES[0] ?? null;
}
