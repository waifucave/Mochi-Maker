/**
 * The layer-set tools, on the guide's own art: «Mochi» flattened to one picture and split again
 * in code, well and badly. No image model and no network: the splitting is the tests' own.
 */
import { describe, expect, it } from 'vitest';
import {
  MemoryAssetStore,
  MemoryFileSystem,
  MochiError,
  Session,
  runItems,
  type ArtMesh,
  type Layer,
} from '@mochi-maker/core';
import { blankImage, drawImage, type Image } from '@mochi-maker/geometry';
import {
  ART_OPERATIONS,
  assembleLayerSet,
  checkLayerSet,
  cropCloseUp,
  cropCloseUpFile,
  decodePng,
  encodePng,
  layerSetOverlay,
  prepareBase,
  prepareBaseFile,
  readLayerSet,
  readPngFolderArt,
  readPsdArt,
  resampleImage,
  type CheckName,
  type LayerSetReport,
} from '@mochi-maker/art';
import { examplePsd } from '../../editor/test/guide-art.js';
import {
  H,
  W,
  fileOf,
  flatten,
  keep,
  mochiLayers,
  moved,
  onCanvas,
  writeSet,
  type MochiLayer,
} from './mochiset.js';

/**
 * The limit for the tests here that decode and check a whole set: the longest took 1.2 s on two
 * busy cores.
 */
const WORK = 30_000;

async function check(
  change: (layers: MochiLayer[]) => MochiLayer[] | void,
  base?: Image,
): Promise<LayerSetReport> {
  const fs = new MemoryFileSystem();
  const layers = mochiLayers();
  await writeSet(fs, '/set', change(layers) ?? layers, base);
  return checkLayerSet(await readLayerSet(fs, '/set'));
}
const checks = (r: LayerSetReport) => [...new Set(r.findings.map((f) => f.check))].sort();
const find = (r: LayerSetReport, c: CheckName, layer?: string) =>
  r.findings.find((f) => f.check === c && (layer === undefined || f.layer === layer));
const layer = (layers: MochiLayer[], name: string) => layers.find((l) => l.name === name)!;

describe('a layer set split well', () => {
  it('has no findings and covers the original', { timeout: WORK }, async () => {
    const r = await check(() => {});
    expect(r.findings).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.canvas).toEqual({ width: W, height: H });
    expect(r.coverage.covered).toBe(1);
    expect(r.coverage.uncovered).toBe(0);
    expect(r.coverage.outside).toBe(0);
    expect(r.coverage.differing).toBe(0);
    expect(r.layers.map((l) => [l.name, l.role])).toEqual([
      ['Hair back', 'hairBack'],
      ['Body', 'body'],
      ['Face', 'face'],
      ['Eye R', 'eyeR'],
      ['Eye L', 'eyeL'],
      ['Mouth', 'mouth'],
      ['Hair front', 'hairFront'],
    ]);
    // The face is mostly hidden by nothing but the eyes, the mouth and the front hair.
    const face = r.layers[2]!;
    expect(face.visiblePixels).toBeLessThan(face.pixels);
    expect(face.bounds).toEqual({ x: 160, y: 140, width: 280, height: 320 });
  });

  it(
    'assembles to a PNG folder that imports like the layered file',
    { timeout: WORK },
    async () => {
      const fs = new MemoryFileSystem();
      await writeSet(fs, '/set', mochiLayers());
      const set = await readLayerSet(fs, '/set/layerset.json');
      const a = await assembleLayerSet(fs, set, '/out');
      expect(a.report.ok).toBe(true);
      expect(a.layers.map((l) => l.file)).toEqual([
        '01-hair-back.png',
        '02-body.png',
        '03-face.png',
        '04-eye-r.png',
        '05-eye-l.png',
        '06-mouth.png',
        '07-hair-front.png',
      ]);
      // The same layers, at the same places, as the PSD the guide starts from.
      const folder = await readPngFolderArt(fs, '/out');
      const psd = readPsdArt(examplePsd());
      expect(folder.notes).toEqual([]);
      expect([folder.width, folder.height]).toEqual([W, H]);
      expect(folder.layers.map((l) => [l.name, l.x, l.y, l.image.width, l.image.height])).toEqual(
        psd.layers.map((l) => [l.name, l.x, l.y, l.image.width, l.image.height]),
      );
      expect(folder.layers.map((l) => l.group.join('/'))).toEqual([
        '',
        '',
        'Head',
        'Head',
        'Head',
        'Head',
        'Head',
      ]);
      for (const [i, l] of folder.layers.entries())
        expect(l.image.data).toEqual(psd.layers[i]!.image.data);

      // And art.import takes it: a part for the group, a mesh per layer, named after it.
      const session = Session.create();
      const r = await runItems(
        { session, fs, assets: new MemoryAssetStore() },
        'Import',
        [{ name: 'art.import', args: { path: '/out' } }],
        { operations: ART_OPERATIONS },
      );
      expect(r.committed).toBe(true);
      expect(session.view.project().canvas).toMatchObject({ width: W, height: H });
      expect(
        session.view
          .ofKind('artMesh')
          .map((m) => (m as ArtMesh).exportId)
          .sort(),
      ).toEqual([
        'ArtMesh_Body',
        'ArtMesh_Eye_L',
        'ArtMesh_Eye_R',
        'ArtMesh_Face',
        'ArtMesh_Hair_back',
        'ArtMesh_Hair_front',
        'ArtMesh_Mouth',
      ]);
      expect(session.view.ofKind('layer').map((l) => (l as Layer).name)).toContain('Hair front');

      // A second assembly replaces the first; a folder with other things in it is refused.
      await assembleLayerSet(fs, set, '/out');
      expect((await fs.list('/out')).length).toBe(8);
      await fs.writeText('/other/notes.txt', 'x');
      await expect(assembleLayerSet(fs, set, '/other')).rejects.toMatchObject({
        code: 'E_FORBIDDEN',
      });
      await assembleLayerSet(fs, set, '/other', { force: true });
      expect(await fs.exists('/other/notes.txt')).toBe(true);
    },
  );

  it('keeps a hidden variant out of the picture and in the folder', { timeout: WORK }, async () => {
    const fs = new MemoryFileSystem();
    const layers = mochiLayers();
    const mouth = layer(layers, 'Mouth');
    // An open mouth: the closed one, taller. Hidden, so it is not compared with the original.
    const open = blankImage(W, H);
    drawImage(open, mouth.image, 0, 0, 1);
    drawImage(open, mouth.image, 0, 8, 1);
    layers.splice(layers.indexOf(mouth) + 1, 0, {
      name: 'Mouth open',
      image: open,
      entry: {
        file: 'mouth-open.png',
        name: 'Mouth open',
        role: 'mouth',
        group: 'Head',
        visible: false,
      },
    });
    await writeSet(fs, '/set', layers);
    const set = await readLayerSet(fs, '/set');
    const r = checkLayerSet(set);
    expect(r.findings).toEqual([]);
    expect(r.layers.find((l) => l.name === 'Mouth open')).toMatchObject({
      visible: false,
      visiblePixels: 0,
    });
    await assembleLayerSet(fs, set, '/out');
    const folder = await readPngFolderArt(fs, '/out');
    expect(folder.layers.find((l) => l.name === 'Mouth open')!.visible).toBe(false);
  });
});

