/**
 * A starting rig for a standard set of layers (`rig.starter`): the first rig an agent or a person
 * would otherwise write out command by command, for art whose layers have known roles (a layer set
 * split from one illustration, docs/illustration.md, or any import with the roles given).
 *
 * It only runs ordinary commands, so the log replays without it, and every part of it can be
 * changed afterwards like a rig made by hand. What it makes, each only when its layers are there:
 *
 * - the body: a rotation at the feet for ParamBodyAngleZ, holding the body, the clothes, the limbs
 *   and the head;
 * - the head: a rotation at the neck for ParamAngleZ and, inside it, a warp over the head for
 *   ParamAngleX and ParamAngleY, holding the face, the hair and the face's parts;
 * - the eyes: the lids close on ParamEyeLOpen and ParamEyeROpen (Eye blink group); the iris and
 *   highlight follow ParamEyeBallX and ParamEyeBallY and are clipped by the white;
 * - the mouth: one mouth opens on ParamMouthOpenY; several are variants shown one at a time by
 *   opacity on ParamMouthOpenY and ParamMouthForm (Lip sync group);
 * - the hair: front, back and strands sway on ParamHairFront, ParamHairBack and ParamHairSide,
 *   each with a pendulum driven by the head's angles.
 *
 * It is a start, not a finish: amounts are fixed shares of each part's size, and pivots are
 * guessed from bounds. Arms, a skirt and breathing are left to do by hand, and the result says so.
 */
import { Type, type Static } from '@sinclair/typebox';
import {
  LIMITS,
  MochiError,
  RefOf,
  defineOperation,
  joinPath,
  parseJson,
  readCapped,
  standardParameter,
  type Draft,
  type OperationContext,
  type Tx,
  type Uid,
} from '@mochi-maker/core';
import { LAYER_ROLES } from '@mochi-maker/art';
import { meshReparent } from './reparent.js';

const Args = Type.Object({
  path: Type.Optional(
    Type.String({
      description:
        'an assembled layer set (the folder with layers.json, or that file): roles are read from it, and its layers found in the project by name',
    }),
  ),
  roles: Type.Optional(
    Type.Record(Type.String(), Type.Array(RefOf(['artMesh'])), {
      description:
        'meshes by role, e.g. {"face": ["@mesh:ArtMesh_Face"], "irisL": ["@mesh:ArtMesh_Iris_L"]}; added to those from `path`',
    }),
  ),
  physics: Type.Optional(Type.Boolean({ description: 'pendulums for the hair (default true)' })),
});
type StarterArgs = Static<typeof Args>;

const Result = Type.Object({
  parameters: Type.Array(Type.String(), { description: 'export IDs of parameters created' }),
  reused: Type.Array(Type.String(), { description: 'export IDs of parameters that existed' }),
  deformers: Type.Array(Type.String()),
  meshes: Type.Array(
    Type.Object({
      mesh: Type.String(),
      role: Type.String(),
      parameters: Type.Array(Type.String()),
    }),
  ),
  physics: Type.Array(Type.String(), { description: 'names of physics settings added' }),
  skipped: Type.Array(Type.String(), { description: 'what was not rigged, and why' }),
});
type StarterResult = Static<typeof Result>;

type Pt = [number, number];
interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const HEAD_ROLES = new Set([
  'face',
  'hairFront',
  'hairBack',
  'hairStrand',
  'mouth',
  'nose',
  ...['eye', 'eyeWhite', 'iris', 'highlight', 'lashes', 'brow'].flatMap((r) => [`${r}L`, `${r}R`]),
]);
const BODY_ROLES = new Set(['body', 'clothes', 'skirt', 'armL', 'armR', 'legL', 'legR']);

const pts = (a: ArrayLike<number>): Pt[] => {
  const out: Pt[] = [];
  for (let i = 0; i < a.length; i += 2) out.push([a[i]!, a[i + 1]!]);
  return out;
};
function boundsOf(points: Pt[]): Bounds {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const [x, y] of points) {
    b.x0 = Math.min(b.x0, x);
    b.y0 = Math.min(b.y0, y);
    b.x1 = Math.max(b.x1, x);
    b.y1 = Math.max(b.y1, y);
  }
  return b;
}
const union = (bs: Bounds[]): Bounds => ({
  x0: Math.min(...bs.map((b) => b.x0)),
  y0: Math.min(...bs.map((b) => b.y0)),
  x1: Math.max(...bs.map((b) => b.x1)),
  y1: Math.max(...bs.map((b) => b.y1)),
});

