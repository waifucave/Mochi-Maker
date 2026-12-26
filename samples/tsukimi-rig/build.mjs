/**
 * Builds the sample model «Tsukimi»: imports her layers, makes the meshes, rigs them, adds physics,
 * expressions and motions, and writes the project and the exported model.
 *
 *   npm run build && node samples/tsukimi-rig/build.mjs [layer folder]
 *
 * Without a folder it takes the layers from the committed project (`samples/tsukimi.mochi`), so the
 * rig can be changed and rebuilt from the repository alone. A folder needs a `layers.json`
 * (docs/art.md) with the same layer names; other art with those names gets the same rig.
 */
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode } from 'fast-png';
import { Project } from '../../packages/api/dist/index.js';
import { BODY_PARAMS, bodyRig } from './body.mjs';
import { headRig, NEARLY_SHUT, PARAMS } from './head.mjs';
import { life } from './life.mjs';
import { Rig, ROOM } from './rig.mjs';

const samples = fileURLToPath(new URL('..', import.meta.url));
const committed = join(samples, 'tsukimi.mochi');
const work = await mkdtemp(join(tmpdir(), 'tsukimi-'));
const list = (p, kind) => {
  const found = p.query({ kind });
  return (found.items ?? found).map((o) => p.get(o.uid));
};

/** Writes the committed project's layers as a layer folder. */
async function layersOfProject(dir) {
  await mkdir(dir);
  const read = async (f) => JSON.parse(await readFile(join(committed, f), 'utf8'));
  const { layers } = await read('layers.json');
  const out = [];
  for (const [i, l] of layers.entries()) {
    const file = `${String(i + 1).padStart(2, '0')}.png`;
    await cp(join(committed, 'assets', `sha256-${l.asset}.png`), join(dir, file));
    out.push({
      file,
      name: l.name,
      group: l.source.split('#')[1].split('/')[0],
      x: l.x - ROOM.side,
      y: l.y - ROOM.top,
    });
  }
  const { project } = await read('mochi-project.json');
  const width = project.canvas.width - 2 * ROOM.side;
  const height = project.canvas.height - ROOM.top;
  await writeFile(join(dir, 'layers.json'), JSON.stringify({ width, height, layers: out }));
}

try {
  const given = process.argv[2] && resolve(process.argv[2]);
  process.chdir(work); // each layer records its source as a path: keep it short and neutral
  if (given) await cp(given, 'tsukimi-layers', { recursive: true });
  else await layersOfProject('tsukimi-layers');
  const spec = JSON.parse(await readFile('tsukimi-layers/layers.json', 'utf8'));

  const canvas = { width: spec.width + 2 * ROOM.side, height: spec.height + ROOM.top };
  const moved = spec.layers.map((l) => ({ ...l, x: l.x + ROOM.side, y: l.y + ROOM.top }));
  await writeFile('tsukimi-layers/layers.json', JSON.stringify({ ...canvas, layers: moved }));

  const p = await Project.create('tsukimi.mochi', canvas);
  await p.importArt('tsukimi-layers', { spacing: 60, includeHidden: true });

  // Small parts get a finer mesh than large ones.
  await p.run(
    'Finer meshes for small parts',
    list(p, 'artMesh').map((m) => {
      const at = m.rig.keyforms[0].positions;
      const size = (k) => Math.max(...at.map((q) => q[k])) - Math.min(...at.map((q) => q[k]));
      const spacing = Math.round(Math.max(9, Math.min(60, Math.sqrt(size(0) * size(1)) / 9)));
      return {
        name: 'mesh.regenerate',
        args: { target: m.uid, spacing, boundarySpacing: spacing },
      };
    }),
  );

  // Both eyes have parts of the same names, so those are told apart by their group.
  const parts = Object.fromEntries(list(p, 'part').map((q) => [q.uid, q.name]));
  const meshes = {};
  for (const m of list(p, 'artMesh')) {
    const eye = /^Eye [RL]/.exec(parts[m.part] ?? '');
    meshes[eye ? `${m.name} ${eye[0]}` : m.name] = {
      ref: m.uid,
      points: m.rig.keyforms[0].positions.map(([x, y]) => [x - ROOM.side, y - ROOM.top]),
    };
  }

  // Outlines of the eye parts, on the canvas: the first and last opaque row of each column.
  const outline = async (name, group) => {
    const l = spec.layers.find((q) => q.name === name && q.group.startsWith(group));
    const { width, height, data, channels } = decode(
      await readFile(join('tsukimi-layers', l.file)),
    );
    const top = {};
    const bottom = {};
    for (let x = 0; x < width; x++)
      for (let y = 0; y < height; y++)
        if (data[(y * width + x) * channels + channels - 1] > 128) {
          top[x + l.x] ??= y + l.y;
          bottom[x + l.x] = y + l.y;
        }
    return { top, bottom };
  };
  const eyes = {};
  for (const s of ['R', 'L'])
    eyes[s] = {
      white: await outline('White', `Eye ${s}`),
      lash: await outline('Lash upper', `Eye ${s}`),
      low: await outline('Lash lower', `Eye ${s}`),
    };

  const { value: rig } = p.transact('Rig', (tx) => {
    for (const [exportId, name, min, max, def] of [...PARAMS, ...BODY_PARAMS])
      tx.param.create({
        exportId,
        name,
        min,
        max,
        default: def,
        keys: /^ParamEye[LR]Open$/.test(exportId)
          ? [0, NEARLY_SHUT, 0.5, 1]
          : [min, (min + max) / 2, max],
      });
    const r = new Rig(tx, meshes);
    r.eyes = eyes;
    headRig(r, bodyRig(r));
    return r;
  });
  if (rig.missing) throw new Error(`These layers are missing: ${rig.missing.join(', ')}`);
  p.transact('Physics, expressions and motions', (tx) => {
    life(tx);
    tx.project.setExportSettings({ fileStem: 'tsukimi', atlasSize: 4096 });
  });
  await p.save();
  await p.export('tsukimi');
  await p.close();
  await rm('tsukimi/mochi-export.json', { force: true }); // the export report, not part of the model
  for (const name of ['tsukimi.mochi', 'tsukimi']) {
    await rm(join(samples, name), { recursive: true, force: true });
    await cp(name, join(samples, name), { recursive: true });
  }
  console.log(
    `${Object.keys(meshes).length} meshes, written to samples/tsukimi.mochi and samples/tsukimi`,
  );
} finally {
  process.chdir(samples);
  await rm(work, { recursive: true, force: true });
}