describe('a layer set split badly', () => {
  it('finds a layer that came back moved, and by how much', { timeout: WORK }, async () => {
    const r = await check((ls) => {
      const hair = layer(ls, 'Hair front');
      hair.image = moved(hair.image, 9, -5);
    });
    expect(r.ok).toBe(false);
    const f = find(r, 'shifted', 'Hair front')!;
    expect(f.severity).toBe('error');
    expect(f.details!.offset).toEqual({ x: -9, y: 5 });
    expect(f.message).toContain('moved by (-9, 5)');
  });

  it('finds the same picture in two layers', { timeout: WORK }, async () => {
    const r = await check((ls) => {
      // The front hair was left in the back hair's layer as well.
      drawImage(layer(ls, 'Hair back').image, layer(ls, 'Hair front').image, 0, 0, 1);
    });
    const f = find(r, 'duplicate')!;
    expect([f.layer, f.other]).toEqual(['Hair front', 'Hair back']);
    expect(f.details!.share).toBeGreaterThan(0.25);
    // Nothing shows wrong while nothing moves: this is the only finding.
    expect(checks(r)).toEqual(['duplicate']);
    expect(r.ok).toBe(true);

    // An eye painted on the back hair, under the face: hidden for good, so no double. Without
    // the face between them, it is one.
    const under = (ls: MochiLayer[]) =>
      void drawImage(layer(ls, 'Hair back').image, layer(ls, 'Eye L').image, 0, 0, 1);
    expect(find(await check(under), 'duplicate')).toBeUndefined();
    const bare = await check((ls) => {
      under(ls);
      return ls.filter((l) => l.name !== 'Face');
    });
    expect(find(bare, 'duplicate')).toMatchObject({ layer: 'Eye L', other: 'Hair back' });
  });

  it('finds layers that are not cut out', { timeout: WORK }, async () => {
    const whole = flatten(mochiLayers());
    // The whole picture on white, as a model returns it when it ignores «transparent».
    const white = blankImage(W, H, [255, 255, 255, 255]);
    drawImage(white, whole, 0, 0, 1);
    const r = await check((ls) => {
      layer(ls, 'Body').image = whole;
      layer(ls, 'Face').image = white;
    });
    expect(find(r, 'wholePicture', 'Body')!.severity).toBe('error');
    const opaque = find(r, 'opaque', 'Face')!;
    expect(opaque.message).toContain('#ffffff');
    expect(r.ok).toBe(false);
  });

  it(
    'finds leftovers: specks, a veil, bounds that are the whole canvas',
    { timeout: WORK },
    async () => {
      const r = await check((ls) => {
        const face = layer(ls, 'Face').image;
        for (const [x, y] of [
          [0, 0],
          [W - 2, 0],
          [0, H - 2],
          [W - 2, H - 2],
        ] as const)
          for (const [dx, dy] of [
            [0, 0],
            [1, 0],
            [0, 1],
            [1, 1],
          ] as const)
            face.data.set([20, 20, 20, 255], 4 * ((y + dy) * W + x + dx));
        const mouth = layer(ls, 'Mouth').image;
        for (let y = 300; y < 480; y++)
          for (let x = 200; x < 400; x++)
            if (mouth.data[4 * (y * W + x) + 3] === 0)
              mouth.data.set([200, 90, 100, 10], 4 * (y * W + x));
      });
      expect(find(r, 'leftovers', 'Face')!.details!.count).toBe(4);
      expect(find(r, 'canvasBounds', 'Face')).toBeDefined();
      expect(find(r, 'haze', 'Mouth')).toBeDefined();
    },
  );

  it(
    'takes a body that is most of the picture, and a small soft part, as layers',
    { timeout: WORK },
    async () => {
      // Everything below the crown in one layer: nine tenths of the picture, and still a layer.
      const r = await check((ls) => {
        const body = layer(ls, 'Body');
        body.image = flatten(mochiLayers());
        body.image.data.fill(0, 0, 4 * W * 185);
        return [layer(ls, 'Hair back'), body];
      });
      const share = r.layers[1]!.pixels / r.coverage.original;
      expect(share).toBeGreaterThan(0.85);
      expect(share).toBeLessThan(0.95);
      expect(find(r, 'wholePicture')).toBeUndefined();
      // A highlight a few pixels across is mostly soft edge: no veil.
      const soft = await check((ls) => {
        const dot = blankImage(W, H);
        for (let y = 290; y < 296; y++)
          for (let x = 360; x < 366; x++)
            dot.data.set([255, 255, 255, x === 362 || x === 363 ? 255 : 20], 4 * (y * W + x));
        ls.splice(ls.length - 1, 0, {
          name: 'Sparkle',
          image: dot,
          entry: { file: 'sparkle.png', name: 'Sparkle', role: 'highlightL', group: 'Head' },
        });
      });
      expect(find(soft, 'haze')).toBeUndefined();
    },
  );

  it('finds a layer at another size', { timeout: WORK }, async () => {
    const r = await check((ls) => {
      const eye = layer(ls, 'Eye L');
      eye.image = resampleImage(eye.image, W / 2, H / 2);
      const mouth = layer(ls, 'Mouth');
      mouth.image = resampleImage(mouth.image, 512, 512);
    });
    // The same shape: scaled back for the other checks, which then pass for it.
    const eye = find(r, 'size', 'Eye L')!;
    expect(eye.message).toContain('rescaled');
    expect(r.layers.find((l) => l.name === 'Eye L')!.bounds).not.toBeNull();
    // Another shape: it cannot be placed.
    expect(find(r, 'size', 'Mouth')!.message).toContain('600 × 800');
    expect(r.layers.find((l) => l.name === 'Mouth')!.bounds).toBeNull();
    expect(r.ok).toBe(false);
  });

  it('finds a part blown up in its place', { timeout: WORK }, async () => {
    const r = await check((ls) => {
      const mouth = layer(ls, 'Mouth');
      const t = readPsdArt(examplePsd()).layers.find((l) => l.name === 'Mouth')!;
      // Twice the size, around its center.
      mouth.image = onCanvas(t.image, t.x - t.image.width / 2, t.y - t.image.height / 2, 2);
    });
    const f = find(r, 'mismatch', 'Mouth')!;
    expect(f.severity).toBe('error');
    expect(f.details!.differing).toBeGreaterThan(0.6);
    expect(find(r, 'shifted')).toBeUndefined();
  });

  it(
    'finds eyes outside the face and a highlight away from its iris',
    { timeout: WORK },
    async () => {
      const r = await check((ls) => {
        const eye = layer(ls, 'Eye L');
        eye.image = moved(eye.image, 150, 330);
      });
      const f = find(r, 'inside', 'Eye L')!;
      expect(f.other).toBe('Face');
      expect(f.severity).toBe('error');

      // The left eye split further, in code: the dark iris and the white highlight.
      const split = (ls: MochiLayer[], dx: number) => {
        const eye = layer(ls, 'Eye L');
        const at = ls.indexOf(eye);
        const part = (name: string, role: string, image: Image): MochiLayer => ({
          name,
          image,
          entry: { file: fileOf(name), name, role, group: 'Head/Eye L' },
        });
        ls.splice(
          at,
          1,
          part(
            'Iris L',
            'irisL',
            keep(eye.image, (rr) => rr < 128),
          ),
          part(
            'Highlight L',
            'highlightL',
            moved(
              keep(eye.image, (rr) => rr >= 128),
              dx,
              0,
            ),
          ),
        );
      };
      const good = await check((ls) => split(ls, 0));
      expect(checks(good)).toEqual([]);
      const bad = await check((ls) => split(ls, 60));
      expect(find(bad, 'inside', 'Highlight L')!.other).toBe('Iris L');
    },
  );

  it('finds what no layer covers, and a part that is in no layer', { timeout: WORK }, async () => {
    const r = await check((ls) => ls.filter((l) => l.name !== 'Hair back'));
    const f = find(r, 'uncovered')!;
    expect(f.severity).toBe('error');
    expect(r.coverage.covered).toBeLessThan(0.95);
    expect((f.details!.regions as unknown[]).length).toBeGreaterThan(0);

    // Without the mouth, the face below covers its place: nothing is bare, but the picture differs.
    const m = await check((ls) => ls.filter((l) => l.name !== 'Mouth'));
    expect(find(m, 'uncovered')).toBeUndefined();
    const d = find(m, 'differs')!;
    expect(d.layer).toBe('Face');
    expect((d.details!.regions as { x: number; y: number }[])[0]).toMatchObject({ x: 270, y: 377 });
  });

  it('finds back hair that is larger than the head at the crown', { timeout: WORK }, async () => {
    const r = await check((ls) => {
      const back = layer(ls, 'Hair back');
      const raised = moved(back.image, 0, -14);
      drawImage(raised, back.image, 0, 0, 1);
      back.image = raised;
    });
    const f = find(r, 'crownRing', 'Hair back')!;
    expect(f.message).toContain('ring');
    expect(find(r, 'outside')).toBeUndefined();
  });

  it(
    'finds eyes named the wrong way round, and a list in the wrong order',
    { timeout: WORK },
    async () => {
      const r = await check((ls) => {
        layer(ls, 'Eye L').entry.role = 'eyeR';
        layer(ls, 'Eye R').entry.role = 'eyeL';
        // The back hair on top of everything.
        ls.push(ls.shift()!);
      });
      expect(find(r, 'side')).toMatchObject({ layer: 'Eye R', other: 'Eye L' });
      expect(find(r, 'order', 'Hair back')).toBeDefined();
    },
  );

  it('refuses to assemble a set with errors, unless told to', { timeout: WORK }, async () => {
    const fs = new MemoryFileSystem();
    const layers = mochiLayers();
    layer(layers, 'Hair front').image = moved(layer(layers, 'Hair front').image, 9, -5);
    await writeSet(fs, '/set', layers);
    const set = await readLayerSet(fs, '/set');
    await expect(assembleLayerSet(fs, set, '/out')).rejects.toMatchObject({
      code: 'E_ASSET_FORMAT',
    });
    expect(await fs.list('/out')).toEqual([]);
    const a = await assembleLayerSet(fs, set, '/out', { allowErrors: true });
    expect(a.report.ok).toBe(false);
    expect(a.layers.length).toBe(7);
  });
});

