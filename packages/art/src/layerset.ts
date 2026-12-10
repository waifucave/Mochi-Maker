/**
 * Layer sets: tools for art that starts as one flat illustration and is split into transparent
 * layers outside Mochi Maker (by hand, or by an image model that an agent calls). Nothing here
 * splits a picture; these tools make the steps around the splitting checkable and repeatable:
 *
 * - `prepareBase`: is the background removed; trim, pad and scale the picture to a given size;
 * - `cropCloseUp`: a close-up of a region, with the box it came from, so that layers split from
 *   the close-up can be put back where they belong;
 * - `readLayerSet`: a working folder's `layerset.json` (the original and its layers, bottom to
 *   top), every layer placed on the original's canvas;
 * - `checkLayerSet`: is each layer cut out, does it line up with the original and with the
 *   others, is anything repeated, missing or out of place;
 * - `assembleLayerSet`: the set as a PNG folder with `layers.json`, which `art.import` takes.
 *
 * docs/illustration.md describes the workflow these belong to.
 */
import {
  Budget,
  LIMITS,
  MochiError,
  checkImageSize,
  joinPath,
  parseJson,
  readCapped,
  tooLarge,
  type FileSystem,
} from '@mochi-maker/core';
import { blankImage, checkerboard, drawImage, fitScale, type Image } from '@mochi-maker/geometry';
import { normalizeBlendMode } from './art.js';
import { decodePng, encodePng, trimImage } from './png.js';

// ---------------------------------------------------------------- types

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * What a layer is, for the checks that need to know (eyes inside the face, the iris inside the
 * eye, the stacking order). «L» is the character's left, which is the right of the picture.
 */
export const LAYER_ROLES: Record<string, string> = {
  hairBack: 'the back hair, as one complete mass (also where the head hides it)',
  body: 'the body base without hair: head, neck, torso and the limbs that are not split off',
  clothes: 'the clothes',
  face: 'the face, when it is split from the body',
  hairFront: 'the front hair (bangs and side locks in front of the face)',
  hairStrand: 'a long strand or tail of hair that will swing on its own',
  accessory: 'an accessory (ribbon, hat, glasses, jewelry)',
  eyeL: 'the whole left eye, when it is not split further',
  eyeR: 'the whole right eye, when it is not split further',
  eyeWhiteL: 'the white of the left eye',
  eyeWhiteR: 'the white of the right eye',
  irisL: 'the left iris, complete (also where the lids hide it)',
  irisR: 'the right iris, complete',
  highlightL: 'the highlight of the left eye',
  highlightR: 'the highlight of the right eye',
  lashesL: 'the lashes and lid line of the left eye',
  lashesR: 'the lashes and lid line of the right eye',
  browL: 'the left brow',
  browR: 'the right brow',
  mouth: 'the mouth, whole; several layers with this role are variants, one of them visible',
  nose: 'the nose',
  armL: 'the left arm',
  armR: 'the right arm',
  legL: 'the left leg',
  legR: 'the right leg',
  skirt: 'the skirt or the lower part of the clothes that will swing',
  other: 'anything else',
};

/** One layer in `layerset.json`. */
export interface LayerSetEntry {
  /** A PNG in the set's folder. */
  file: string;
  /** Display name (default: the file name without `.png`). */
  name?: string;
  /** One of LAYER_ROLES. */
  role?: string;
  /** Group path, such as "Head/Eye L". */
  group?: string;
  /**
   * Where the file's whole image belongs on the original's canvas, for a layer split from a
   * close-up. Without `box` and `crop`, the file must have the original's size.
   */
  box?: Box;
  /** A crop record written by `cropCloseUp` (a `.crop.json` in the set's folder), instead of `box`. */
  crop?: string;
  /**
   * Only this area of the canvas is kept; the rest of the file is dropped. For one file that
   * holds two parts (both eyes, split into left and right), and for a part cut out of a whole
   * picture (a mouth variant from a close-up that came back complete).
   */
  keep?: Box;
  /** With `keep`: pixels over which the cut's edge fades out, inside the area (default 0). */
  feather?: number;
  /** Names of other layers whose pixels are removed from this one (hair that is also in another layer). */
  without?: string[];
  /** False for a layer that is kept but not shown (a mouth variant); default true. */
  visible?: boolean;
  opacity?: number;
  blendMode?: string;
  clipped?: boolean;
}

export interface LayerSetFile {
  /** The base picture the layers were split from, a PNG in the set's folder. */
  original: string;
  /** Bottom to top. */
  layers: LayerSetEntry[];
}

export type CheckName =
  | 'file'
  | 'size'
  | 'opaque'
  | 'lean'
  | 'empty'
  | 'name'
  | 'role'
  | 'wholePicture'
  | 'canvasBounds'
  | 'leftovers'
  | 'haze'
  | 'shifted'
  | 'mismatch'
  | 'outside'
  | 'crownRing'
  | 'uncovered'
  | 'differs'
  | 'duplicate'
  | 'inside'
  | 'side'
  | 'order';

export interface Finding {
  check: CheckName;
  severity: 'error' | 'warning';
  /** The layer it is about, by name. */
  layer?: string;
  /** The other layer of a pair. */
  other?: string;
  message: string;
  details?: Record<string, unknown>;
}

/** A layer placed on the original's canvas. */
export interface PlacedLayer {
  file: string;
  name: string;
  role?: string;
  group: string[];
  visible: boolean;
  opacity: number;
  blendMode: string;
  clipped: boolean;
  /** Canvas position of `image`'s top-left pixel. */
  x: number;
  y: number;
  /** Trimmed to its pixels; null when the layer is empty or could not be placed. */
  image: Image | null;
  /** The file's own size, and where its whole image belongs on the canvas. */
  fileSize: { width: number; height: number };
  box: Box;
  /** True when the layer came from a close-up (`box` or `crop`). */
  closeUp: boolean;
}

export interface LayerSet {
  /** The set's folder. */
  dir: string;
  originalFile: string;
  original: Image;
  /** Bottom to top. */
  layers: PlacedLayer[];
  /** What reading found: files that are missing, of the wrong size, opaque or empty. */
  findings: Finding[];
}

export interface LayerReport {
  name: string;
  file: string;
  role?: string;
  visible: boolean;
  /** Its pixels' bounds on the canvas; null when it has none. */
  bounds: Box | null;
  /** Pixels with alpha at or above one half. */
  pixels: number;
  /** Of those, the ones no layer above covers. */
  visiblePixels: number;
  /** File pixels per canvas pixel: above 1 for a layer split from an enlarged close-up. */
  scale: number;
}

export interface LayerSetReport {
  /** True when no finding is an error. */
  ok: boolean;
  canvas: { width: number; height: number };
  layers: LayerReport[];
  coverage: {
    /** The original's pixels (alpha at or above one half). */
    original: number;
    /** Of those, the share the visible layers cover. */
    covered: number;
    /** The original's pixels that no layer covers. */
    uncovered: number;
    /** Layer pixels that show where the original has nothing. */
    outside: number;
    /** The share of covered pixels whose color differs clearly from the original's. */
    differing: number;
  };
  findings: Finding[];
}

export interface CheckOptions {
  /** A channel difference above this (0–255) counts as a different color (default 40). */
  colorTolerance?: number;
  /** How far a layer may be found moved, in canvas pixels (default 2 % of the longer side, at least 8). */
  maxShift?: number;
}

// ---------------------------------------------------------------- pixels

const SOLID = 250;
const HALF = 128;
const FAINT = 32;

const round = (v: number, digits = 4) => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};
const pct = (v: number) => `${round(v * 100, v < 0.01 ? 2 : 1)} %`;

/**
 * A wanted size: both sides or neither, whole numbers of at least 1, within the image caps.
 * Checked before anything is allocated for it.
 */
function wantedSize(
  o: { width?: number; height?: number },
  what: string,
): { width: number; height: number } | undefined {
  if (o.width === undefined && o.height === undefined) return undefined;
  if (o.width === undefined || o.height === undefined)
    throw new MochiError('E_SCHEMA', 'A size needs both a width and a height.', {
      path: 'args.size',
    });
  if (!Number.isInteger(o.width) || !Number.isInteger(o.height) || o.width < 1 || o.height < 1)
    throw new MochiError(
      'E_RANGE',
      `${what}'s size must be whole numbers of at least 1 (got ${o.width} × ${o.height}).`,
      { path: 'args.size' },
    );
  checkImageSize(o.width, o.height, what);
  return { width: o.width, height: o.height };
}

/**
 * A box on a canvas, in whole pixels (values are rounded: a canvas has no half pixels), refused
 * when it is larger than an image may be or lies farther from the canvas than an image is wide:
 * no box makes a reader allocate past the caps.
 */