/** A mouth variant's kind, from its name. */
function mouthKind(name: string): 'half' | 'open' | 'smile' | 'round' | 'closed' | undefined {
  if (/half/i.test(name)) return 'half';
  if (/wide|open/i.test(name)) return 'open';
  if (/smil|grin/i.test(name)) return 'smile';
  if (/round|pucker|\boh?\b/i.test(name)) return 'round';
  if (/clos|shut|rest|neutral/i.test(name)) return 'closed';
  return undefined;
}

/** Roles from an assembled set's layers.json, as mesh UIDs by role. */
async function rolesFromSet(
  ctx: OperationContext,
  d: Draft,
  path: string,
  /** Roles the set names that are not roles, with how many layers have each. */
  unknown: Map<string, number>,
): Promise<Map<string, Uid[]>> {
  const fs = ctx.fs;
  if (!fs)
    throw new MochiError(
      'E_ASSET_FORMAT',
      'Reading a layer set needs file access, which this session does not have; give `roles` instead.',
      { path: 'args.path' },
    );
  const file = /\.json$/i.test(path) ? path : joinPath(path, 'layers.json');
  if (!(await fs.exists(file)))
    throw new MochiError('E_NOT_FOUND', `${file} does not exist.`, { path: 'args.path' });
  let json: { layers?: { name?: string; file?: string; group?: string; role?: string }[] };
  try {
    json = parseJson(
      new TextDecoder().decode(await readCapped(fs, file, LIMITS.projectFileBytes)),
    ) as typeof json;
  } catch (e) {
    if (e instanceof MochiError) throw e;
    throw new MochiError('E_ASSET_FORMAT', `${file} is not valid JSON.`, { path: 'args.path' });
  }
  if (!json || !Array.isArray(json.layers))
    throw new MochiError('E_ASSET_FORMAT', `${file} must have a "layers" list.`, {
      path: 'args.path',
    });
  const out = new Map<string, Uid[]>();
  const layers = d.ofKind('layer');
  const meshes = d.ofKind('artMesh');
  for (const [i, e] of json.layers.entries()) {
    const bad = (what: string): never => {
      throw new MochiError('E_ASSET_FORMAT', `${file}: layer ${i + 1} ${what}.`, {
        path: 'args.path',
      });
    };
    if (typeof e !== 'object' || e === null || Array.isArray(e)) bad('must be an object');
    for (const k of ['name', 'file', 'group', 'role'] as const)
      if (e[k] !== undefined && typeof e[k] !== 'string')
        bad(`: "${k}" must be a string (got ${JSON.stringify(e[k])})`);
    if (e.role === undefined) continue;
    if (!(e.role in LAYER_ROLES)) {
      unknown.set(e.role, (unknown.get(e.role) ?? 0) + 1);
      continue;
    }
    const name = e.name ?? (e.file ?? '').replace(/\.png$/i, '');
    const full = [...(e.group ?? '').split('/').filter(Boolean), name].join('/');
    // By where it was imported from, else by its name alone.
    const named = layers.filter((l) => l.name === name);
    const exact = named.filter((l) => l.source?.endsWith(`#${full}`));
    for (const l of exact.length ? exact : named)
      for (const m of meshes)
        if (m.layer === l.uid) out.set(e.role, [...(out.get(e.role) ?? []), m.uid]);
  }
  return out;
}