describe('layers as an image model returns them', () => {
  // Softer than the original (halved and enlarged again), with the colors a little off.
  const soften = (image: Image, drift: number): Image => {
    const soft = resampleImage(resampleImage(image, W / 2, H / 2), W, H);
    for (let i = 0; i < soft.data.length; i += 4)
      for (let c = 0; c < 3; c++)
        soft.data[i + c] = Math.max(0, Math.min(255, soft.data[i + c]! + drift));
    return soft;
  };

  it('passes soft edges and a small color drift', { timeout: WORK }, async () => {
    const r = await check((ls) => {
      for (const [i, l] of ls.entries()) l.image = soften(l.image, (i % 3) * 6 - 6);
    });
    expect(r.findings).toEqual([]);
  });

  it('has no error for layers a pixel off, and warns of the gaps', { timeout: WORK }, async () => {
    const r = await check((ls) => {
      for (const [i, l] of ls.entries())
        l.image = moved(soften(l.image, 5), i % 2 ? 1 : -1, (i % 3) - 1);
    });
    expect(r.ok).toBe(true);
    expect(checks(r)).toEqual(['uncovered']);
    expect(find(r, 'uncovered')!.severity).toBe('warning');
  });

  it('still finds a moved layer, and by how much', { timeout: WORK }, async () => {
    for (const [name, dx, dy] of [
      ['Hair front', 9, -5],
      ['Eye L', 6, 0],
      ['Mouth', -4, 7],
    ] as const) {
      const r = await check((ls) => {
        for (const l of ls)
          l.image = l.name === name ? moved(soften(l.image, 5), dx, dy) : soften(l.image, 5);
      });
      const f = find(r, 'shifted', name)!;
      expect(f, name).toBeDefined();
      // Within a pixel: soft edges leave the best fit a little open.
      const o = f.details!.offset as { x: number; y: number };
      expect(Math.abs(o.x + dx), name).toBeLessThanOrEqual(1);
      expect(Math.abs(o.y + dy), name).toBeLessThanOrEqual(1);
    }
  });
});

