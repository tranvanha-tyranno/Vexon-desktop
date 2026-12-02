#!/usr/bin/env node
/**
 * Generates the custom Vexon macOS DMG installer background (1x & 2x Retina).
 *
 * Output:
 *   packages/electron/resources/macos/dmg-background.png    (660x400 @ 72 DPI)
 *   packages/electron/resources/macos/dmg-background@2x.png (1320x800 @ 144 DPI)
 */

import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { FLAT_LOGO, VEXON_COLORS } from './geometry.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(repoRoot, 'packages/electron/resources/macos');

const WIDTH = 660;
const HEIGHT = 400;
const FONT_FAMILY = 'Segoe UI, -apple-system, Helvetica Neue, Arial, sans-serif';

const buildSvg = () => {
  // Coordinates aligned with electron-builder dmg.contents:
  //   Vexon.app     -> x: 185, y: 186 (card center x: 185, y: 202, size: 180x176)
  //   Applications  -> x: 475, y: 186 (card center x: 475, y: 202, size: 180x176)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <defs>
    <linearGradient id="bg-grad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#F7FBFE"/>
      <stop offset="55%" stop-color="#EEF6FC"/>
      <stop offset="100%" stop-color="#E4F0F8"/>
    </linearGradient>

    <radialGradient id="glow-top" cx="50%" cy="10%" r="65%">
      <stop offset="0%" stop-color="#CBE3F4" stop-opacity="0.65"/>
      <stop offset="65%" stop-color="#DCEBF4" stop-opacity="0.18"/>
      <stop offset="100%" stop-color="#F7FBFE" stop-opacity="0"/>
    </radialGradient>

    <radialGradient id="glow-left" cx="28%" cy="52%" r="32%">
      <stop offset="0%" stop-color="#B8D8EE" stop-opacity="0.35"/>
      <stop offset="100%" stop-color="#EEF6FC" stop-opacity="0"/>
    </radialGradient>

    <radialGradient id="glow-right" cx="72%" cy="52%" r="32%">
      <stop offset="0%" stop-color="#B8D8EE" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="#EEF6FC" stop-opacity="0"/>
    </radialGradient>

    <linearGradient id="arrow-grad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#19324D"/>
      <stop offset="100%" stop-color="${VEXON_COLORS.hex}"/>
    </linearGradient>

    <pattern id="dot-grid" width="20" height="20" patternUnits="userSpaceOnUse">
      <circle cx="10" cy="10" r="0.85" fill="#9CBAD1" fill-opacity="0.26"/>
    </pattern>
  </defs>

  <!-- Base frost canvas -->
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg-grad)"/>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#dot-grid)"/>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#glow-top)"/>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#glow-left)"/>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#glow-right)"/>

  <!-- Top header: Vexon emblem + wordmark + macOS badge -->
  <g transform="translate(263, 44)">
    <g transform="translate(15, 0) scale(0.30)">
      <path d="${FLAT_LOGO.hexPath}" fill="${VEXON_COLORS.hex}"/>
      <path d="${FLAT_LOGO.vPath}" fill="none" stroke="${VEXON_COLORS.v}" stroke-width="${FLAT_LOGO.vStroke}" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
    <text x="38" y="8" font-family="${FONT_FAMILY}" font-size="23" font-weight="700" letter-spacing="-0.4" fill="#0F1F33">Vexon</text>
    <rect x="112" y="-11" width="54" height="20" rx="10" fill="#DCEBF4" stroke="#B6D1E4" stroke-width="1"/>
    <text x="139" y="3" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="11" font-weight="600" fill="#214160">macOS</text>
  </g>
  <text x="330" y="76" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="13.5" font-weight="500" fill="#4B637A">Drag Vexon into Applications to install</text>

  <!-- Left drop card (Vexon.app at x:185, y:186) -->
  <rect x="95" y="114" width="180" height="176" rx="22" fill="#FFFFFF" fill-opacity="0.78" stroke="#C6DCEA" stroke-width="1.2"/>

  <!-- Right drop card (Applications at x:475, y:186) -->
  <rect x="385" y="114" width="180" height="176" rx="22" fill="#FFFFFF" fill-opacity="0.65" stroke="#9BBAD0" stroke-width="1.4" stroke-dasharray="6 5"/>

  <!-- Subtle guide connectors -->
  <line x1="278" y1="202" x2="296" y2="202" stroke="#B8D2E5" stroke-width="1.5" stroke-linecap="round"/>
  <line x1="364" y1="202" x2="382" y2="202" stroke="#B8D2E5" stroke-width="1.5" stroke-linecap="round"/>

  <!-- Center directional arrow pill (x:300..360, centered at y:202) -->
  <rect x="300" y="184" width="60" height="36" rx="18" fill="url(#arrow-grad)"/>
  <path d="M 318 202 H 341 M 334 195 L 342 202 L 334 209" fill="none" stroke="${VEXON_COLORS.v}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>

  <!-- Bottom Gatekeeper help pill (y:334..372) -->
  <rect x="70" y="334" width="520" height="38" rx="19" fill="#EBF4FA" fill-opacity="0.95" stroke="#C7DCEA" stroke-width="1"/>
  <circle cx="92" cy="353" r="8" fill="#122438" fill-opacity="0.1"/>
  <text x="92" y="357" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="11" font-weight="700" fill="#122438">i</text>
  <text x="340" y="357" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="11.8" font-weight="500" fill="#2A445E">Blocked on first launch? System Settings → Privacy &amp; Security → Open Anyway</text>
</svg>
`;
};

const main = async () => {
  mkdirSync(outDir, { recursive: true });
  const svg = Buffer.from(buildSvg());

  const out1x = join(outDir, 'dmg-background.png');
  const out2x = join(outDir, 'dmg-background@2x.png');

  await sharp(svg, { density: 72 })
    .resize(WIDTH, HEIGHT)
    .withMetadata({ density: 72 })
    .png()
    .toFile(out1x);

  await sharp(svg, { density: 144 })
    .resize(WIDTH * 2, HEIGHT * 2)
    .withMetadata({ density: 144 })
    .png()
    .toFile(out2x);

  console.log(`Generated ${out1x} (${WIDTH}x${HEIGHT} @ 72 DPI)`);
  console.log(`Generated ${out2x} (${WIDTH * 2}x${HEIGHT * 2} @ 144 DPI)`);
};

await main();