export const rigStarter = defineOperation({
  name: 'rig.starter',
  summary: 'Make a starting rig for meshes with standard roles: head, eyes, mouth, hair, body.',
  doc: `For freshly imported art whose layers have known roles (an assembled layer set, or \`roles\` given
by hand). Runs ordinary commands, in one transaction:
- body, clothes, limbs: a rotation at the bottom of the body for ParamBodyAngleZ, which also holds
  the head;
- with a \`face\`: a rotation at the neck for ParamAngleZ and a warp over the head inside it for
  ParamAngleX and ParamAngleY, holding the face, hair and face parts. Without a \`face\` layer the
  head is part of the body and is not turned on its own;
- eyes (\`eyeL\`, or \`eyeWhiteL\`, \`irisL\`, \`highlightL\`, \`lashesL\`; and R): the lids close at 0 of
  ParamEyeLOpen / ParamEyeROpen (Eye blink group); iris and highlight move with ParamEyeBallX and
  ParamEyeBallY and are clipped by the white;
- \`mouth\`: one mesh opens downward on ParamMouthOpenY; several are variants, told apart by their
  names (half, open or wide, smile, round; the layer that is visible is the closed one), shown one
  at a time by opacity on ParamMouthOpenY and ParamMouthForm (Lip sync group);
- \`hairFront\`, \`hairBack\`, \`hairStrand\`: sway on ParamHairFront, ParamHairBack and
  ParamHairSide, with a pendulum each, driven by the head's angles (unless \`physics\` is false).

Parameters get the standard IDs and ranges; ones that exist are reused. Roles:
${Object.keys(LAYER_ROLES).join(', ')}; «L» is the character's left, the picture's right. Meshes
that already have a deformer or bindings are refused: this is a start, to adjust afterwards with
the usual commands. Arms, a skirt and breathing are not rigged; \`skipped\` lists what was left
and why.`,
  args: Args,
  result: Result,
  errors: ['E_NOT_FOUND', 'E_ASSET_FORMAT', 'E_ALREADY_BOUND', 'E_SHAPE', 'E_RANGE'],
  examples: [
    {
      description: 'A starting rig for an imported layer set',
      args: { path: 'work/layers' },
    },
    {
      description: 'Roles given by hand',
      args: {
        roles: {
          face: ['@mesh:ArtMesh_Face'],
          eyeL: ['@mesh:ArtMesh_Eye_L'],
          eyeR: ['@mesh:ArtMesh_Eye_R'],
          mouth: ['@mesh:ArtMesh_Mouth'],
          hairFront: ['@mesh:ArtMesh_Hair_front'],
        },
      },
    },
  ],
  async run(ctx, tx, a) {
    return { result: await starter(ctx, tx, a) };
  },
});