describe('reading a set', () => {
  it(
    'reports files that are missing, names used twice and unknown roles',
    { timeout: WORK },
    async () => {
      const fs = new MemoryFileSystem();
      const layers = mochiLayers();
      layer(layers, 'Eye R').entry.name = 'Eye L';
      layer(layers, 'Mouth').entry.role = 'lips';
      await writeSet(fs, '/set', layers);
      await fs.remove('/set/face.png');
      const r = checkLayerSet(await readLayerSet(fs, '/set'));
      expect(find(r, 'file', 'Face')!.message).toContain('face.png does not exist');
      expect(find(r, 'name', 'Eye L')!.severity).toBe('error');
      expect(find(r, 'role', 'Mouth')!.message).toContain('"lips"');
    },
  );

  it('refuses a set it cannot read, and paths out of its folder', async () => {
    const fs = new MemoryFileSystem();
    await expect(readLayerSet(fs, '/nowhere')).rejects.toMatchObject({ code: 'E_NOT_FOUND' });
    await fs.writeText('/empty/readme.txt', 'x');
    await expect(readLayerSet(fs, '/empty')).rejects.toMatchObject({ code: 'E_NOT_FOUND' });
    await fs.writeText('/bad/layerset.json', '{"original": "base.png"}');
    await expect(readLayerSet(fs, '/bad')).rejects.toMatchObject({ code: 'E_ASSET_FORMAT' });
    await fs.writeText('/bad/layerset.json', 'not json');
    await expect(readLayerSet(fs, '/bad')).rejects.toMatchObject({ code: 'E_ASSET_FORMAT' });
    await fs.writeBytes('/secret.png', encodePng(blankImage(4, 4, [1, 2, 3, 255])));
    await fs.writeBytes('/set/base.png', encodePng(blankImage(4, 4)));
    for (const file of ['../secret.png', '/secret.png', 'a/../../secret.png']) {
      await fs.writeText(
        '/set/layerset.json',
        JSON.stringify({ original: 'base.png', layers: [{ file }] }),
      );
      const e = await readLayerSet(fs, '/set').catch((x: unknown) => x);
      expect(e).toBeInstanceOf(MochiError);
      expect((e as MochiError).message).toContain('inside the set');
    }
    await fs.writeText(
      '/set/layerset.json',
      JSON.stringify({ original: '../secret.png', layers: [{ file: 'base.png' }] }),
    );
    await expect(readLayerSet(fs, '/set')).rejects.toMatchObject({ code: 'E_ASSET_FORMAT' });
  });
});

