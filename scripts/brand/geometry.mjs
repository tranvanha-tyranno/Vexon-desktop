// The Vexon mark as code: every drawing of the logo is built here.
//
// Units are centred on the origin within [-48, 48] vertically: a pointy-top
// rounded hexagon (deep midnight navy #122438) holding a rounded uppercase V
// (ice-white #e2edf5).

const fmt = (n) => Number(n.toFixed(3)).toString();

export const VEXON_COLORS = {
  hex: '#122438',
  v: '#e2edf5',
  tileBg: '#dcebf4',
};

// Pointy-top rounded hexagon: circumradius R = 51.734, corner arc r = 24.134,
// vertical extent [-48, 48], horizontal extent [-44.803, 44.803], wound clockwise.
const HEX_PATH =
  'M -12.067 -44.765 A 24.134 24.134 0 0 1 12.067 -44.765 ' +
  'L 32.736 -32.832 A 24.134 24.134 0 0 1 44.803 -11.933 ' +
  'L 44.803 11.933 A 24.134 24.134 0 0 1 32.736 32.832 ' +
  'L 12.067 44.765 A 24.134 24.134 0 0 1 -12.067 44.765 ' +
  'L -32.736 32.832 A 24.134 24.134 0 0 1 -44.803 11.933 ' +
  'L -44.803 -11.933 A 24.134 24.134 0 0 1 -32.736 -32.832 Z';

// Centerline of the V mark (round caps & round join, stroke-width 11.904).
const V_PATH = 'M -20.16 -16.8 L 0 18.24 L 20.16 -16.8';
const V_STROKE = 11.904;

// Closed outline of the V mark, wound counter-clockwise so combining it with
// HEX_PATH cuts out the V under both nonzero and evenodd fill rules.
const V_OUTLINE_CCW =
  'M -15.001 -19.768 A 5.952 5.952 0 0 0 -25.319 -13.832 ' +
  'L -5.159 21.208 A 5.952 5.952 0 0 0 5.159 21.208 ' +
  'L 25.319 -13.832 A 5.952 5.952 0 0 0 15.001 -19.768 ' +
  'L 0 6.305 Z';

// Closed outline of the V mark, wound clockwise (for standalone filled V).
const V_OUTLINE_CW =
  'M -15.001 -19.768 L 0 6.305 L 15.001 -19.768 ' +
  'A 5.952 5.952 0 0 1 25.319 -13.832 ' +
  'L 5.159 21.208 A 5.952 5.952 0 0 1 -5.159 21.208 ' +
  'L -25.319 -13.832 A 5.952 5.952 0 0 1 -15.001 -19.768 Z';

const COMBINED_MARK_PATH = `${HEX_PATH} ${V_OUTLINE_CCW}`;

// Transform an SVG path containing only M, L, A, Z commands by scale and translate.
const transformPath = (d, scale, tx, ty) => {
  const tokens = d.match(/[MLAZ]|-?\d+(?:\.\d+)?/g) ?? [];
  const out = [];
  let i = 0;
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === 'Z') {
      out.push('Z');
    } else if (cmd === 'M' || cmd === 'L') {
      const x = Number(tokens[i++]) * scale + tx;
      const y = Number(tokens[i++]) * scale + ty;
      out.push(`${cmd} ${fmt(x)} ${fmt(y)}`);
    } else if (cmd === 'A') {
      const rx = Number(tokens[i++]) * scale;
      const ry = Number(tokens[i++]) * scale;
      const rot = tokens[i++];
      const large = tokens[i++];
      const sweep = tokens[i++];
      const x = Number(tokens[i++]) * scale + tx;
      const y = Number(tokens[i++]) * scale + ty;
      out.push(`A ${fmt(rx)} ${fmt(ry)} ${rot} ${large} ${sweep} ${fmt(x)} ${fmt(y)}`);
    }
  }
  return out.join(' ');
};

// ---------------------------------------------------------------------------
// In-app logo: single-colour silhouette (theme foreground) with the V cut out.
// Shown on every splash, About, sign-in and empty state.

export const FLAT_TIER_OPACITY = [1];
export const FLAT_TIER_REST = [0.65];
export const FLAT_TIER_LIT = [1];

export const FLAT_LOGO = {
  viewBox: '-50 -50 100 100',
  hexPath: HEX_PATH,
  vPath: V_PATH,
  vStroke: V_STROKE,
  vOutline: V_OUTLINE_CW,
  combinedPath: COMBINED_MARK_PATH,
};

