import type { Palette } from './types';

/**
 * Cover art theming.
 *
 * Apple ships a colour set with every artwork (`artwork.bgColor` plus four
 * text colours), which is exactly what the Apple Music apps use to tint their
 * chrome. We use that as the primary source.
 *
 * When a resource has no palette we fall back to the four-quadrant dominant
 * colour extraction from Mengobs/MusicPlayer (MIT licence) — the cover is
 * split into four quadrants, each quadrant's mean colour is computed and
 * duplicates that are too close to an existing colour are dropped.
 */

const HEX = /^[0-9a-f]{6}$/i;

/** Turns `c2c0b9` into `#c2c0b9`. */
export function normalizeHex(value: string | undefined, fallback = '#8e8e93'): string {
  if (!value) return fallback;
  const raw = value.trim().replace(/^#/, '');
  if (HEX.test(raw)) return `#${raw.toLowerCase()}`;
  if (/^[0-9a-f]{3}$/i.test(raw)) {
    return `#${raw
      .split('')
      .map((c) => c + c)
      .join('')
      .toLowerCase()}`;
  }
  return fallback;
}

/** The palette CSS custom properties the whole app reads. */
export interface PaletteVars {
  accent: string;
  tint: string;
  onTint: string;
}

export function paletteVars(palette: Palette | undefined): PaletteVars {
  if (!palette) {
    return { accent: '#fa2d48', tint: '#1c1c1e', onTint: '#f5f5f7' };
  }
  return {
    accent: normalizeHex(palette.text4, '#fa2d48'),
    tint: normalizeHex(palette.bg, '#1c1c1e'),
    onTint: normalizeHex(palette.text1, '#f5f5f7'),
  };
}

/** Writes the palette into the document so CSS can pick it up. */
export function applyPalette(palette: Palette | undefined): void {
  if (typeof document === 'undefined') return;
  const vars = paletteVars(palette);
  const root = document.documentElement;
  root.style.setProperty('--accent', vars.accent);
  root.style.setProperty('--tint', vars.tint);
  root.style.setProperty('--on-tint', vars.onTint);
}

/* -------------------------------------------------------------------------- */
/* Fallback: quadrant dominant colours                                         */
/* -------------------------------------------------------------------------- */

interface Rgb {
  r: number;
  g: number;
  b: number;
}

/**
 * Splits an image into four quadrants and returns one representative colour
 * per quadrant.
 *
 * Adapted from Mengobs/MusicPlayer (`index.js`, MIT licence).
 * Copyright (C) 2022 Mengobs.
 */
export function quadrantColors(image: HTMLImageElement, colorCount = 4): Rgb[] {
  const canvas = document.createElement('canvas');
  const width = 100;
  canvas.width = width;
  canvas.height = Math.max(1, Math.round((width * image.height) / image.width));
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

  let data: ImageData;
  try {
    data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  } catch {
    return [];
  }

  const halfWidth = Math.floor(canvas.width / 2);
  const halfHeight = Math.floor(canvas.height / 2);
  const regions: Array<[number, number, number, number]> = [
    [0, 0, halfWidth, halfHeight],
    [halfWidth, 0, canvas.width, halfHeight],
    [0, halfHeight, halfWidth, canvas.height],
    [halfWidth, halfHeight, canvas.width, canvas.height],
  ];

  const regionColors: Rgb[] = [];
  for (const [x1, y1, x2, y2] of regions) {
    let r = 0;
    let g = 0;
    let b = 0;
    let count = 0;
    for (let y = y1; y < y2; y += 5) {
      for (let x = x1; x < x2; x += 5) {
        const i = (y * canvas.width + x) * 4;
        r += data.data[i] ?? 0;
        g += data.data[i + 1] ?? 0;
        b += data.data[i + 2] ?? 0;
        count += 1;
      }
    }
    if (count > 0) {
      regionColors.push({
        r: Math.round(r / count),
        g: Math.round(g / count),
        b: Math.round(b / count),
      });
    }
  }

  // Drop colours that are too close to one we already picked.
  const minDistance = 60;
  const picked: Rgb[] = [];
  for (const color of regionColors) {
    const unique = picked.every(
      (other) =>
        Math.sqrt((color.r - other.r) ** 2 + (color.g - other.g) ** 2 + (color.b - other.b) ** 2) >=
        minDistance,
    );
    if (unique) picked.push(color);
  }

  while (picked.length < colorCount && regionColors.length) {
    picked.push(regionColors[picked.length % regionColors.length]!);
  }

  return picked.slice(0, colorCount);
}

/** `rgb(r, g, b)` for a quadrant colour. */
export function rgbCss(color: Rgb, alpha = 1): string {
  return `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha})`;
}

/** Loads an image and extracts its quadrant colours. */
export function loadQuadrantColors(url: string): Promise<Rgb[]> {
  return new Promise((resolve) => {
    if (!url) {
      resolve([]);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(quadrantColors(img));
    img.onerror = () => resolve([]);
    img.src = url;
  });
}