describe('cutting layers in the set', () => {
  it('splits one file that holds both eyes into left and right', { timeout: WORK }, async () => {
    const r = await check((ls) => {
      // Both eyes came back as one layer, as asked for from an eye close-up.
      const both = layer(ls, 'Eye R');
      drawImage(both.image, layer(ls, 'Eye L').image, 0, 0, 1);
      both.entry = { ...both.entry, file: 'eyes.png', keep: { x: 0, y: 0, width: 300, height: H } };
      const left = layer(ls, 'Eye L');
      left.image = both.image;
      left.entry = {
        ...left.entry,
        file: 'eyes.png',
        keep: { x: 300, y: 0, width: 300, height: H },
      };
    });
    expect(r.findings).toEqual([]);
    expect(r.layers.find((l) => l.name === 'Eye L')!.bounds).toEqual({
      x: 333,
      y: 275,
      width: 44,
      height: 60,
    });
    expect(r.layers.find((l) => l.name === 'Eye R')!.bounds!.x).toBe(223);
  });

  it('cuts a part out of a whole picture, with a soft edge', { timeout: WORK }, async () => {
    const fs = new MemoryFileSystem();
    const layers = mochiLayers();
    // A variant came back as the whole close-up, changed in one place: opaque, on white.
    const whole = blankImage(W, H, [255, 255, 255, 255]);
    drawImage(whole, flatten(mochiLayers()), 0, 0, 1);
    const at = layers.indexOf(layer(layers, 'Mouth')) + 1;
    const patch = (entry: object): MochiLayer => ({
      name: 'Mouth smile',
      image: whole,
      entry: { file: 'smile.png', name: 'Mouth smile', role: 'mouth', visible: false, ...entry },
    });
    layers.splice(at, 0, patch({ keep: { x: 260, y: 370, width: 80, height: 36 }, feather: 8 }));
    await writeSet(fs, '/set', layers);
    const set = await readLayerSet(fs, '/set');
    expect(checkLayerSet(set).findings).toEqual([]);
    const cut = set.layers[at]!;
    expect([cut.x, cut.y, cut.image!.width, cut.image!.height]).toEqual([260, 370, 80, 36]);
    const alpha = (x: number, y: number) => cut.image!.data[4 * (y * 80 + x) + 3]!;
    expect(alpha(40, 18)).toBe(255);
    expect(alpha(0, 18)).toBeLessThan(32);
    expect(alpha(4, 18)).toBeGreaterThan(100);
    expect(alpha(4, 18)).toBeLessThan(200);
    // Without an area to keep, a whole picture is still not a layer.
    layers[at] = patch({});
    await writeSet(fs, '/set', layers);
    expect(
      find(checkLayerSet(await readLayerSet(fs, '/set')), 'opaque', 'Mouth smile'),
    ).toBeDefined();
  });

  it('takes another layer’s pixels out of a layer', { timeout: WORK }, async () => {
    // The eye was left in the back hair's layer; with no face between them it shows as a double.
    const twice = (ls: MochiLayer[], without?: string[]) => {
      const back = layer(ls, 'Hair back');
      drawImage(back.image, layer(ls, 'Eye L').image, 0, 0, 1);
      if (without) back.entry = { ...back.entry, without };
      return ls.filter((l) => l.name !== 'Face');
    };
    expect(find(await check((ls) => twice(ls)), 'duplicate')).toBeDefined();
    const fixed = await check((ls) => twice(ls, ['Eye L']));
    expect(find(fixed, 'duplicate')).toBeUndefined();

    const fs = new MemoryFileSystem();
    for (const without of [['Nobody'], ['Hair back']]) {
      const layers = mochiLayers();
      layer(layers, 'Hair back').entry.without = without;
      await writeSet(fs, '/set', layers);
      await expect(readLayerSet(fs, '/set')).rejects.toMatchObject({ code: 'E_ASSET_FORMAT' });
    }
    // A name given many times is taken once; more names than layers are refused.
    {
      const layers = mochiLayers();
      layer(layers, 'Hair back').entry.without = Array(7).fill('Eye L');
      await writeSet(fs, '/set', layers);
      expect((await readLayerSet(fs, '/set')).findings).toEqual([]);
      layer(layers, 'Hair back').entry.without = Array(100_000).fill('Eye L');
      await writeSet(fs, '/set', layers);
      await expect(readLayerSet(fs, '/set')).rejects.toMatchObject({ code: 'E_ASSET_FORMAT' });
    }
    // Two layers each without the other: what they share would be in neither.
    {
      const layers = mochiLayers();
      layer(layers, 'Face').entry.without = ['Hair front'];
      layer(layers, 'Hair front').entry.without = ['Face'];
      await writeSet(fs, '/set', layers);
      const e = await readLayerSet(fs, '/set').catch((x: unknown) => x);
      expect((e as MochiError).code).toBe('E_ASSET_FORMAT');
      expect((e as MochiError).message).toContain('in neither');
    }
    // The list's order does not matter: every layer is taken as it was read.
    {
      const bounds = async (reverse: boolean) => {
        const layers = mochiLayers();
        layer(layers, 'Hair back').entry.without = ['Face'];
        layer(layers, 'Face').entry.without = ['Mouth'];
        await writeSet(fs, '/set', reverse ? layers.reverse() : layers);
        const set = await readLayerSet(fs, '/set');
        return set.layers
          .map((l) => [l.name, l.x, l.y, l.image!.width, l.image!.height])
          .sort((x, y) => String(x[0]).localeCompare(String(y[0])));
      };
      expect(await bounds(true)).toEqual(await bounds(false));
    }
    // Nothing left: said, not crashed on.
    const layers = mochiLayers();
    layer(layers, 'Mouth').entry.without = ['Face'];
    await writeSet(fs, '/set', layers);
    expect(find(checkLayerSet(await readLayerSet(fs, '/set')), 'empty', 'Mouth')).toBeDefined();
  });
});

