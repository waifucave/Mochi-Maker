/**
 * The guide's example art, «Mochi», as a layer set split from one illustration: the PSD's seven
 * layers flattened to a base picture, and each layer again as a PNG on the base's canvas, as an
 * image model is asked to return them. The tests then spoil a set in the ways splitting goes wrong
 * (a layer moved, repeated, not cut out, enlarged, missing).
 */
import type { FileSystem } from '@mochi-maker/core';
import { blankImage, drawImage, type Image } from '@mochi-maker/geometry';
import { encodePng, readPsdArt, type LayerSetEntry } from '@mochi-maker/art';
import { examplePsd } from '../../editor/test/guide-art.js';

export const W = 600;
export const H = 800;

export const ROLES: Record<string, string> = {
  'Hair back': 'hairBack',
  Body: 'body',
  Face: 'face',
  'Eye R': 'eyeR',
  'Eye L': 'eyeL',
  Mouth: 'mouth',
  'Hair front': 'hairFront',
};

export interface MochiLayer {
  name: string;
  /** On the whole canvas. */
  image: Image;
  entry: LayerSetEntry;
}

/** An image drawn at an offset on an empty canvas. */
export function onCanvas(image: Image, x: number, y: number, s = 1): Image {
  const out = blankImage(W, H);
  drawImage(out, image, x, y, s);
  return out;
}

export const fileOf = (name: string) => `${name.toLowerCase().replace(/ /g, '-')}.png`;

let cached: MochiLayer[] | undefined;
/** The seven layers, bottom to top, each on the whole canvas (fresh copies). */
export function mochiLayers(): MochiLayer[] {
  cached ??= readPsdArt(examplePsd()).layers.map((l) => ({
    name: l.name,
    image: onCanvas(l.image, l.x, l.y),
    entry: {
      file: fileOf(l.name),
      name: l.name,
      role: ROLES[l.name]!,
      ...(l.name === 'Body' || l.name === 'Hair back' ? {} : { group: 'Head' }),
    },
  }));
  return cached.map((l) => ({
    name: l.name,
    image: { ...l.image, data: l.image.data.slice() },
    entry: { ...l.entry },
  }));
}

/** The layers flattened: the one illustration everything starts from. */
export function flatten(layers: { image: Image }[]): Image {
  const out = blankImage(W, H);
  for (const l of layers) drawImage(out, l.image, 0, 0, 1);
  return out;
}

/** Writes a set's folder: `base.png`, the layers and `layerset.json`. */
export async function writeSet(
  fs: FileSystem,
  dir: string,
  layers: MochiLayer[],
  base: Image = flatten(mochiLayers()),
): Promise<void> {
  await fs.writeBytes(`${dir}/base.png`, encodePng(base));
  for (const l of layers) await fs.writeBytes(`${dir}/${l.entry.file}`, encodePng(l.image));
  await fs.writeText(
    `${dir}/layerset.json`,
    JSON.stringify({ original: 'base.png', layers: layers.map((l) => l.entry) }, null, 2),
  );
}

/** Moves an image's pixels by whole pixels. */
export function moved(image: Image, dx: number, dy: number): Image {
  return onCanvas(image, dx, dy);
}

/** Only the pixels a test keeps (the rest transparent). */
export function keep(image: Image, test: (r: number, g: number, b: number) => boolean): Image {
  const out = blankImage(image.width, image.height);
  for (let i = 0; i < image.data.length; i += 4)
    if (image.data[i + 3]! > 0 && test(image.data[i]!, image.data[i + 1]!, image.data[i + 2]!))
      out.data.set(image.data.subarray(i, i + 4), i);
  return out;
}

/**
 * «Mochi» split further, as stage 3 of the workflow leaves it: each eye as a white, an iris and
 * a highlight, and a second, open mouth that is kept hidden. Returns the layers and the picture
 * they make (its visible layers flattened).
 */
export function mochiSplitSet(): { layers: MochiLayer[]; base: Image } {
  const layers: MochiLayer[] = [];
  const add = (name: string, role: string, group: string, image: Image, visible = true) =>
    layers.push({
      name,
      image,
      entry: { file: fileOf(name), name, role, group, ...(visible ? {} : { visible: false }) },
    });
  for (const l of mochiLayers()) {
    const side = /^Eye ([LR])$/.exec(l.name)?.[1];
    if (side) {
      // A white around the eye, drawn here; the dark iris; the highlight.
      const cx = side === 'L' ? 355 : 245;
      const white = blankImage(W, H);
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++)
          if (((x + 0.5 - cx) / 30) ** 2 + ((y + 0.5 - 305) / 34) ** 2 <= 1)
            white.data.set([255, 250, 245, 255], 4 * (y * W + x));
      const group = `Head/Eye ${side}`;
      add(`Eye white ${side}`, `eyeWhite${side}`, group, white);
      add(
        `Iris ${side}`,
        `iris${side}`,
        group,
        keep(l.image, (r) => r < 128),
      );
      add(
        `Highlight ${side}`,
        `highlight${side}`,
        group,
        keep(l.image, (r) => r >= 128),
      );
    } else if (l.name === 'Mouth') {
      layers.push(l);
      const open = blankImage(W, H);
      for (let dy = 0; dy <= 14; dy += 2) drawImage(open, l.image, 0, dy, 1);
      add('Mouth open', 'mouth', 'Head', open, false);
    } else layers.push(l);
  }
  return { layers, base: flatten(layers.filter((l) => l.entry.visible !== false)) };
}