function wholeBox(b: Box, what: string, path: string): Box {
  if (![b.x, b.y, b.width, b.height].every(Number.isFinite) || !(b.width > 0 && b.height > 0))
    throw new MochiError(
      'E_RANGE',
      `${what} needs finite numbers, and a width and a height above 0.`,
      { path },
    );
  const box = {
    x: Math.round(b.x),
    y: Math.round(b.y),
    width: Math.max(1, Math.round(b.width)),
    height: Math.max(1, Math.round(b.height)),
  };
  // Its size first: a box that is too large is also far away, and the size is what to say.
  checkImageSize(box.width, box.height, what);
  if (Math.abs(box.x) > LIMITS.imageSide || Math.abs(box.y) > LIMITS.imageSide)
    throw new MochiError(
      'E_RANGE',
      `${what} is at (${box.x}, ${box.y}), farther from the picture than ${LIMITS.imageSide} pixels.`,
      { path },
    );
  return box;
}

function boxOf(l: { x: number; y: number; image: Image | null }): Box | null {
  return l.image ? { x: l.x, y: l.y, width: l.image.width, height: l.image.height } : null;
}

function intersect(a: Box, b: Box): Box | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.width, b.x + b.width) - x;
  const h = Math.min(a.y + a.height, b.y + b.height) - y;
  return w > 0 && h > 0 ? { x, y, width: w, height: h } : null;
}

function grow(b: Box, f: number): Box {
  const dx = b.width * f;
  const dy = b.height * f;
  return { x: b.x - dx, y: b.y - dy, width: b.width + 2 * dx, height: b.height + 2 * dy };
}

/** The largest channel difference between two pixels' colors. */
function colorDiff(a: Uint8Array, i: number, b: Uint8Array, j: number): number {
  return Math.max(
    Math.abs(a[i]! - b[j]!),
    Math.abs(a[i + 1]! - b[j + 1]!),
    Math.abs(a[i + 2]! - b[j + 2]!),
  );
}

/**
 * An image at another size: averaged over the source pixels each new pixel covers when it gets
 * smaller, interpolated between neighbors when it gets larger. Colors are weighted by alpha.
 */
export function resampleImage(src: Image, width: number, height: number): Image {
  if (width === src.width && height === src.height) return src;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1)
    throw new MochiError(
      'E_RANGE',
      `An image's size must be whole numbers of at least 1 (got ${width} × ${height}).`,
    );
  checkImageSize(width, height, 'A resampled image');
  /** Per output position: the source positions and their weights. */
  const taps = (from: number, to: number) => {
    const r = from / to;
    const out: { at: number[]; w: number[] }[] = [];
    for (let i = 0; i < to; i++) {
      const at: number[] = [];
      const w: number[] = [];
      if (r > 1) {
        const a = i * r;
        const b = (i + 1) * r;
        for (let s = Math.floor(a); s < Math.min(from, Math.ceil(b)); s++) {
          at.push(s);
          w.push((Math.min(b, s + 1) - Math.max(a, s)) / r);
        }
      } else {
        const c = (i + 0.5) * r - 0.5;
        const s0 = Math.floor(c);
        const t = c - s0;
        at.push(Math.max(0, Math.min(from - 1, s0)), Math.max(0, Math.min(from - 1, s0 + 1)));
        w.push(1 - t, t);
      }
      out.push({ at, w });
    }
    return out;
  };
  const tx = taps(src.width, width);
  const ty = taps(src.height, height);
  // Horizontal pass into premultiplied floats, then vertical.
  const mid = new Float32Array(width * src.height * 4);
  for (let y = 0; y < src.height; y++)
    for (let x = 0; x < width; x++) {
      const t = tx[x]!;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = 0; k < t.at.length; k++) {
        const i = 4 * (y * src.width + t.at[k]!);
        const pa = (src.data[i + 3]! / 255) * t.w[k]!;
        r += src.data[i]! * pa;
        g += src.data[i + 1]! * pa;
        b += src.data[i + 2]! * pa;
        a += pa;
      }
      mid.set([r, g, b, a], 4 * (y * width + x));
    }
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const t = ty[y]!;
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = 0; k < t.at.length; k++) {
        const i = 4 * (t.at[k]! * width + x);
        const w = t.w[k]!;
        r += mid[i]! * w;
        g += mid[i + 1]! * w;
        b += mid[i + 2]! * w;
        a += mid[i + 3]! * w;
      }
      if (a <= 0) continue;
      const o = 4 * (y * width + x);
      out[o] = Math.round(Math.min(255, r / a));
      out[o + 1] = Math.round(Math.min(255, g / a));
      out[o + 2] = Math.round(Math.min(255, b / a));
      out[o + 3] = Math.round(Math.min(1, a) * 255);
    }
  }
  return { width, height, data: out };
}

/** A box of an image as its own image; the parts outside the image are transparent. */
export function cropImage(src: Image, at: Box): Image {
  const box = wholeBox(at, 'The box', 'args.box');
  const out = blankImage(box.width, box.height);
  const x0 = Math.max(0, box.x);
  const x1 = Math.min(src.width, box.x + box.width);
  for (let y = Math.max(0, box.y); y < Math.min(src.height, box.y + box.height); y++)
    if (x1 > x0)
      out.data.set(
        src.data.subarray(4 * (y * src.width + x0), 4 * (y * src.width + x1)),
        4 * ((y - box.y) * box.width + (x0 - box.x)),
      );
  return out;
}

/** The share of pixels that are not solid, and the color of the corners when they agree. */
function transparency(img: Image): { share: number; corner: string | null } {
  let n = 0;
  const total = img.width * img.height;
  for (let i = 0; i < total; i++) if (img.data[4 * i + 3]! < SOLID) n++;
  const at = (x: number, y: number) => 4 * (y * img.width + x);
  const corners = [
    at(0, 0),
    at(img.width - 1, 0),
    at(0, img.height - 1),
    at(img.width - 1, img.height - 1),
  ];
  const same = corners.every(
    (c) => img.data[c + 3]! >= SOLID && colorDiff(img.data, c, img.data, corners[0]!) <= 8,
  );
  const c = corners[0]!;
  const hex = (v: number) => v.toString(16).padStart(2, '0');
  return {
    share: n / total,
    corner: same ? `#${hex(img.data[c]!)}${hex(img.data[c + 1]!)}${hex(img.data[c + 2]!)}` : null,
  };
}

/** Connected areas (touching by a side or a corner) of the pixels where `on` is 1. Clears `on`. */
function components(
  on: Uint8Array,
  w: number,
  h: number,
): { area: number; box: Box; first: number }[] {
  const out: { area: number; box: Box; first: number }[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (!on[start]) continue;
    on[start] = 0;
    stack.push(start);
    let area = 0;
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w;
      const y = (p - x) / w;
      area++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const q = ny * w + nx;
          if (on[q]) {
            on[q] = 0;
            stack.push(q);
          }
        }
    }
    out.push({
      area,
      box: { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 },
      first: start,
    });
  }
  return out.sort((a, b) => b.area - a.area);
}

/** `on` grown by `r` pixels in every direction (a square neighborhood). */
function dilate(on: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const mid = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let last = -Infinity;
    for (let x = 0; x < w; x++) {
      if (on[y * w + x]) last = x;
      if (x - last <= r) mid[y * w + x] = 1;
    }
    last = Infinity;
    for (let x = w - 1; x >= 0; x--) {
      if (on[y * w + x]) last = x;
      if (last - x <= r) mid[y * w + x] = 1;
    }
  }
  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let last = -Infinity;
    for (let y = 0; y < h; y++) {
      if (mid[y * w + x]) last = y;
      if (y - last <= r) out[y * w + x] = 1;
    }
    last = Infinity;
    for (let y = h - 1; y >= 0; y--) {
      if (mid[y * w + x]) last = y;
      if (last - y <= r) out[y * w + x] = 1;
    }
  }
  return out;
}

/**
 * How far a figure's outline leans from upright, in degrees (positive: its top is to the right
 * of its bottom): the slope of a line through the middle of its pixels, row by row. It is the
 * outline's lean and nothing more; it does not see which way a figure faces.
 */
function leanOf(img: Image): number {
  const { width: w, height: h, data } = img;
  let n = 0;
  let sy = 0;
  let sx = 0;
  let syy = 0;
  let sxy = 0;
  for (let y = 0; y < h; y++) {
    let x0 = -1;
    let x1 = -1;
    for (let x = 0; x < w; x++)
      if (data[4 * (y * w + x) + 3]! >= HALF) {
        if (x0 < 0) x0 = x;
        x1 = x;
      }
    if (x0 < 0) continue;
    const mid = (x0 + x1) / 2;
    n++;
    sy += y;
    sx += mid;
    syy += y * y;
    sxy += y * mid;
  }
  const spread = n * syy - sy * sy;
  if (n < 16 || spread === 0) return 0;
  // x grows by `slope` per row downward: a top to the right of the bottom is a negative slope.
  const slope = (n * sxy - sy * sx) / spread;
  return (-Math.atan(slope) * 180) / Math.PI;
}