describe('arguments and files that ask for too much', () => {
  const whole = () => flatten(mochiLayers());
  const code = (f: () => unknown) => {
    try {
      f();
    } catch (e) {
      return e instanceof MochiError ? e.code : `untyped: ${String(e)}`;
    }
    return 'no error';
  };

  it('refuses sizes, margins, pads and boxes before allocating for them', () => {
    const src = whole();
    // A long, thin target would widen the picture's area to millions of pixels a side.
    expect(code(() => prepareBase(src, { width: 16000, height: 1 }))).toBe('E_TOO_LARGE');
    expect(code(() => prepareBase(src, { width: 99999, height: 99999 }))).toBe('E_TOO_LARGE');
    expect(code(() => prepareBase(src, { width: 0, height: 0 }))).toBe('E_RANGE');
    expect(code(() => prepareBase(src, { width: 512.5, height: 768 }))).toBe('E_RANGE');
    expect(code(() => prepareBase(src, { margin: 1000 }))).toBe('E_RANGE');
    expect(code(() => prepareBase(src, { margin: -5 }))).toBe('E_RANGE');
    expect(code(() => prepareBase(src, { margin: NaN }))).toBe('E_RANGE');
    expect(prepareBase(src, { margin: 0 }).image.width).toBe(356);

    const box = { x: 10, y: 10, width: 50, height: 50 };
    expect(code(() => cropCloseUp(src, { x: 0, y: 0, width: 1e7, height: 1e7 }))).toBe(
      'E_TOO_LARGE',
    );
    expect(code(() => cropCloseUp(src, box, { pad: 1e9 }))).toBe('E_RANGE');
    expect(code(() => cropCloseUp(src, box, { pad: -1 }))).toBe('E_RANGE');
    expect(code(() => cropCloseUp(src, box, { pad: 16000 }))).toBe('E_TOO_LARGE');
    expect(code(() => cropCloseUp(src, box, { width: 16000, height: 1, pad: 400 }))).toBe(
      'E_TOO_LARGE',
    );
    expect(code(() => cropCloseUp(src, box, { width: 0, height: 0 }))).toBe('E_RANGE');
    expect(code(() => cropCloseUp(src, { ...box, x: NaN }))).toBe('E_RANGE');
    expect(code(() => cropCloseUp(src, { ...box, x: -1e12 }))).toBe('E_RANGE');
    expect(code(() => resampleImage(src, 0, 10))).toBe('E_RANGE');
    // A box in fractions is taken in whole pixels: outward for a close-up.
    expect(cropCloseUp(src, { x: 10.6, y: 10.2, width: 49.5, height: 50 }, { pad: 0 }).box).toEqual(
      { x: 10, y: 10, width: 50, height: 50 },
    );
  });

  it('refuses a crop record that is not whole', { timeout: WORK }, async () => {
    const fs = new MemoryFileSystem();
    await writeSet(fs, '/set', mochiLayers());
    const good = {
      format: 'mochi-maker-crop',
      version: 1,
      source: 'base.png',
      canvas: { width: W, height: H },
      box: { x: 92, y: 92, width: 416, height: 416 },
      size: { width: 1024, height: 1024 },
    };
    const set = JSON.parse(await fs.readText('/set/layerset.json'));
    set.layers[5].crop = 'face.crop.json';
    await fs.writeText('/set/layerset.json', JSON.stringify(set));
    const read = async (record: unknown) => {
      await fs.writeText('/set/face.crop.json', JSON.stringify(record));
      return readLayerSet(fs, '/set').then(
        () => 'read',
        (e: unknown) => (e instanceof MochiError ? e.code : `untyped: ${String(e)}`),
      );
    };
    expect(await read(good)).toBe('read');
    for (const bad of [
      { format: good.format, version: 1, box: good.box },
      { ...good, canvas: undefined },
      { ...good, size: { width: 0, height: 10 } },
      { ...good, version: 2 },
      { ...good, canvas: { width: 'wide', height: H } },
      null,
      [],
    ])
      expect(await read(bad), JSON.stringify(bad)).toBe('E_ASSET_FORMAT');
    expect(await read({ ...good, box: { ...good.box, width: 1e9 } })).toBe('E_TOO_LARGE');
    expect(await read({ ...good, box: { ...good.box, x: -1e12 } })).toBe('E_RANGE');
    expect(await read({ ...good, size: { width: 99999, height: 99999 } })).toBe('E_TOO_LARGE');
  });

  it('refuses fields of layerset.json that are not what they say', { timeout: WORK }, async () => {
    const fs = new MemoryFileSystem();
    await writeSet(fs, '/set', mochiLayers());
    const text = await fs.readText('/set/layerset.json');
    const read = async (field: string, value: unknown) => {
      const set = JSON.parse(text);
      set.layers[2][field] = value;
      await fs.writeText('/set/layerset.json', JSON.stringify(set));
      return readLayerSet(fs, '/set').then(
        () => 'read',
        (e: unknown) =>
          e instanceof MochiError ? `${e.code}: ${e.message}` : `untyped: ${String(e)}`,
      );
    };
    for (const [field, value] of [
      ['opacity', 'abc'],
      ['opacity', 1e9],
      ['opacity', -0.1],
      ['visible', 'no'],
      ['clipped', 1],
      ['blendMode', 'evil'],
      ['blendMode', 7],
      ['group', 123],
      ['name', {}],
      ['role', ['face']],
      ['crop', 5],
      ['keep', { x: 0, y: 0, width: 0, height: 5 }],
      ['keep', 'all'],
      ['feather', -1],
      ['feather', 1e6],
      ['without', 'Face'],
      ['without', [3]],
    ] as const) {
      const r = await read(field, value);
      expect(r, `${field}: ${JSON.stringify(value)}`).toMatch(/^E_ASSET_FORMAT: /);
      expect(r).toContain(`"${field}" must be`);
      expect(r).toContain('layer 3 (face.png)');
    }
    // A soft edge needs a cut to soften.
    expect(await read('feather', 4)).toMatch(/^E_ASSET_FORMAT: .*there is no "keep"/);
    expect(await read('opacity', 0.5)).toBe('read');
    expect(await read('blendMode', 'Multiply')).toBe('read');
    // A box: whole pixels by rounding, and not far from the picture.
    expect(await read('box', { x: 0.4, y: -0.4, width: 600.4, height: 799.6 })).toBe('read');
    expect(await read('box', { x: -1e12, y: 0, width: 320.5, height: 480.75 })).toMatch(/^E_RANGE/);
    expect(await read('box', { x: 0, y: 0, width: 1e9, height: 1e9 })).toMatch(/^E_TOO_LARGE/);
    expect(await read('box', { x: 0, y: 0, width: -3, height: 5 })).toMatch(/^E_ASSET_FORMAT/);
  });
});