/**
 * Inner markup of the in-app logo for a `viewBox="-50 -50 100 100"` svg.
 * `color` is any SVG paint (`currentColor`, a CSS variable).
 */
export const flatLogoInner = ({ color = 'currentColor' } = {}) => (
  `<path data-tier="0" d="${COMBINED_MARK_PATH}" fill="${color}" fill-rule="evenodd"/>`
);

export const flatLogoSvg = ({ color, size = 512 }) => (
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="-50 -50 100 100">`
  + flatLogoInner({ color })
  + '</svg>\n'
);

// ---------------------------------------------------------------------------
// Icon without a tile: Windows, Linux, VS Code Marketplace, and on an ice-blue
// square for phone home screens and PWA.

const NO_TILE = {
  inside: VEXON_COLORS.hex,
  edge: VEXON_COLORS.v,
};

const noTileInner = (colors) => (
  `<path d="${HEX_PATH}" fill="${colors.inside}"/>`
  + `<path d="${V_PATH}" fill="none" stroke="${colors.edge}" stroke-width="${V_STROKE}" stroke-linecap="round" stroke-linejoin="round"/>`
);

// Construction tape across the lower icon: marks an unpackaged development copy.
const devTape = (view) => {
  const stripe = view * 0.0625;
  return (
    `<defs><pattern id="tape-stripes" width="${fmt(stripe)}" height="${fmt(stripe)}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">`
    + `<rect width="${fmt(stripe)}" height="${fmt(stripe)}" fill="#1b1b1b"/><rect width="${fmt(stripe / 2)}" height="${fmt(stripe)}" fill="#d6a23c"/></pattern></defs>`
    + `<g transform="rotate(-9)"><rect x="${fmt(-view * 0.55)}" y="${fmt(view * 0.145)}" width="${fmt(view * 1.1)}" height="${fmt(view * 0.146)}" fill="url(#tape-stripes)"/></g>`
  );
};

/** The tape alone on a transparent square, to lay over a finished icon. */
export const devTapeSvg = ({ size = 1024 } = {}) => (
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="-53 -53 106 106">${devTape(106)}</svg>\n`
);

/**
 * `cubeShare` is the mark's height as a share of the square (1 = nearly touches
 * the edges). `background` fills the square; `round` is the corner radius as a
 * fraction of the view side (0 = square); `tape` adds the dev-copy tape.
 */
export const noTileIconSvg = ({ size = 1024, background = null, round = 0, cubeShare = 1, tape = false, colors = NO_TILE } = {}) => {
  const view = 106 / cubeShare;
  const half = view / 2;
  const rx = round ? ` rx="${fmt(view * round)}"` : '';
  const back = background ? `<rect x="${fmt(-half)}" y="${fmt(-half)}" width="${fmt(view)}" height="${fmt(view)}"${rx} fill="${background}"/>` : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${fmt(-half)} ${fmt(-half)} ${fmt(view)} ${fmt(view)}">`
    + back + noTileInner(colors) + (tape ? devTape(view) : '')
    + '</svg>\n'
  );
};

/** macOS squircle-tile icon for .icns generation. */
export const macTileIconSvg = ({ size = 1024 } = {}) => {
  // Standard macOS icon sits at 824x824 centered inside 1024x1024 with rx ~185.
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">`
    + `<rect x="100" y="100" width="824" height="824" rx="185" fill="${VEXON_COLORS.tileBg}"/>`
    + `<g transform="translate(512 512) scale(6.2)">`
    + noTileInner(NO_TILE)
    + '</g></svg>\n'
  );
};

// ---------------------------------------------------------------------------
// Small glyph, one colour: menu bar, favicon, VS Code, model picker, Android
// notification and themed icon. Drawn on a 32 grid.

const GLYPH_SCALE = 0.295; // 96 * 0.295 = 28.32 px inside 32x32
export const GLYPH_HEX_PATH = transformPath(HEX_PATH, GLYPH_SCALE, 16, 16);
export const GLYPH_V_OUTLINE_CCW = transformPath(V_OUTLINE_CCW, GLYPH_SCALE, 16, 16);
export const GLYPH_COMBINED_PATH = `${GLYPH_HEX_PATH} ${GLYPH_V_OUTLINE_CCW}`;

export const GLYPH_STROKE = 1.4;
export const GLYPH_RING_OPACITY = [1, 1];
export const GLYPH_UNSEEN_WALLS = 0.6;