// ---------------------------------------------------------------- prepare and crop

export interface PrepareOptions {
  /** The size to make, usually the size the image model returns; without it, only trimmed and padded. */
  width?: number;
  height?: number;
  /** Room around the picture, as a share of its longer side (default 0.04). */
  margin?: number;
}

export interface PrepareResult {
  image: Image;
  /** The picture's pixels in the source. */
  content: Box;
  /** Source pixels to output pixels: out = (source − offset) × scale. */
  scale: number;
  offset: { x: number; y: number };
  findings: Finding[];
}

/**
 * The base picture for splitting: its transparent border trimmed, a margin added, and, with a
 * size, scaled to fit it exactly, so that nothing is rescaled between the calls of an image model
 * that returns that size. A picture without transparency is reported: its background is still there.
 */
export function prepareBase(src: Image, o: PrepareOptions = {}): PrepareResult {
  const findings: Finding[] = [];
  const size = wantedSize(o, 'The prepared picture');
  const margin = o.margin ?? 0.04;
  if (!Number.isFinite(margin) || margin < 0 || margin > 1)
    throw new MochiError(
      'E_RANGE',
      `The margin is a share of the picture's longer side, from 0 to 1 (got ${o.margin}).`,
      { path: 'args.margin' },
    );
  const t = transparency(src);
  if (t.share < 0.001)
    findings.push({
      check: 'opaque',
      severity: 'error',
      message: `The picture has no transparent pixels${t.corner ? ` (its corners are ${t.corner})` : ''}: its background is still there. Remove the background first; the layers are checked against this picture's outline.`,
    });
  const lean = leanOf(src);
  if (Math.abs(lean) > 5)
    findings.push({
      check: 'lean',
      severity: 'warning',
      message: `The figure leans ${round(Math.abs(lean), 1)}° to the ${lean > 0 ? 'right' : 'left'} of upright, by the middle of its outline row by row. A figure to rig stands upright, facing front; if this one is tilted or turned, have it redrawn in that pose first. (This measures the outline only: hair blown to one side leans too, and a turned head does not.)`,
      details: { degrees: round(lean, 1) },
    });
  const trimmed = trimImage(src);
  if (!trimmed)
    throw new MochiError('E_ASSET_FORMAT', 'The picture is fully transparent.', {
      path: 'args.path',
    });
  const content = {
    x: trimmed.x,
    y: trimmed.y,
    width: trimmed.image.width,
    height: trimmed.image.height,
  };
  const pad = Math.round(Math.max(content.width, content.height) * margin);
  let box: Box = {
    x: content.x - pad,
    y: content.y - pad,
    width: content.width + 2 * pad,
    height: content.height + 2 * pad,
  };
  if (!size)
    return {
      image: cropImage(src, box),
      content,
      scale: 1,
      offset: { x: box.x, y: box.y },
      findings,
    };
  // Widen the box to the target's shape, centered, then scale it to the target's size.
  const aspect = size.width / size.height;
  if (box.width / box.height < aspect) {
    const w = Math.round(box.height * aspect);
    box = { ...box, x: box.x - Math.round((w - box.width) / 2), width: w };
  } else {
    const h = Math.round(box.width / aspect);
    box = { ...box, y: box.y - Math.round((h - box.height) / 2), height: h };
  }
  // A long, thin target makes the box far larger than the picture: refused before it is cut.
  box = wholeBox(
    box,
    `The picture's area at the shape of ${size.width} × ${size.height}`,
    'args.size',
  );
  const scale = size.width / box.width;
  if (scale > 1.5)
    findings.push({
      check: 'size',
      severity: 'warning',
      message: `The picture is enlarged ${round(scale, 2)} times to fill ${size.width} × ${size.height}; it will be soft. A larger source picture gives sharper layers.`,
      details: { scale: round(scale) },
    });
  return {
    image: resampleImage(cropImage(src, box), size.width, size.height),
    content,
    scale,
    offset: { x: box.x, y: box.y },
    findings,
  };
}

export const CROP_FORMAT = 'mochi-maker-crop';

/** What `cropCloseUp` records next to a close-up, so its layers can be put back. */
export interface CropRecord {
  format: typeof CROP_FORMAT;
  version: 1;
  /** The picture the close-up was cut from. */
  source: string;
  canvas: { width: number; height: number };
  /** The close-up's area on the source's canvas; it may reach past the canvas. */
  box: Box;
  /** The close-up's size in pixels. */
  size: { width: number; height: number };
}

export interface CropOptions {
  /** Room around the box: pixels, or a share of its longer side when below 1 (default 0.15). */
  pad?: number;
  /** The close-up's size, usually the size the image model returns; the box is widened to its shape. */
  width?: number;
  height?: number;
}

/**
 * A close-up of a region of the picture: the box with room around it, widened to the wanted shape
 * and, with a size, enlarged to it. Returns the area it covers on the picture's canvas, which is
 * what puts a layer split from the close-up back in its place (`box` in `layerset.json`).
 */
export function cropCloseUp(
  src: Image,
  region: Box,
  o: CropOptions = {},
): { image: Image; box: Box } {
  const size = wantedSize(o, 'The close-up');
  const area = wholeBox(
    {
      x: Math.floor(region.x),
      y: Math.floor(region.y),
      width: Math.ceil(region.width),
      height: Math.ceil(region.height),
    },
    'The box',
    'args.box',
  );
  if (!intersect(area, { x: 0, y: 0, width: src.width, height: src.height }))
    throw new MochiError(
      'E_RANGE',
      `The box is outside the picture (${src.width} × ${src.height}).`,
      { path: 'args.box' },
    );
  const p = o.pad ?? 0.15;
  if (!Number.isFinite(p) || p < 0 || p > LIMITS.imageSide)
    throw new MochiError(
      'E_RANGE',
      `The room around the box is a share of it below 1, or pixels up to ${LIMITS.imageSide} (got ${o.pad}).`,
      { path: 'args.pad' },
    );
  const pad = Math.round(p < 1 ? Math.max(area.width, area.height) * p : p);
  let box: Box = {
    x: area.x - pad,
    y: area.y - pad,
    width: area.width + 2 * pad,
    height: area.height + 2 * pad,
  };
  if (size) {
    const aspect = size.width / size.height;
    if (box.width / box.height < aspect) {
      const w = Math.round(box.height * aspect);
      box = { ...box, x: box.x - Math.round((w - box.width) / 2), width: w };
    } else {
      const h = Math.round(box.width / aspect);
      box = { ...box, y: box.y - Math.round((h - box.height) / 2), height: h };
    }
  }
  // Keep the box inside the picture where it fits.
  if (box.width <= src.width) box.x = Math.max(0, Math.min(src.width - box.width, box.x));
  if (box.height <= src.height) box.y = Math.max(0, Math.min(src.height - box.height, box.y));
  // With its room and its shape the box may be far larger than asked: checked before it is cut.
  box = wholeBox(box, "The close-up's area", 'args.box');
  const cut = cropImage(src, box);
  return {
    image: size ? resampleImage(cut, size.width, size.height) : cut,
    box,
  };
}

// ---------------------------------------------------------------- reading a set

export const LAYERSET_FILE = 'layerset.json';

/** The blend modes a layer may name (as art files name them, normalized). */
const BLEND_MODES = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
  'linear-dodge',
  'linear-burn',
  'pass-through',
];

const isBox = (b: unknown): b is Box =>
  typeof b === 'object' &&
  b !== null &&
  (['x', 'y', 'width', 'height'] as const).every((k) =>
    Number.isFinite((b as Record<string, unknown>)[k]),
  ) &&
  (b as Box).width > 0 &&
  (b as Box).height > 0;

/** A file name inside the set's folder: relative, without `..`. */
function inside(dir: string, file: unknown, what: string): string {
  if (
    typeof file !== 'string' ||
    file === '' ||
    /^([A-Za-z]:|[\\/])/.test(file) ||
    file.split(/[\\/]/).includes('..')
  )
    throw new MochiError(
      'E_ASSET_FORMAT',
      `${what} must name a file inside the set's folder, by a relative path without "..".`,
    );
  return joinPath(dir, file.split('\\').join('/'));
}

async function readJson(fs: FileSystem, path: string): Promise<unknown> {
  const text = new TextDecoder().decode(await readCapped(fs, path, LIMITS.projectFileBytes));
  try {
    return parseJson(text);
  } catch {
    throw new MochiError('E_ASSET_FORMAT', `${path} is not valid JSON.`);
  }
}