describe('the base picture and close-ups', () => {
  it(
    'prepares a base: background check, trim, margin, and an exact size',
    { timeout: WORK },
    async () => {
      const whole = flatten(mochiLayers());
      const plain = prepareBase(whole);
      expect(plain.findings).toEqual([]);
      // «Mochi» spans x 122–478 and y 95–790; the margin is 4 % of the longer side.
      expect(plain.content).toEqual({ x: 122, y: 95, width: 356, height: 695 });
      expect([plain.image.width, plain.image.height]).toEqual([356 + 56, 695 + 56]);
      expect(plain.offset).toEqual({ x: 122 - 28, y: 95 - 28 });

      const sized = prepareBase(whole, { width: 512, height: 768 });
      expect([sized.image.width, sized.image.height]).toEqual([512, 768]);
      // A point of the source lands where the result says.
      const eye = { x: 355, y: 305 };
      const px = Math.round((eye.x - sized.offset.x) * sized.scale);
      const py = Math.round((eye.y - sized.offset.y) * sized.scale);
      const at = 4 * (py * 512 + px);
      expect([...sized.image.data.subarray(at, at + 4)]).toEqual([0x2c, 0x23, 0x40, 255]);
      expect(sized.findings).toEqual([]);

      const white = blankImage(W, H, [255, 255, 255, 255]);
      drawImage(white, whole, 0, 0, 1);
      expect(prepareBase(white).findings.map((f) => f.check)).toEqual(['opaque']);
      // A figure that leans: its outline's middle, row by row, is off upright.
      const leaning = blankImage(W, H);
      for (let y = 0; y < H; y++) {
        const dx = Math.round((H / 2 - y) * 0.2);
        for (let x = Math.max(0, -dx); x < Math.min(W, W - dx); x++)
          leaning.data.set(
            whole.data.subarray(4 * (y * W + x), 4 * (y * W + x) + 4),
            4 * (y * W + x + dx),
          );
      }
      const lean = prepareBase(leaning).findings.find((f) => f.check === 'lean')!;
      expect(lean.severity).toBe('warning');
      expect(lean.details!.degrees).toBeCloseTo(11.3, 0);
      expect(lean.message).toContain('to the right');
      expect(
        prepareBase(whole, { width: 2048, height: 3072 }).findings.map((f) => f.check),
      ).toEqual(['size']);
      expect(() => prepareBase(blankImage(8, 8))).toThrow(MochiError);
      expect(() => prepareBase(whole, { width: 512 })).toThrow(MochiError);

      const fs = new MemoryFileSystem();
      await fs.writeBytes('/in/mochi.png', encodePng(whole));
      const r = await prepareBaseFile(fs, '/in/mochi.png', '/work/base.png', {
        width: 512,
        height: 768,
      });
      expect(r).toMatchObject({ out: '/work/base.png', width: 512, height: 768 });
      expect(decodePng(await fs.readBytes('/work/base.png')).width).toBe(512);
    },
  );

  it('cuts a close-up and puts its layers back in place', { timeout: WORK }, async () => {
    const fs = new MemoryFileSystem();
    const layers = mochiLayers();
    await writeSet(fs, '/set', layers);
    // The face, with room around it, enlarged to the size a model returns.
    const face = { x: 160, y: 140, width: 280, height: 320 };
    const c = await cropCloseUpFile(fs, '/set/base.png', face, '/set/face.png', {
      width: 1024,
      height: 1024,
    });
    expect(c.record).toBe('/set/face.crop.json');
    expect(c.box).toEqual({ x: 92, y: 92, width: 416, height: 416 });
    expect([c.width, c.height]).toEqual([1024, 1024]);
    expect(JSON.parse(await fs.readText(c.record))).toMatchObject({
      format: 'mochi-maker-crop',
      source: 'base.png',
      canvas: { width: W, height: H },
      box: c.box,
      size: { width: 1024, height: 1024 },
    });
    // The eyes and the mouth «split from the close-up»: the same cut of each layer.
    for (const name of ['Eye R', 'Eye L', 'Mouth']) {
      const l = layer(layers, name);
      l.image = cropCloseUp(l.image, face, { width: 1024, height: 1024 }).image;
      l.entry =
        name === 'Mouth' ? { ...l.entry, box: c.box } : { ...l.entry, crop: 'face.crop.json' };
    }
    // The close-up itself stays in the folder; the set does not list it.
    const base = decodePng(await fs.readBytes('/set/base.png'));
    await writeSet(fs, '/set', layers, base);
    const set = await readLayerSet(fs, '/set');
    const r = checkLayerSet(set);
    expect(r.findings).toEqual([]);
    const psd = readPsdArt(examplePsd());
    for (const name of ['Eye R', 'Eye L', 'Mouth']) {
      const got = r.layers.find((l) => l.name === name)!;
      const want = psd.layers.find((l) => l.name === name)!;
      expect(got.scale).toBeCloseTo(1024 / 416, 2);
      // Within a pixel: the close-up was enlarged and brought back.
      expect(Math.abs(got.bounds!.x - want.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(got.bounds!.y - want.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(got.bounds!.width - want.image.width)).toBeLessThanOrEqual(2);
      expect(Math.abs(got.bounds!.height - want.image.height)).toBeLessThanOrEqual(2);
    }
    // A layer that came back in another shape than its close-up cannot be put back.
    layer(layers, 'Mouth').image = blankImage(1024, 768, [200, 90, 100, 128]);
    await writeSet(fs, '/set', layers, base);
    const bad = checkLayerSet(await readLayerSet(fs, '/set'));
    expect(find(bad, 'size', 'Mouth')!.message).toContain("close-up's box");
    // A crop record for another picture.
    await fs.writeText(
      '/set/face.crop.json',
      JSON.stringify({
        ...JSON.parse(await fs.readText(c.record)),
        canvas: { width: 10, height: 10 },
      }),
    );
    const other = checkLayerSet(await readLayerSet(fs, '/set'));
    expect(find(other, 'size', 'Eye L')!.message).toContain('10 × 10');
  });

  it('keeps a close-up inside the picture, and lets it reach past when it must', () => {
    const whole = flatten(mochiLayers());
    // Near the left edge: moved in rather than padded with nothing.
    const edge = cropCloseUp(whole, { x: 0, y: 300, width: 100, height: 100 }, { pad: 20 });
    expect(edge.box).toEqual({ x: 0, y: 280, width: 140, height: 140 });
    // Wider than the picture: it reaches past both sides, transparent there.
    const wide = cropCloseUp(whole, { x: 0, y: 0, width: W, height: 100 }, { pad: 50 });
    expect(wide.box).toEqual({ x: -50, y: 0, width: 700, height: 200 });
    expect(wide.image.data[3]).toBe(0);
    expect(() => cropCloseUp(whole, { x: 900, y: 0, width: 10, height: 10 })).toThrow(MochiError);
    expect(() => cropCloseUp(whole, { x: 0, y: 0, width: 0, height: 10 })).toThrow(MochiError);
  });

  it(
    'draws an overlay that marks what is bare, outside and different',
    { timeout: WORK },
    async () => {
      const fs = new MemoryFileSystem();
      const layers = mochiLayers().filter((l) => l.name !== 'Hair back' && l.name !== 'Mouth');
      const body = layer(layers, 'Body');
      body.image = moved(body.image, 0, 40);
      await writeSet(fs, '/set', layers);
      const o = layerSetOverlay(await readLayerSet(fs, '/set'), { maxSize: 400 });
      expect([o.width, o.height]).toEqual([300, 400]);
      const colors = new Set<string>();
      for (let i = 0; i < o.data.length; i += 4) colors.add(o.data.subarray(i, i + 3).join(','));
      expect(colors.has('230,40,40')).toBe(true); // bare: the back hair's ring
      expect(colors.has('240,200,30')).toBe(true); // different: the mouth's place
    },
  );
});