async function starter(ctx: OperationContext, tx: Tx, a: StarterArgs): Promise<StarterResult> {
  const d = tx.draft;
  const result: StarterResult = {
    parameters: [],
    reused: [],
    deformers: [],
    meshes: [],
    physics: [],
    skipped: [],
  };

  // ------------------------------------------------ who is what
  const unknown = new Map<string, number>();
  const byRole = a.path ? await rolesFromSet(ctx, d, a.path, unknown) : new Map<string, Uid[]>();
  const known = Object.keys(LAYER_ROLES).join(', ');
  for (const [role, n] of unknown)
    result.skipped.push(
      `${n} layer(s) with the role "${role}", which is not a role (${known}): left as they are`,
    );
  for (const [role, refs] of Object.entries(a.roles ?? {})) {
    if (!(role in LAYER_ROLES))
      throw new MochiError(
        'E_SHAPE',
        `"${role}" is not a role (${Object.keys(LAYER_ROLES).join(', ')}).`,
        { path: `args.roles.${role}` },
      );
    byRole.set(role, [...new Set([...(byRole.get(role) ?? []), ...refs])]);
  }
  const roleOf = new Map<Uid, string>();
  for (const [role, uids] of byRole) for (const u of uids) roleOf.set(u, role);
  if (roleOf.size === 0)
    throw new MochiError(
      'E_SHAPE',
      unknown.size > 0
        ? `No mesh has a role the starting rig knows: the set names only ${[...unknown.keys()].map((r) => `"${r}"`).join(', ')}. The roles are ${known}.`
        : 'No mesh has a role: give `path` (an assembled layer set whose layers are in this project) or `roles`.',
      { path: 'args' },
    );
  const mesh = (u: Uid) => d.getAs(u, 'artMesh');
  for (const u of roleOf.keys()) {
    const m = mesh(u);
    if (m.deformer !== null || m.rig.bindings.length > 0)
      throw new MochiError(
        'E_ALREADY_BOUND',
        `${d.describe(u)} already has a ${m.deformer !== null ? 'deformer' : 'binding'}. The starting rig is for meshes as they were imported; undo the earlier rig, or leave this mesh out of the roles.`,
      );
  }
  const of = (...roles: string[]) => roles.flatMap((r) => byRole.get(r) ?? []);
  const rest = (u: Uid) => pts(mesh(u).rig.keyforms[0]!.positions);
  const used = new Map<Uid, Set<string>>();
  const note = (u: Uid, param: string) =>
    void used.set(u, (used.get(u) ?? new Set<string>()).add(param));

  // ------------------------------------------------ parameters
  const params = new Map<string, Uid>();
  const param = (id: string, keys: number[]): Uid => {
    const known = params.get(id);
    const existing = d.ofKind('parameter').find((p) => p.exportId === id);
    if (existing) {
      const all = [...new Set([...existing.keys, ...keys])].sort((x, y) => x - y);
      if (all.length !== existing.keys.length)
        tx.run('param.setKeys', { target: existing.uid, keys: all });
      if (!known) {
        params.set(id, existing.uid);
        if (!result.parameters.includes(id)) result.reused.push(id);
      }
      return existing.uid;
    }
    const s = standardParameter(id)!;
    const uid = tx.run('param.create', {
      exportId: id,
      name: s.name,
      min: s.min,
      max: s.max,
      default: s.default,
      keys: [...new Set([s.min, s.default, s.max, ...keys])].sort((x, y) => x - y),
    }).uid;
    params.set(id, uid);
    result.parameters.push(id);
    return uid;
  };
  /** Sets one cell's positions from a function of the rest points. */
  const shape = (u: Uid, cell: Record<Uid, number>, f: (p: Pt) => Pt, from: Pt[]) =>
    tx.run('keyform.set', { target: u, cell, values: { positions: from.map(f) } });

  // ------------------------------------------------ what moves with the head, what with the body
  const inHeadPart = (u: Uid) => {
    for (let p = mesh(u).part; p !== null; p = d.getAs(p, 'part').parent)
      if (/^head$/i.test(d.getAs(p, 'part').name)) return true;
    return false;
  };
  const faces = of('face');
  const headMeshes = [...roleOf.keys()].filter(
    (u) => HEAD_ROLES.has(roleOf.get(u)!) || (roleOf.get(u) === 'accessory' && inHeadPart(u)),
  );
  const bodyMeshes = [...roleOf.keys()].filter(
    (u) => BODY_ROLES.has(roleOf.get(u)!) || (roleOf.get(u) === 'accessory' && !inHeadPart(u)),
  );
  const canvasBounds = new Map<Uid, Bounds>();
  for (const u of roleOf.keys()) canvasBounds.set(u, boundsOf(rest(u)));
  const cb = (us: Uid[]) => union(us.map((u) => canvasBounds.get(u)!));

  // ------------------------------------------------ the body's rotation
  let bodyRot: Uid | null = null;
  let bodyOrigin: Pt = [0, 0];
  const bodies = of('body', 'clothes');
  if (bodies.length > 0) {
    const b = cb(bodies);
    bodyOrigin = [(b.x0 + b.x1) / 2, b.y1];
    const z = param('ParamBodyAngleZ', [-10, 0, 10]);
    bodyRot = tx.run('deformer.createRotation', {
      exportId: freeId(d, 'rotation', 'Rotation_Body'),
      name: 'Body',
      origin: { x: bodyOrigin[0], y: bodyOrigin[1] },
    }).uid;
    result.deformers.push(bodyRot);
    tx.run('rig.addBinding', { target: bodyRot, parameter: z, keys: [-10, 0, 10] });
    for (const [key, angle] of [
      [-10, -3],
      [10, 3],
    ] as const)
      tx.run('keyform.set', { target: bodyRot, cell: { [z]: key }, values: { angle } });
  } else if (bodyMeshes.length > 0)
    result.skipped.push('the body: no mesh has the role body or clothes, to place its rotation by');

  // ------------------------------------------------ the head's rotation and warp
  let headWarp: Uid | null = null;
  if (faces.length > 0) {
    const face = cb(faces);
    const all = cb(headMeshes);
    const neck: Pt = [(face.x0 + face.x1) / 2, face.y0 + (face.y1 - face.y0) * 0.92];
    const z = param('ParamAngleZ', [-30, 0, 30]);
    const headRot = tx.run('deformer.createRotation', {
      exportId: freeId(d, 'rotation', 'Rotation_Head'),
      name: 'Head',
      parent: bodyRot,
      origin: bodyRot
        ? { x: neck[0] - bodyOrigin[0], y: neck[1] - bodyOrigin[1] }
        : { x: neck[0], y: neck[1] },
    }).uid;
    tx.run('rig.addBinding', { target: headRot, parameter: z, keys: [-30, 0, 30] });
    for (const [key, angle] of [
      [-30, -10],
      [30, 10],
    ] as const)
      tx.run('keyform.set', { target: headRot, cell: { [z]: key }, values: { angle } });
    // The warp: the head's bounds with room around them, in pixels around the neck.
    const mx = (all.x1 - all.x0) * 0.08;
    const my = (all.y1 - all.y0) * 0.08;
    const rect = {
      x: all.x0 - mx - neck[0],
      y: all.y0 - my - neck[1],
      width: all.x1 - all.x0 + 2 * mx,
      height: all.y1 - all.y0 + 2 * my,
    };
    const N = 5;
    headWarp = tx.run('deformer.createWarp', {
      exportId: freeId(d, 'warp', 'Warp_Head'),
      name: 'Head turn',
      parent: headRot,
      rows: N,
      cols: N,
      rect,
    }).uid;
    result.deformers.push(headRot, headWarp);
    const x = param('ParamAngleX', [-30, 0, 30]);
    const y = param('ParamAngleY', [-30, 0, 30]);
    tx.run('rig.addBinding', { target: headWarp, parameter: x, keys: [-30, 0, 30] });
    tx.run('rig.addBinding', { target: headWarp, parameter: y, keys: [-30, 0, 30] });
    // The middle of the head moves toward where it turns, the outline stays: a turn, suggested.
    const grid = pts(d.getAs(headWarp, 'warp').rig.keyforms.find((k) => k.authored)!.grid);
    for (const kx of [-30, 0, 30])
      for (const ky of [-30, 0, 30]) {
        if (kx === 0 && ky === 0) continue;
        tx.run('keyform.set', {
          target: headWarp,
          cell: { [x]: kx, [y]: ky },
          values: {
            grid: grid.map(([gx, gy]): Pt => {
              const u = (gx - rect.x) / rect.width;
              const v = (gy - rect.y) / rect.height;
              const bulge = Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
              return [
                gx + (kx / 30) * 0.07 * rect.width * bulge,
                gy - (ky / 30) * 0.06 * rect.height * bulge,
              ];
            }),
          },
        });
      }
  } else if (headMeshes.length > 0)
    result.skipped.push(
      'the head turn (ParamAngleX, ParamAngleY, ParamAngleZ): no mesh has the role face, so the head is part of the body layer',
    );

  // ------------------------------------------------ meshes into their deformers, in place
  for (const u of headMeshes) {
    const into = headWarp ?? bodyRot;
    if (into) await meshReparent.run(ctx, tx, { target: u, deformer: into });
  }
  for (const u of bodyMeshes)
    if (bodyRot) await meshReparent.run(ctx, tx, { target: u, deformer: bodyRot });
  if (bodyRot) for (const u of bodyMeshes) note(u, 'ParamBodyAngleZ');
  for (const u of headMeshes) {
    if (headWarp) for (const p of ['ParamAngleX', 'ParamAngleY', 'ParamAngleZ']) note(u, p);
    if (bodyRot) note(u, 'ParamBodyAngleZ');
  }
  // From here, positions are in each mesh's own space; amounts are shares of its bounds there.
  const local = (us: Uid[]) => union(us.map((u) => boundsOf(rest(u))));

  // ------------------------------------------------ eyes
  const blink: Uid[] = [];
  for (const s of ['L', 'R']) {
    const whole = of(`eye${s}`);
    const white = of(`eyeWhite${s}`);
    const iris = of(`iris${s}`);
    const light = of(`highlight${s}`);
    const lashes = of(`lashes${s}`);
    const all = [...whole, ...white, ...iris, ...light, ...lashes];
    if (all.length === 0) continue;
    const eye = local(white.length ? white : whole.length ? whole : all);
    const w = eye.x1 - eye.x0;
    const h = eye.y1 - eye.y0;
    const close = eye.y0 + h * 0.78;
    const open = param(`ParamEye${s}Open`, [0, 1]);
    blink.push(open);
    const gaze = [...iris, ...light];
    const gx = gaze.length ? param('ParamEyeBallX', [-1, 0, 1]) : null;
    const gy = gaze.length ? param('ParamEyeBallY', [-1, 0, 1]) : null;
    for (const u of all) {
      const from = rest(u);
      const flat = lashes.includes(u) ? 0.3 : 0.05;
      const moves = gaze.includes(u);
      tx.run('rig.addBinding', { target: u, parameter: open, keys: [0, 1] });
      note(u, `ParamEye${s}Open`);
      if (moves) {
        tx.run('rig.addBinding', { target: u, parameter: gx!, keys: [-1, 0, 1] });
        tx.run('rig.addBinding', { target: u, parameter: gy!, keys: [-1, 0, 1] });
        note(u, 'ParamEyeBallX');
        note(u, 'ParamEyeBallY');
      }
      for (const o of [0, 1])
        for (const kx of moves ? [-1, 0, 1] : [0])
          for (const ky of moves ? [-1, 0, 1] : [0]) {
            if (o === 1 && kx === 0 && ky === 0) continue;
            shape(
              u,
              moves ? { [open]: o, [gx!]: kx, [gy!]: ky } : { [open]: o },
              ([px, py]) => {
                const x = px + kx * 0.12 * w;
                const y = py - ky * 0.1 * h;
                return [x, o === 1 ? y : close + (y - close) * flat];
              },
              from,
            );
          }
    }
    // The iris and the highlight show only inside the white.
    if (white.length) for (const u of gaze) tx.run('mesh.setClip', { target: u, masks: white });
    else if (gaze.length)
      result.skipped.push(
        `clipping the ${s === 'L' ? 'left' : 'right'} iris: no mesh has the role eyeWhite${s}`,
      );
    if (gaze.length === 0)
      result.skipped.push(
        `the ${s === 'L' ? 'left' : 'right'} eye's gaze (ParamEyeBallX, ParamEyeBallY): no mesh has the role iris${s}`,
      );
  }

  // ------------------------------------------------ the mouth
  const mouths = of('mouth');
  const lip: Uid[] = [];
  if (mouths.length === 1) {
    const u = mouths[0]!;
    const b = local([u]);
    const mid = (b.y0 + b.y1) / 2;
    const h = b.y1 - b.y0;
    const openY = param('ParamMouthOpenY', [0, 1]);
    lip.push(openY);
    tx.run('rig.addBinding', { target: u, parameter: openY, keys: [0, 1] });
    note(u, 'ParamMouthOpenY');
    // The lower half goes down: twice as tall when open.
    shape(u, { [openY]: 1 }, ([x, y]) => [x, y + (Math.max(0, y - mid) / (h / 2)) * h], rest(u));
  } else if (mouths.length > 1) {
    const kinds = new Map<Uid, ReturnType<typeof mouthKind>>();
    for (const u of mouths) {
      const m = mesh(u);
      const visible = m.layer ? d.getAs(m.layer, 'layer').visible : true;
      kinds.set(u, mouthKind(m.name) ?? (visible ? 'closed' : undefined));
    }
    const has = (k: string) => [...kinds.values()].includes(k as never);
    const openKeys = [0, ...(has('half') ? [0.5] : []), ...(has('half') || has('open') ? [1] : [])];
    const formKeys = [...(has('round') ? [-1] : []), 0, ...(has('smile') ? [1] : [])];
    const openY = openKeys.length > 1 ? param('ParamMouthOpenY', openKeys) : null;
    const form = formKeys.length > 1 ? param('ParamMouthForm', formKeys) : null;
    if (openY) lip.push(openY);
    /** The variant shown at a cell. */
    const shown = (o: number, f: number) =>
      o === 1
        ? has('open')
          ? 'open'
          : 'half'
        : o === 0.5
          ? 'half'
          : f === 1
            ? 'smile'
            : f === -1
              ? 'round'
              : 'closed';
    for (const u of mouths) {
      const kind = kinds.get(u);
      if (!kind)
        result.skipped.push(
          `${d.describe(u)}: a mouth variant whose name says neither half, open, wide, smile, round nor closed; it is hidden (opacity 0)`,
        );
      if (openY) tx.run('rig.addBinding', { target: u, parameter: openY, keys: openKeys });
      if (form) tx.run('rig.addBinding', { target: u, parameter: form, keys: formKeys });
      if (openY) note(u, 'ParamMouthOpenY');
      if (form) note(u, 'ParamMouthForm');
      if (!openY && !form) {
        tx.run('keyform.set', { target: u, values: { opacity: kind === 'closed' ? 1 : 0 } });
        continue;
      }
      for (const o of openY ? openKeys : [0])
        for (const f of form ? formKeys : [0])
          tx.run('keyform.set', {
            target: u,
            cell: { ...(openY ? { [openY]: o } : {}), ...(form ? { [form]: f } : {}) },
            values: { opacity: shown(o, f) === kind ? 1 : 0 },
          });
    }
    if (!openY)
      result.skipped.push(
        'opening the mouth (ParamMouthOpenY): no mouth variant is named half, open or wide',
      );
  }
  if (blink.length || lip.length) {
    const g = d.project().standardGroups;
    tx.run('meta.setStandardGroups', {
      eyeBlink: [...new Set([...g.eyeBlink, ...blink])],
      lipSync: [...new Set([...g.lipSync, ...lip])],
    });
  }

  // ------------------------------------------------ hair
  for (const [role, id, name, length] of [
    ['hairFront', 'ParamHairFront', 'Hair front', 10],
    ['hairStrand', 'ParamHairSide', 'Hair side', 14],
    ['hairBack', 'ParamHairBack', 'Hair back', 18],
  ] as const) {
    const hair = of(role);
    if (hair.length === 0) continue;
    const p = param(id, [-1, 0, 1]);
    for (const u of hair) {
      const from = rest(u);
      const b = boundsOf(from);
      const h = b.y1 - b.y0;
      // In canvas pixels the tips move 6 % of the hair's length; the roots stay.
      const c = canvasBounds.get(u)!;
      const perPixel = (b.x1 - b.x0) / Math.max(1e-6, c.x1 - c.x0);
      const reach = 0.06 * (c.y1 - c.y0) * perPixel;
      tx.run('rig.addBinding', { target: u, parameter: p, keys: [-1, 0, 1] });
      note(u, id);
      for (const k of [-1, 1])
        shape(u, { [p]: k }, ([x, y]) => [x + k * reach * ((y - b.y0) / h) ** 2, y], from);
    }
    if (a.physics === false) continue;
    const inputs = [
      ...(params.has('ParamAngleX')
        ? [{ parameter: params.get('ParamAngleX')!, weight: 60, type: 'X' as const }]
        : []),
      ...(params.has('ParamAngleZ')
        ? [{ parameter: params.get('ParamAngleZ')!, weight: 60, type: 'Angle' as const }]
        : []),
      ...(params.has('ParamBodyAngleZ')
        ? [{ parameter: params.get('ParamBodyAngleZ')!, weight: 40, type: 'Angle' as const }]
        : []),
    ];
    if (inputs.length === 0) {
      result.skipped.push(`physics for ${name.toLowerCase()}: nothing turns to drive it`);
      continue;
    }
    if (d.ofKind('physicsSetting').some((s) => s.name === name)) {
      result.skipped.push(`physics for ${name.toLowerCase()}: a setting named "${name}" exists`);
      continue;
    }
    tx.run('physics.addSetting', {
      name,
      inputs,
      outputs: [{ parameter: p, weight: 100, type: 'Angle', particle: 1, scale: 1 }],
      particles: [
        { x: 0, y: 0, mobility: 1, delay: 1, acceleration: 1, radius: 0 },
        { x: 0, y: length, mobility: 0.95, delay: 0.9, acceleration: 1.5, radius: length },
      ],
      normalization: {
        position: { min: -10, default: 0, max: 10 },
        angle: { min: -10, default: 0, max: 10 },
      },
    });
    result.physics.push(name);
  }

  // ------------------------------------------------ what is left
  for (const [role, what] of [
    ['armL', 'the left arm (ParamArmLA): its shoulder is a matter of judgment'],
    ['armR', 'the right arm (ParamArmRA): its shoulder is a matter of judgment'],
    ['skirt', 'the skirt: a warp with physics'],
    ['browL', 'the left brow (ParamBrowLY)'],
    ['browR', 'the right brow (ParamBrowRY)'],
  ] as const)
    if (of(role).length)
      result.skipped.push(`${what}: it follows its parent, and is not rigged on its own`);
  if (bodies.length) result.skipped.push('breathing (ParamBreath): a warp over the chest');
  result.meshes = [...roleOf.entries()].map(([u, role]) => ({
    mesh: u,
    role,
    parameters: [...(used.get(u) ?? [])].sort(),
  }));
  return result;
}

/** A free export ID: the wanted one, or it with a number. */
function freeId(d: Draft, kind: 'rotation' | 'warp', id: string): string {
  const taken = new Set(d.ofKind(kind).map((o) => o.exportId));
  if (!taken.has(id)) return id;
  for (let i = 2; ; i++) if (!taken.has(`${id}_${i}`)) return `${id}_${i}`;
}

export type { StarterArgs, StarterResult };