/** Reads a crop record (`.crop.json`). */
export async function readCropRecord(fs: FileSystem, path: string): Promise<CropRecord> {
  const j = (await readJson(fs, path)) as Partial<CropRecord> | null;
  const whole = (v: unknown): v is { width: number; height: number } =>
    typeof v === 'object' &&
    v !== null &&
    Number.isInteger((v as Box).width) &&
    Number.isInteger((v as Box).height) &&
    (v as Box).width >= 1 &&
    (v as Box).height >= 1;
  if (
    typeof j !== 'object' ||
    j === null ||
    j.format !== CROP_FORMAT ||
    j.version !== 1 ||
    !isBox(j.box) ||
    !whole(j.canvas) ||
    !whole(j.size)
  )
    throw new MochiError(
      'E_ASSET_FORMAT',
      `${path} is not a crop record (written next to a close-up by the crop tool): it needs "format": "${CROP_FORMAT}", "version": 1, and "canvas", "box" and "size" with whole-pixel sizes.`,
    );
  checkImageSize(j.canvas.width, j.canvas.height, `${path}'s canvas`);
  checkImageSize(j.size.width, j.size.height, `${path}'s close-up`);
  return {
    format: CROP_FORMAT,
    version: 1,
    source: typeof j.source === 'string' ? j.source : '',
    canvas: { width: j.canvas.width, height: j.canvas.height },
    box: wholeBox(j.box, `${path}'s box`, 'box'),
    size: { width: j.size.width, height: j.size.height },
  };
}

/**
 * Reads a layer set: a folder holding `layerset.json`, or that file. Every layer is decoded and
 * placed on the original's canvas (a layer from a close-up is brought back to its box's size).
 * Problems with single files are findings, not refusals, so that one bad layer does not hide the
 * others' results; a set that cannot be read at all is refused.
 */
export async function readLayerSet(fs: FileSystem, path: string): Promise<LayerSet> {
  if (!(await fs.exists(path)))
    throw new MochiError('E_NOT_FOUND', `${path} does not exist.`, { path: 'args.path' });
  const file = /\.json$/i.test(path) ? path : joinPath(path, LAYERSET_FILE);
  const dir = /\.json$/i.test(path) ? path.replace(/[\\/]?[^\\/]*$/, '') || '.' : path;
  if (!(await fs.exists(file)))
    throw new MochiError(
      'E_NOT_FOUND',
      `${dir} has no ${LAYERSET_FILE}. It lists the original and the layers, bottom to top: {"original": "base.png", "layers": [{"file": "hair-back.png", "name": "Hair back", "role": "hairBack"}]}.`,
      { path: 'args.path' },
    );
  const json = (await readJson(fs, file)) as Partial<LayerSetFile> | null;
  if (!json || typeof json.original !== 'string' || !Array.isArray(json.layers))
    throw new MochiError(
      'E_ASSET_FORMAT',
      `${file} must have "original" (a PNG's name) and "layers" (a list, bottom to top).`,
    );
  if (json.layers.length === 0) throw new MochiError('E_ASSET_FORMAT', `${file} lists no layers.`);
  if (json.layers.length > LIMITS.layers)
    throw tooLarge(file, json.layers.length, LIMITS.layers, 'layers');
  const originalPath = inside(dir, json.original, `${file}: "original"`);
  if (!(await fs.exists(originalPath)))
    throw new MochiError('E_NOT_FOUND', `The original, ${originalPath}, does not exist.`);
  const pixels = new Budget(LIMITS.layerPixels, `${dir}'s layers, together,`, 'pixels');
  const original = decodePng(
    await readCapped(fs, originalPath, LIMITS.fileBytes, json.original),
    json.original,
    pixels,
  );
  const W = original.width;
  const H = original.height;
  const canvas = { x: 0, y: 0, width: W, height: H };

  const findings: Finding[] = [];
  const t = transparency(original);
  if (t.share < 0.001)
    findings.push({
      check: 'opaque',
      severity: 'error',
      message: `The original, ${json.original}, has no transparent pixels: its background is still there, so the layers cannot be checked against its outline. Remove the background first.`,
    });
  const layers: PlacedLayer[] = [];
  const names = new Map<string, number>();
  const crops = new Map<string, CropRecord>();
  for (const [i, e] of json.layers.entries()) {
    if (typeof e !== 'object' || e === null)
      throw new MochiError('E_ASSET_FORMAT', `${file}: layer ${i + 1} must be an object.`);
    const layerPath = inside(dir, e.file, `${file}: layer ${i + 1}'s "file"`);
    // Every field is what it says, or the set is refused: what is read here goes on to layers.json.
    const wrong = (field: string, want: string): never => {
      throw new MochiError(
        'E_ASSET_FORMAT',
        `${file}: layer ${i + 1} (${e.file}): "${field}" must be ${want} (got ${JSON.stringify((e as unknown as Record<string, unknown>)[field])}).`,
      );
    };
    for (const k of ['name', 'role', 'group', 'crop', 'blendMode'] as const)
      if (e[k] !== undefined && typeof e[k] !== 'string') wrong(k, 'a string');
    for (const k of ['visible', 'clipped'] as const)
      if (e[k] !== undefined && typeof e[k] !== 'boolean') wrong(k, 'true or false');
    if (e.keep !== undefined && !isBox(e.keep))
      wrong('keep', 'a box {"x", "y", "width", "height"} on the original\'s canvas');
    if (
      e.feather !== undefined &&
      (typeof e.feather !== 'number' || !(e.feather >= 0 && e.feather <= 256))
    )
      wrong('feather', 'a number of pixels from 0 to 256');
    if (e.feather !== undefined && e.keep === undefined)
      throw new MochiError(
        'E_ASSET_FORMAT',
        `${file}: layer ${i + 1} (${e.file}): "feather" softens the edge of "keep", and there is no "keep".`,
      );
    if (
      e.without !== undefined &&
      (!Array.isArray(e.without) || e.without.some((n) => typeof n !== 'string'))
    )
      wrong('without', 'a list of layer names');
    if (
      e.opacity !== undefined &&
      (typeof e.opacity !== 'number' || !(e.opacity >= 0 && e.opacity <= 1))
    )
      wrong('opacity', 'a number from 0 to 1');
    const blendMode = normalizeBlendMode(e.blendMode);
    if (!BLEND_MODES.includes(blendMode)) wrong('blendMode', `one of ${BLEND_MODES.join(', ')}`);
    const name = typeof e.name === 'string' && e.name ? e.name : e.file.replace(/\.png$/i, '');
    names.set(name, (names.get(name) ?? 0) + 1);
    const placed: PlacedLayer = {
      file: e.file,
      name,
      ...(e.role !== undefined ? { role: e.role } : {}),
      group: typeof e.group === 'string' ? e.group.split('/').filter(Boolean) : [],
      visible: e.visible ?? true,
      opacity: e.opacity ?? 1,
      blendMode,
      clipped: e.clipped ?? false,
      x: 0,
      y: 0,
      image: null,
      fileSize: { width: 0, height: 0 },
      box: canvas,
      closeUp: false,
    };
    layers.push(placed);
    if (placed.role !== undefined && !(placed.role in LAYER_ROLES))
      findings.push({
        check: 'role',
        severity: 'warning',
        layer: name,
        message: `"${name}" has the role "${placed.role}", which is not one the checks know (${Object.keys(LAYER_ROLES).join(', ')}).`,
      });
    if (e.box !== undefined && e.crop !== undefined)
      throw new MochiError(
        'E_ASSET_FORMAT',
        `${file}: layer "${name}" has both "box" and "crop"; give one.`,
      );
    if (e.box !== undefined) {
      if (!isBox(e.box))
        throw new MochiError(
          'E_ASSET_FORMAT',
          `${file}: layer "${name}": "box" is {"x", "y", "width", "height"} in the original's pixels.`,
        );
      placed.box = wholeBox(e.box, `${file}: layer "${name}"'s box`, 'box');
      placed.closeUp = true;
    } else if (e.crop !== undefined) {
      const cropPath = inside(dir, e.crop, `${file}: layer "${name}"'s "crop"`);
      if (!(await fs.exists(cropPath))) {
        findings.push({
          check: 'file',
          severity: 'error',
          layer: name,
          message: `"${name}": its crop record ${e.crop} does not exist.`,
        });
        continue;
      }
      let record = crops.get(cropPath);
      if (!record) crops.set(cropPath, (record = await readCropRecord(fs, cropPath)));
      if (record.canvas.width !== W || record.canvas.height !== H) {
        findings.push({
          check: 'size',
          severity: 'error',
          layer: name,
          message: `"${name}": its close-up was cut from a ${record.canvas.width} × ${record.canvas.height} picture, but the original is ${W} × ${H}. Cut the close-up from the original.`,
        });
        continue;
      }
      placed.box = record.box;
      placed.closeUp = true;
    }
    if (!(await fs.exists(layerPath))) {
      findings.push({
        check: 'file',
        severity: 'error',
        layer: name,
        message: `"${name}": ${e.file} does not exist.`,
      });
      continue;
    }
    const img = decodePng(
      await readCapped(fs, layerPath, LIMITS.fileBytes, e.file),
      e.file,
      pixels,
    );
    placed.fileSize = { width: img.width, height: img.height };
    const tr = transparency(img);
    // A whole picture is what a cut-out area is taken from; without one it is not a layer.
    if (tr.share < 0.001 && e.keep === undefined) {
      findings.push({
        check: 'opaque',
        severity: 'error',
        layer: name,
        message: `"${name}" has no transparent pixels${tr.corner ? ` (its corners are ${tr.corner})` : ''}: it is a whole picture, not a cut-out layer. Ask for the layer alone on a transparent background.`,
      });
      continue;
    }
    const box = placed.box;
    let fitted = img;
    if (img.width !== box.width || img.height !== box.height) {
      const off = Math.abs(img.width / img.height / (box.width / box.height) - 1);
      if (off > 0.02) {
        findings.push({
          check: 'size',
          severity: 'error',
          layer: name,
          message: placed.closeUp
            ? `"${name}" is ${img.width} × ${img.height}, which is not the shape of its close-up's box (${box.width} × ${box.height}); it was stretched or cropped on the way, and cannot be put back.`
            : `"${name}" is ${img.width} × ${img.height}, but the original is ${W} × ${H}. Every layer must come back on the original's canvas; for a layer from a close-up, give its "box" or "crop".`,
          details: { file: placed.fileSize, expected: { width: box.width, height: box.height } },
        });
        continue;
      }
      if (!placed.closeUp)
        findings.push({
          check: 'size',
          severity: 'error',
          layer: name,
          message: `"${name}" is ${img.width} × ${img.height}, but the original is ${W} × ${H}: it was rescaled on the way (${round(img.width / W, 3)} times). It is scaled back for the checks; fit the original to the size the image model returns, so that nothing is rescaled.`,
          details: { file: placed.fileSize, expected: { width: W, height: H } },
        });
      fitted = resampleImage(img, Math.round(box.width), Math.round(box.height));
    }
    // Onto the canvas: clip what reaches past it, then trim.
    const bx = Math.round(box.x);
    const by = Math.round(box.y);
    const on =
      bx === 0 && by === 0 && fitted.width === W && fitted.height === H
        ? fitted
        : cropImage(fitted, { x: -bx, y: -by, width: W, height: H });
    if (e.keep !== undefined) {
      const k = wholeBox(e.keep, `${file}: layer "${name}"'s keep`, 'keep');
      const f = Math.min(e.feather ?? 0, k.width / 2, k.height / 2);
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          // How far inside the area the pixel is, from its nearest edge.
          const depth = Math.min(x - k.x, k.x + k.width - 1 - x, y - k.y, k.y + k.height - 1 - y);
          const i = 4 * (y * W + x) + 3;
          if (depth < 0) on.data[i] = 0;
          else if (depth < f) on.data[i] = Math.round((on.data[i]! * (depth + 0.5)) / f);
        }
    }
    const trimmed = trimImage(on);
    if (!trimmed) {
      findings.push({
        check: 'empty',
        severity: 'error',
        layer: name,
        message: `"${name}" is fully transparent${placed.closeUp ? ' on the canvas' : ''}.`,
      });
      continue;
    }
    placed.x = trimmed.x;
    placed.y = trimmed.y;
    placed.image = trimmed.image;
  }
  // Pixels of other layers taken out of a layer, with a few pixels around them. Every layer is
  // taken as it was read, so the result does not depend on the order of the list; two layers
  // each without the other would leave their shared pixels in neither, and are refused.
  const reach = Math.max(2, Math.round(Math.max(W, H) * 0.004));
  const wants = new Map<PlacedLayer, PlacedLayer[]>();
  for (const [i, e] of json.layers.entries()) {
    const l = layers[i]!;
    if (!e.without?.length) continue;
    if (e.without.length > json.layers.length)
      throw new MochiError(
        'E_ASSET_FORMAT',
        `${file}: layer "${l.name}": "without" lists ${e.without.length} names, more than the set has layers.`,
      );
    const others: PlacedLayer[] = [];
    for (const other of new Set(e.without)) {
      const o = layers.find((x) => x.name === other);
      if (!o || o === l)
        throw new MochiError(
          'E_ASSET_FORMAT',
          `${file}: layer "${l.name}": "without" names "${other}", which is ${o ? 'the layer itself' : 'not a layer of the set'}.`,
        );
      others.push(o);
    }
    wants.set(l, others);
  }
  for (const [l, others] of wants)
    for (const o of others)
      if (wants.get(o)?.includes(l))
        throw new MochiError(
          'E_ASSET_FORMAT',
          `${file}: "${l.name}" is without "${o.name}" and "${o.name}" is without "${l.name}": what they share would be in neither. Take it out of one of them.`,
        );
  const grown = new Map<PlacedLayer, Uint8Array>();
  for (const o of new Set([...wants.values()].flat())) {
    if (!o.image) continue;
    const on = new Uint8Array(W * H);
    for (let y = 0; y < o.image.height; y++)
      for (let x = 0; x < o.image.width; x++)
        if (o.image.data[4 * (y * o.image.width + x) + 3]! >= FAINT)
          on[(o.y + y) * W + o.x + x] = 1;
    grown.set(o, dilate(on, W, H, reach));
  }
  for (const [l, others] of wants) {
    if (!l.image) continue;
    const full = cropImage(l.image, { x: -l.x, y: -l.y, width: W, height: H });
    for (const o of others) {
      const mask = grown.get(o);
      if (mask) for (let p = 0; p < W * H; p++) if (mask[p]) full.data[4 * p + 3] = 0;
    }
    const t = trimImage(full);
    l.image = t ? t.image : null;
    l.x = t ? t.x : 0;
    l.y = t ? t.y : 0;
    if (!t)
      findings.push({
        check: 'empty',
        severity: 'error',
        layer: l.name,
        message: `"${l.name}" has nothing left without ${others.map((o) => `"${o.name}"`).join(', ')}.`,
      });
  }
  for (const [name, n] of names)
    if (n > 1)
      findings.push({
        check: 'name',
        severity: 'error',
        layer: name,
        message: `${n} layers are named "${name}". Give each its own name: meshes are named after their layers, and a re-import finds layers by name.`,
      });
  return { dir, originalFile: json.original, original, layers, findings };
}

