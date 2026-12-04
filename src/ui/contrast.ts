/** Colour contrast (WCAG 2) and readable text variants of fill colours. Pure – no React Native. */

const channels = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
};

const toHex = (rgb: number[]) => '#' + rgb.map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, '0')).join('');

/** Relative luminance of a `#rrggbb` colour. */
export function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast ratio of two `#rrggbb` colours, 1–21. */
export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function toHsl(hex: string): [number, number, number] {
  const [r, g, b] = channels(hex).map((c) => c / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

function fromHsl(h: number, s: number, l: number): string {
  if (!s) return toHex([l * 255, l * 255, l * 255]);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    t = (t + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return toHex([f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255]);
}

/** Lowest contrast of `color` against any of `backgrounds`. */
export function minContrast(color: string, backgrounds: readonly string[]): number {
  return Math.min(...backgrounds.map((b) => contrastRatio(color, b)));
}

/**
 * `color` as text on all of `backgrounds` with at least `min`:1 (WCAG AA for normal text: 4.5). Unchanged when it
 * already is; otherwise the same hue and saturation, darker (light theme) or lighter (dark theme) one percent of
 * lightness at a time, until it is.
 */
export function readableText(color: string, backgrounds: readonly string[], dark: boolean, min = 4.5): string {
  if (minContrast(color, backgrounds) >= min) return color;
  const [h, s, l] = toHsl(color);
  for (let step = 1; step <= 100; step++) {
    const next = fromHsl(h, s, Math.min(1, Math.max(0, l + (dark ? step : -step) / 100)));
    if (minContrast(next, backgrounds) >= min) return next;
  }
  return dark ? '#ffffff' : '#000000';
}

/** `#rrggbb` with an alpha (0–1) as `#rrggbbaa`. */
export function withAlpha(hex: string, alpha: number): string {
  return hex.slice(0, 7) + Math.round(alpha * 255).toString(16).padStart(2, '0');
}