/**
 * Inner markup of the glyph on a 32 grid.
 * `rings` modulates opacity for the menu bar busy breath; `walls` adds a
 * subtle unread indicator dot at the top-right.
 */
export const glyphInner = ({ color = 'currentColor', walls = 0, rings = GLYPH_RING_OPACITY } = {}) => {
  const opacity = rings ? rings[0] : 1;
  const opacityAttr = opacity < 1 ? ` fill-opacity="${fmt(opacity)}"` : '';
  const dot = walls ? `<circle cx="27.5" cy="4.5" r="3" fill="${color}"/>` : '';
  return `<path d="${GLYPH_COMBINED_PATH}" fill="${color}" fill-rule="evenodd"${opacityAttr}/>${dot}`;
};

/** `zoom` enlarges the glyph inside its square, around its centre. */
export const glyphSvg = ({ size = 32, style = '', zoom = 1, ...options } = {}) => {
  const side = 32 / zoom;
  const view = zoom === 1 ? '0 0 32 32' : `${fmt(16 - side / 2)} ${fmt(16 - side / 2)} ${fmt(side)} ${fmt(side)}`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${view}">`
    + style + glyphInner(options)
    + '</svg>\n'
  );
};

export const MENU_BAR_GLYPH_ZOOM = 1.05;

/** The glyph for an SF Symbol (solid black on 32x32 grid). */
export const glyphSymbolSvg = () => (
  '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">'
  + `<path d="${GLYPH_COMBINED_PATH}" fill="#000000" fill-rule="evenodd"/>`
  + '</svg>\n'
);

/** Menu bar busy breath: frame `i` of 16, eased in and out. */
export const glyphBreathRings = (i) => {
  const e = 0.45 + 0.55 * (1 - Math.cos((Math.PI * i) / 15)) / 2;
  return [e, e];
};

// ---------------------------------------------------------------------------
// macOS and iOS app icon: an Icon Composer document. Layer art is white on a
// transparent 1024 canvas; colour comes from the document.

const LAYER_SCALE = 6.6;
const layerSvg = (inner) => (
  `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">`
  + `<g transform="translate(512 512) scale(${LAYER_SCALE})">${inner}</g></svg>`
);

export const appIconLayerSvgs = () => ({
  'hex.png': layerSvg(`<path d="${HEX_PATH}" fill="white"/>`),
  'mark-v.png': layerSvg(`<path d="${V_PATH}" fill="none" stroke="white" stroke-width="${V_STROKE}" stroke-linecap="round" stroke-linejoin="round"/>`),
});

const solid = (rgb, appearance) => {
  const value = { solid: `srgb:${rgb.map((c) => c.toFixed(5)).join(',')},1.00000` };
  return appearance ? { appearance, value } : { value };
};
const position = () => [{ idiom: 'square', value: { scale: 1.0, 'translation-in-points': [0, 0] } }];
const layer = (name, { glass, opacity = [{ value: 1 }], fill }) => ({
  'image-name': `${name}.png`,
  name,
  'glass-specializations': glass,
  'opacity-specializations': opacity,
  'position-specializations': position(),
  'fill-specializations': fill,
});

export const appIconDocument = () => {
  const tileLight = [220 / 255, 235 / 255, 244 / 255]; // #dcebf4
  const tileDark = [11 / 255, 22 / 255, 34 / 255];     // #0b1622
  const hexNavy = [18 / 255, 36 / 255, 56 / 255];      // #122438
  const vIce = [226 / 255, 237 / 255, 245 / 255];      // #e2edf5
  const hexGlass = [{ value: false }, { appearance: 'dark', value: true }, { appearance: 'tinted', value: true }];
  const vGlass = [{ value: false }, { appearance: 'dark', value: true }, { appearance: 'tinted', value: true }];
  return {
    'fill-specializations': [
      solid(tileLight),
      solid(tileDark, 'dark'),
    ],
    groups: [
      {
        layers: [
          layer('mark-v', {
            glass: vGlass,
            fill: [solid(vIce), solid(vIce, 'dark'), solid(vIce, 'tinted')],
          }),
          layer('hex', {
            glass: hexGlass,
            fill: [solid(hexNavy), solid(hexNavy, 'dark'), solid(hexNavy, 'tinted')],
          }),
        ],
        shadow: { kind: 'neutral', opacity: 0.35 },
        translucency: { enabled: true, value: 0.35 },
      },
    ],
    'supported-platforms': { circles: ['watchOS'], squares: 'shared' },
  };
};