// ---------------------------------------------------------------- checks

/** The visible layers composited on the original's canvas (normal blending, layer opacity). */
export function compositeLayerSet(set: LayerSet): Image {
  const out = blankImage(set.original.width, set.original.height);
  for (const l of set.layers)
    if (l.visible && l.image) drawImage(out, l.image, l.x, l.y, 1, l.opacity);
  return out;
}

/** Roles a layer must lie inside, first present wins; `min`: the share of its pixels inside. */
const INSIDE: { roles: string[]; hosts: (side: string) => string[]; min: number }[] = [
  {
    roles: ['eyeL', 'eyeR', 'eyeWhiteL', 'eyeWhiteR', 'mouth', 'nose'],
    hosts: () => ['face', 'body'],
    min: 0.9,
  },
  { roles: ['browL', 'browR'], hosts: () => ['face', 'body'], min: 0.5 },
  { roles: ['irisL', 'irisR'], hosts: (s) => [`eyeWhite${s}`, `eye${s}`], min: 0.5 },
];
/** Roles whose center must be in another's bounds, grown by a share of their size. */
const NEAR: { roles: string[]; hosts: (side: string) => string[]; grow: number }[] = [
  {
    roles: ['highlightL', 'highlightR'],
    hosts: (s) => [`iris${s}`, `eyeWhite${s}`, `eye${s}`],
    grow: 0.2,
  },
  {
    roles: ['lashesL', 'lashesR'],
    hosts: (s) => [`eyeWhite${s}`, `iris${s}`, `eye${s}`],
    grow: 0.5,
  },
  { roles: ['irisL', 'irisR'], hosts: (s) => [`eyeWhite${s}`, `eye${s}`], grow: 0 },
];
/** Stacking: the first role belongs below the second. */
const BELOW: [string, string][] = [
  ['hairBack', 'body'],
  ['hairBack', 'face'],
  ['hairBack', 'hairFront'],
  ['body', 'face'],
  ['body', 'hairFront'],
  ['face', 'hairFront'],
  ...['L', 'R'].flatMap((s): [string, string][] => [
    ['face', `eye${s}`],
    ['face', `eyeWhite${s}`],
    ['face', `brow${s}`],
    ['body', `eye${s}`],
    ['body', `eyeWhite${s}`],
    [`eyeWhite${s}`, `iris${s}`],
    [`iris${s}`, `highlight${s}`],
    [`iris${s}`, `lashes${s}`],
  ]),
  ['face', 'mouth'],
  ['face', 'nose'],
  ['body', 'mouth'],
];

/**
 * Checks a layer set against its original and against itself. Every finding names its layer and
 * says what to do; `ok` is false when one is an error.
 */
export function checkLayerSet(set: LayerSet, o: CheckOptions = {}): LayerSetReport {
  const W = set.original.width;
  const H = set.original.height;
  const N = W * H;
  const od = set.original.data;
  const tol = o.colorTolerance ?? 40;
  const findings: Finding[] = [...set.findings];
  const placed = set.layers.filter((l) => l.image);
  const shown = placed.filter((l) => l.visible);
  const quoted = (l: PlacedLayer) => `"${l.name}"`;

  // The topmost visible layer at each pixel (alpha at or above one half), and the composite.
  const top = new Int16Array(N).fill(-1);
  for (const [k, l] of set.layers.entries()) {
    if (!l.visible || !l.image) continue;
    const { width: w, height: h, data } = l.image;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        if (data[4 * (y * w + x) + 3]! * l.opacity >= HALF) top[(l.y + y) * W + l.x + x] = k;
  }
  const composite = compositeLayerSet(set);

  let originalPixels = 0;
  const far = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (od[4 * i + 3]! >= HALF) originalPixels++;
    if (od[4 * i + 3]! >= FAINT) far[i] = 1;
  }
  // Pixels within a few pixels of the original's outline are not «outside» it.
  const near = dilate(far, W, H, Math.max(2, Math.round(Math.max(W, H) * 0.003)));

  // ------------------------------------------------ each layer on its own
  const stats = new Map<PlacedLayer, { pixels: number; visible: number }>();
  for (const l of placed) {
    const { width: w, height: h, data } = l.image!;
    const k = set.layers.indexOf(l);
    let pixels = 0;
    let visible = 0;
    let faint = 0;
    let any = 0;
    const on = new Uint8Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const a = data[4 * (y * w + x) + 3]!;
        if (a > 0) any++;
        if (a > 0 && a < FAINT) faint++;
        if (a >= FAINT) on[y * w + x] = 1;
        if (a >= HALF) {
          pixels++;
          if (top[(l.y + y) * W + l.x + x] === k) visible++;
        }
      }
    stats.set(l, { pixels, visible });

    // A clothed body without its hair is most of a picture, and is a layer: only nearly all of it is not.
    if (placed.length > 1 && originalPixels > 0 && pixels >= 0.95 * originalPixels)
      findings.push({
        check: 'wholePicture',
        severity: 'error',
        layer: l.name,
        message: `${quoted(l)} holds ${pct(pixels / originalPixels)} of the whole picture: it is not cut out. Ask again for this layer alone, everything else transparent.`,
        details: { share: round(pixels / originalPixels) },
      });
    else if (l.x === 0 && l.y === 0 && w === W && h === H)
      findings.push({
        check: 'canvasBounds',
        severity: 'warning',
        layer: l.name,
        message: `${quoted(l)} reaches all four edges of the canvas. A layer whose bounds are the whole canvas usually has leftovers in it (specks, a faint veil, a strip along an edge): look at it on a dark background.`,
      });
    // A small part is mostly soft edge, which is no veil: the veil must also be large in itself.
    if (any > 0 && faint / any > 0.2 && faint >= 0.001 * N)
      findings.push({
        check: 'haze',
        severity: 'warning',
        layer: l.name,
        message: `${pct(faint / any)} of ${quoted(l)}'s pixels are nearly transparent: a faint veil is left in it. Ask again, or clear the pixels below a small alpha.`,
        details: { share: round(faint / any) },
      });
    // Specks: tiny islands apart from the layer's real pieces.
    const islands = components(on, w, h);
    const main = islands[0]?.area ?? 0;
    const limit = Math.max(12, main * 0.0005);
    const specks = islands.filter((c) => c.area < limit);
    if (specks.length > 0)
      findings.push({
        check: 'leftovers',
        severity: 'warning',
        layer: l.name,
        message: `${quoted(l)} has ${specks.length} speck(s) apart from its ${islands.length - specks.length} piece(s) (${specks.reduce((s, c) => s + c.area, 0)} pixels in all): leftovers of other parts, unless the part has such small pieces of its own (lower lashes, sparkles). Look at them; erase what does not belong.`,
        details: {
          count: specks.length,
          boxes: specks
            .slice(0, 5)
            .map((c) => ({ ...c.box, x: c.box.x + l.x, y: c.box.y + l.y, area: c.area })),
        },
      });
  }

  // ------------------------------------------------ each visible layer against the original
  let outsideTotal = 0;
  let differing = 0;
  let compared = 0;
  const hairFront = shown.find((l) => l.role === 'hairFront');
  for (const l of shown) {
    const { width: w, height: h, data } = l.image!;
    const k = set.layers.indexOf(l);
    const st = stats.get(l)!;
    let outside = 0;
    let crown = 0;
    let solid = 0;
    let differ = 0;
    // The crown: from the layer's top down to a third of the front hair (or a quarter of itself).
    const crownEnd = hairFront
      ? hairFront.y + hairFront.image!.height * 0.35
      : l.y + l.image!.height * 0.25;
    const samples: number[] = [];
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const c = (l.y + y) * W + l.x + x;
        if (top[c] !== k) continue;
        const i = 4 * (y * w + x);
        if (!near[c]) {
          outside++;
          if (l.y + y <= crownEnd) crown++;
        }
        if (data[i + 3]! >= SOLID && od[4 * c + 3]! >= SOLID) {
          solid++;
          // What shows there: the layer, with the soft edges of the layers above it.
          if (colorDiff(composite.data, 4 * c, od, 4 * c) > tol) differ++;
          samples.push(x, y);
        }
      }
    outsideTotal += outside;
    differing += differ;
    compared += solid;

    if (outside > 0 && outside >= Math.max(24, 0.01 * st.pixels)) {
      const ring = l.role === 'hairBack' && crown >= 0.5 * outside;
      findings.push({
        check: ring ? 'crownRing' : 'outside',
        severity: outside >= 0.1 * st.pixels ? 'error' : 'warning',
        layer: l.name,
        message: ring
          ? `${quoted(l)} shows above and around the crown where the original has nothing (${outside} pixels): the back hair's outline is larger than the head's, which shows as a ring behind the front hair. Ask for the back hair again at the original's outline, or trim it.`
          : `${pct(outside / st.pixels)} of ${quoted(l)} (${outside} pixels) shows where the original has nothing: it is larger than its part, or out of place.`,
        details: { pixels: outside, share: round(outside / st.pixels) },
      });
    }

    const share = solid > 0 ? differ / solid : 0;
    if (differ >= 24 && share > 0.01) {
      // Does it fit better moved? Compare some of its pixels with the original at offsets.
      const R = Math.round(o.maxShift ?? Math.max(8, Math.max(W, H) * 0.02));
      const stride = Math.max(1, Math.floor(samples.length / 2 / 3000));
      const cost = (dx: number, dy: number) => {
        let sum = 0;
        let n = 0;
        for (let s = 0; s < samples.length; s += 2 * stride) {
          const x = samples[s]!;
          const y = samples[s + 1]!;
          const cx = l.x + x + dx;
          const cy = l.y + y + dy;
          n++;
          if (cx < 0 || cy < 0 || cx >= W || cy >= H || od[4 * (cy * W + cx) + 3]! < HALF)
            sum += 255;
          else {
            // A small, even drift in color is not a matter of place: it counts as nothing.
            const diff = colorDiff(data, 4 * (y * w + x), od, 4 * (cy * W + cx));
            if (diff > 12) sum += diff;
          }
        }
        return sum / Math.max(1, n);
      };
      const at0 = cost(0, 0);
      let best = { dx: 0, dy: 0, cost: at0 };
      const coarse = Math.max(1, Math.floor(R / 8));
      const search = (cx: number, cy: number, r: number, step: number) => {
        for (let dy = cy - r; dy <= cy + r; dy += step)
          for (let dx = cx - r; dx <= cx + r; dx += step) {
            const c = cost(dx, dy);
            if (c < best.cost) best = { dx, dy, cost: c };
          }
      };
      search(0, 0, R, coarse);
      if (coarse > 1) search(best.dx, best.dy, coarse, 1);
      if ((best.dx !== 0 || best.dy !== 0) && best.cost <= 0.5 * at0 && at0 - best.cost >= 2)
        findings.push({
          check: 'shifted',
          severity: 'error',
          layer: l.name,
          message: `${quoted(l)} is out of place: it fits the original moved by (${best.dx}, ${best.dy}) pixels. It was not returned at the same position; ask again on the same canvas, or move it back.`,
          details: { offset: { x: best.dx, y: best.dy }, differing: round(share) },
        });
      else if (share > 0.15)
        findings.push({
          check: 'mismatch',
          severity: share > 0.4 ? 'error' : 'warning',
          layer: l.name,
          message: `${pct(share)} of ${quoted(l)}'s visible pixels differ from the original, and moving it does not help: it was redrawn, enlarged or recolored. Compare it with the original; ask again if its outlines or its style changed.`,
          details: { differing: round(share) },
        });
    }
  }

  // ------------------------------------------------ what the original has that no layer covers
  const bare = new Uint8Array(N);
  let uncovered = 0;
  for (let i = 0; i < N; i++)
    if (od[4 * i + 3]! >= HALF && composite.data[4 * i + 3]! < 64) {
      bare[i] = 1;
      uncovered++;
    }
  if (originalPixels > 0 && uncovered >= Math.max(16, 0.001 * originalPixels)) {
    const regions = components(bare, W, H).slice(0, 5);
    findings.push({
      check: 'uncovered',
      severity: uncovered >= 0.01 * originalPixels ? 'error' : 'warning',
      message: `${pct(uncovered / originalPixels)} of the original (${uncovered} pixels) is in no layer; the largest gap is ${regions[0]!.box.width} × ${regions[0]!.box.height} at (${regions[0]!.box.x}, ${regions[0]!.box.y}). A part is missing, or a layer is cut too tight.`,
      details: {
        pixels: uncovered,
        share: round(uncovered / originalPixels),
        regions: regions.map((r) => ({ ...r.box, area: r.area })),
      },
    });
  }

  // ------------------------------------------------ where the layers together differ
  // Places not already explained by a layer that is out of place or redrawn: a part that is in
  // no layer while the layer below was painted over there, for one.
  const explained = new Set(
    findings.filter((f) => f.check === 'shifted' || f.check === 'mismatch').map((f) => f.layer),
  );
  const off = new Uint8Array(N);
  for (let i = 0; i < N; i++)
    if (
      od[4 * i + 3]! >= SOLID &&
      composite.data[4 * i + 3]! >= SOLID &&
      colorDiff(composite.data, 4 * i, od, 4 * i) > tol
    )
      off[i] = 1;
  // Thin lines along outlines (a layer one pixel off, a softer edge) are not places: only pixels
  // whose neighbors differ too are kept.
  const thin = Math.max(1, Math.round(Math.max(W, H) * 0.0015));
  const core = new Uint8Array(N);
  for (let y = thin; y < H - thin; y++)
    for (let x = thin; x < W - thin; x++) {
      const i = y * W + x;
      if (off[i] && off[i - thin] && off[i + thin] && off[i - thin * W] && off[i + thin * W])
        core[i] = 1;
    }
  const patches = components(core, W, H)
    .filter(
      (c) => c.area >= Math.max(48, 0.0002 * N) && !explained.has(set.layers[top[c.first]!]?.name),
    )
    // The place as it is, not as thinned.
    .map((c) => ({
      ...c,
      box: {
        x: c.box.x - thin,
        y: c.box.y - thin,
        width: c.box.width + 2 * thin,
        height: c.box.height + 2 * thin,
      },
    }));
  if (patches.length > 0) {
    const p = patches[0]!;
    const under = set.layers[top[p.first]!];
    findings.push({
      check: 'differs',
      severity: 'warning',
      ...(under ? { layer: under.name } : {}),
      message: `The layers together differ from the original in ${patches.length} place(s); the largest is ${p.box.width} × ${p.box.height} at (${p.box.x}, ${p.box.y})${under ? `, where ${quoted(under)} shows` : ''}. A part of the original is in no layer there, or a layer was painted differently.`,
      details: {
        count: patches.length,
        regions: patches.slice(0, 5).map((c) => ({
          ...c.box,
          area: c.area,
          layer: set.layers[top[c.first]!]?.name,
        })),
      },
    });
  }

  // ------------------------------------------------ the same picture in two layers
  // A repeat counts only where nothing solid lies between the two: a face painted on the body
  // under a face layer of its own is hidden for good, and is no double.
  for (let a = 0; a < shown.length; a++) {
    const lo = shown[a]!;
    const lw = lo.image!.width;
    const hidden = new Uint8Array(lw * lo.image!.height);
    for (let b = a + 1; b < shown.length; b++) {
      const hi = shown[b]!;
      const box = intersect(boxOf(lo)!, boxOf(hi)!);
      if (!box) continue;
      let both = 0;
      let same = 0;
      let lumMin = 255;
      let lumMax = 0;
      for (let y = box.y; y < box.y + box.height; y++)
        for (let x = box.x; x < box.x + box.width; x++) {
          const at = (y - lo.y) * lw + x - lo.x;
          const j = 4 * ((y - hi.y) * hi.image!.width + x - hi.x);
          if (hi.image!.data[j + 3]! < SOLID) continue;
          if (hidden[at]) continue;
          hidden[at] = 1;
          if (lo.image!.data[4 * at + 3]! < SOLID) continue;
          both++;
          if (colorDiff(lo.image!.data, 4 * at, hi.image!.data, j) <= 12) {
            same++;
            const d = hi.image!.data;
            const lum = (d[j]! * 3 + d[j + 1]! * 6 + d[j + 2]!) / 10;
            if (lum < lumMin) lumMin = lum;
            if (lum > lumMax) lumMax = lum;
          }
        }
      if (same < 64) continue;
      const smaller = Math.min(stats.get(lo)!.pixels, stats.get(hi)!.pixels);
      // Nearly all of what the two share, and a good part of the smaller one.
      const whole = same >= 0.9 * both && same >= 0.25 * smaller;
      // A shared patch that is not one flat color: lines or shading drawn twice.
      const patch = same >= 0.8 * both && both >= 0.1 * smaller && lumMax - lumMin >= 24;
      if (!whole && !patch) continue;
      const of = stats.get(hi)!.pixels <= stats.get(lo)!.pixels ? hi : lo;
      findings.push({
        check: 'duplicate',
        severity: 'warning',
        layer: hi.name,
        other: lo.name,
        message: `The same picture is in ${quoted(hi)} and in ${quoted(lo)} below it (${same} pixels, ${pct(same / stats.get(of)!.pixels)} of ${quoted(of)}). When one of them moves, the other shows as a double. Keep it in one: erase it from ${quoted(lo)}, or put a layer without it between them.`,
        details: { pixels: same, share: round(same / stats.get(of)!.pixels) },
      });
    }
  }

  // ------------------------------------------------ parts in their places
  const byRole = (role: string) => placed.filter((l) => l.role === role);
  const sideOf = (role: string) => (/[LR]$/.test(role) ? role.slice(-1) : '');
  const host = (roles: string[]) => {
    for (const r of roles) {
      // The visible one, for a role with variants.
      const found = byRole(r);
      if (found.length) return found.find((l) => l.visible) ?? found[0]!;
    }
    return undefined;
  };
  const center = (l: PlacedLayer) => ({
    x: l.x + l.image!.width / 2,
    y: l.y + l.image!.height / 2,
  });
  for (const rule of INSIDE)
    for (const role of rule.roles)
      for (const l of byRole(role)) {
        const hst = host(rule.hosts(sideOf(role)));
        if (!hst || hst === l) continue;
        const { width: w, height: h, data } = l.image!;
        let n = 0;
        let within = 0;
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            if (data[4 * (y * w + x) + 3]! < HALF) continue;
            n++;
            const hx = l.x + x - hst.x;
            const hy = l.y + y - hst.y;
            if (
              hx >= 0 &&
              hy >= 0 &&
              hx < hst.image!.width &&
              hy < hst.image!.height &&
              hst.image!.data[4 * (hy * hst.image!.width + hx) + 3]! >= FAINT
            )
              within++;
          }
        if (n > 0 && within / n < rule.min)
          findings.push({
            check: 'inside',
            severity: 'error',
            layer: l.name,
            other: hst.name,
            message: `Only ${pct(within / n)} of ${quoted(l)} lies inside ${quoted(hst)}; it belongs inside it. It was returned at another place or size: put it back by its close-up's box, or ask again.`,
            details: { share: round(within / n) },
          });
      }
  for (const rule of NEAR)
    for (const role of rule.roles)
      for (const l of byRole(role)) {
        const hst = host(rule.hosts(sideOf(role)));
        if (!hst || hst === l) continue;
        const b = grow(boxOf(hst)!, rule.grow);
        const c = center(l);
        if (c.x < b.x || c.y < b.y || c.x > b.x + b.width || c.y > b.y + b.height)
          // One finding a pair: the share inside already said it.
          if (!findings.some((f) => f.check === 'inside' && f.layer === l.name))
            findings.push({
              check: 'inside',
              severity: 'error',
              layer: l.name,
              other: hst.name,
              message: `${quoted(l)} is centered at (${Math.round(c.x)}, ${Math.round(c.y)}), away from ${quoted(hst)}; it belongs on it.`,
            });
      }
  // «L» is the character's left: the picture's right.
  for (const base of ['eye', 'eyeWhite', 'iris', 'brow', 'arm', 'leg']) {
    const l = host([`${base}L`]);
    const r = host([`${base}R`]);
    if (l && r && center(l).x < center(r).x)
      findings.push({
        check: 'side',
        severity: 'warning',
        layer: l.name,
        other: r.name,
        message: `${quoted(l)} is to the left of ${quoted(r)} in the picture. «L» is the character's own left, which is the picture's right; swap the roles and names if they are the wrong way round.`,
      });
  }
  for (const [below, above] of BELOW)
    for (const lo of byRole(below))
      for (const hi of byRole(above))
        if (set.layers.indexOf(lo) > set.layers.indexOf(hi))
          findings.push({
            check: 'order',
            severity: 'warning',
            layer: lo.name,
            other: hi.name,
            message: `${quoted(lo)} (${below}) is above ${quoted(hi)} (${above}) in the list; it belongs below. The list runs bottom to top.`,
          });

  return {
    ok: !findings.some((f) => f.severity === 'error'),
    canvas: { width: W, height: H },
    layers: set.layers.map((l) => ({
      name: l.name,
      file: l.file,
      ...(l.role !== undefined ? { role: l.role } : {}),
      visible: l.visible,
      bounds: boxOf(l),
      pixels: stats.get(l)?.pixels ?? 0,
      visiblePixels: l.visible ? (stats.get(l)?.visible ?? 0) : 0,
      scale: round(l.fileSize.width / Math.max(1, l.box.width), 3),
    })),
    coverage: {
      original: originalPixels,
      covered: originalPixels ? round(1 - uncovered / originalPixels) : 0,
      uncovered,
      outside: outsideTotal,
      differing: compared ? round(differing / compared) : 0,
    },
    findings,
  };
}

/**
 * The set over its original, to look at: the composite dimmed on a checkerboard, with the
 * original's pixels that no layer covers in red, layer pixels outside the original in blue, and
 * pixels whose color differs clearly from the original's in yellow.
 */
export function layerSetOverlay(set: LayerSet, o: CheckOptions & { maxSize?: number } = {}): Image {
  const W = set.original.width;
  const H = set.original.height;
  const tol = o.colorTolerance ?? 40;
  const composite = compositeLayerSet(set);
  const od = set.original.data;
  const cd = composite.data;
  const marks = blankImage(W, H);
  for (let i = 0; i < W * H; i++) {
    const oa = od[4 * i + 3]!;
    const ca = cd[4 * i + 3]!;
    let c: [number, number, number, number] | undefined;
    if (oa >= HALF && ca < 64) c = [230, 40, 40, 255];
    else if (ca >= HALF && oa < FAINT) c = [40, 90, 230, 255];
    else if (ca >= SOLID && oa >= SOLID && colorDiff(cd, 4 * i, od, 4 * i) > tol)
      c = [240, 200, 30, 255];
    if (c) marks.data.set(c, 4 * i);
  }
  const s = fitScale(W, H, o.maxSize ?? 768);
  const out = checkerboard(Math.max(1, Math.round(W * s)), Math.max(1, Math.round(H * s)));
  drawImage(out, composite, 0, 0, s, 0.45);
  drawImage(out, marks, 0, 0, s);
  return out;
}

/** The visible layers composited on a checkerboard, scaled to fit `maxSize`. */
export function layerSetPreview(set: LayerSet, maxSize = 768): Image {
  const W = set.original.width;
  const H = set.original.height;
  const s = fitScale(W, H, maxSize);
  const out = checkerboard(Math.max(1, Math.round(W * s)), Math.max(1, Math.round(H * s)));
  drawImage(out, compositeLayerSet(set), 0, 0, s);
  return out;
}

// ---------------------------------------------------------------- assembling

export interface AssembleResult {
  /** The folder written: PNG layers and `layers.json`, which `art.import` takes. */
  out: string;
  canvas: { width: number; height: number };
  layers: { file: string; name: string; group: string; x: number; y: number; visible: boolean }[];
  report: LayerSetReport;
}

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'layer';

/**
 * Writes the set as a PNG folder with `layers.json`: every layer trimmed, at its canvas position,
 * with its name, group, visibility and order. `art.import` (and `art.reimport`, after the set
 * changed) reads that folder. A set with errors is refused unless `allowErrors` is set; a folder
 * that holds something other than an earlier assembly is refused unless `force` is set.
 */
export async function assembleLayerSet(
  fs: FileSystem,
  set: LayerSet,
  out: string,
  o: { force?: boolean; allowErrors?: boolean } & CheckOptions = {},
): Promise<AssembleResult> {
  const report = checkLayerSet(set, o);
  const errors = report.findings.filter((f) => f.severity === 'error');
  if (errors.length > 0 && !o.allowErrors)
    throw new MochiError(
      'E_ASSET_FORMAT',
      `The layer set has ${errors.length} error(s) and was not assembled: ${errors
        .slice(0, 3)
        .map((f) => f.message)
        .join(' ')}${errors.length > 3 ? ' …' : ''}`,
      { details: { findings: errors } },
    );
  const existing = await fs.list(out);
  if (existing.length > 0) {
    const mine = existing.includes('layers.json');
    if (!mine && !o.force)
      throw new MochiError(
        'E_FORBIDDEN',
        `${out} is not empty and holds no earlier assembly. Use an empty folder, or force.`,
        { path: 'args.out' },
      );
    // An earlier assembly's layers go; anything else in the folder stays.
    if (mine)
      for (const n of existing) if (/^\d{2,}-.*\.png$/.test(n)) await fs.remove(joinPath(out, n));
  }
  await fs.mkdir(out);
  const layers: AssembleResult['layers'] = [];
  const entries: Record<string, unknown>[] = [];
  const digits = Math.max(2, String(set.layers.length).length);
  for (const [i, l] of set.layers.entries()) {
    if (!l.image) continue;
    const file = `${String(i + 1).padStart(digits, '0')}-${slug(l.name)}.png`;
    await fs.writeBytes(joinPath(out, file), encodePng(l.image));
    const group = l.group.join('/');
    layers.push({ file, name: l.name, group, x: l.x, y: l.y, visible: l.visible });
    entries.push({
      file,
      name: l.name,
      x: l.x,
      y: l.y,
      ...(group ? { group } : {}),
      ...(l.role !== undefined ? { role: l.role } : {}),
      ...(l.visible ? {} : { visible: false }),
      ...(l.opacity !== 1 ? { opacity: l.opacity } : {}),
      ...(l.blendMode !== 'normal' ? { blendMode: l.blendMode } : {}),
      ...(l.clipped ? { clipped: true } : {}),
    });
  }
  const canvas = { width: set.original.width, height: set.original.height };
  await fs.writeText(
    joinPath(out, 'layers.json'),
    JSON.stringify({ ...canvas, layers: entries }, null, 2) + '\n',
  );
  return { out, canvas, layers, report };
}

// ---------------------------------------------------------------- files

const parent = (path: string) => path.replace(/[\\/]?[^\\/]*$/, '') || '.';
const baseName = (path: string) => path.split(/[\\/]/).pop()!;

async function readPicture(fs: FileSystem, path: string): Promise<Image> {
  if (!(await fs.exists(path)))
    throw new MochiError('E_NOT_FOUND', `${path} does not exist.`, { path: 'args.path' });
  return decodePng(await readCapped(fs, path, LIMITS.fileBytes), path);
}

/** `prepareBase` from a PNG to a PNG. */
export async function prepareBaseFile(
  fs: FileSystem,
  path: string,
  out: string,
  o: PrepareOptions = {},
): Promise<Omit<PrepareResult, 'image'> & { out: string; width: number; height: number }> {
  const { image, ...rest } = prepareBase(await readPicture(fs, path), o);
  await fs.mkdir(parent(out));
  await fs.writeBytes(out, encodePng(image));
  return { out, width: image.width, height: image.height, ...rest, scale: round(rest.scale, 6) };
}

/**
 * `cropCloseUp` from a PNG to a PNG, with its crop record next to it (`<out>` with `.crop.json`
 * for `.png`), which a layer in `layerset.json` names as its `crop`.
 */
export async function cropCloseUpFile(
  fs: FileSystem,
  path: string,
  region: Box,
  out: string,
  o: CropOptions = {},
): Promise<{
  out: string;
  record: string;
  box: Box;
  width: number;
  height: number;
  scale: number;
}> {
  const src = await readPicture(fs, path);
  const { image, box } = cropCloseUp(src, region, o);
  const record: CropRecord = {
    format: CROP_FORMAT,
    version: 1,
    source: baseName(path),
    canvas: { width: src.width, height: src.height },
    box,
    size: { width: image.width, height: image.height },
  };
  const recordPath = out.replace(/\.png$/i, '') + '.crop.json';
  await fs.mkdir(parent(out));
  await fs.writeBytes(out, encodePng(image));
  await fs.writeText(recordPath, JSON.stringify(record, null, 2) + '\n');
  return {
    out,
    record: recordPath,
    box,
    width: image.width,
    height: image.height,
    scale: round(image.width / box.width, 4),
  };
}
