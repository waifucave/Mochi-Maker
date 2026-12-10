/**
 * The illustration workflow (docs/illustration.md) from its fifth stage on, through the MCP
 * tools: a layer set is checked, assembled, imported, given a starting rig, checked by numbers at
 * poses, and exported to a model Mochi2D runs. The set is the guide's art split in code; no
 * image model and no network are involved.
 */
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NodeFileSystem } from '@mochi-maker/core/node';
import { MochiMcpServer } from '@mochi-maker/mcp';
import { MemoryFileSource, ModelRuntime } from 'mochi2d/headless';
import { mochiSplitSet, writeSet } from '../../art/test/mochiset.js';
import { examplePsd } from '../../editor/test/guide-art.js';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * The limit for the tests here that take a set through the whole workflow: the longest took
 * 3.1 s on two busy cores.
 */
const WORK = 60_000;

let root: string;
let outside: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mochi-illustration-'));
  outside = await mkdtemp(join(tmpdir(), 'mochi-illustration-outside-'));
  await writeFile(join(root, 'mochi.psd'), examplePsd());
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

function client() {
  const server = new MochiMcpServer({ allowDirs: [root], author: 'agent:illustration' });
  let id = 0;
  const call = async (name: string, args: Json = {}) =>
    (
      (await server.handle({
        jsonrpc: '2.0',
        id: ++id,
        method: 'tools/call',
        params: { name, arguments: args },
      })) as Json
    ).result as Json;
  const tool = async (name: string, args: Json = {}) => {
    const r = await call(name, args);
    if (r.isError) throw new Error(`${name}: ${JSON.stringify(r.structuredContent.error)}`);
    return r.structuredContent as Json;
  };
  const fails = async (name: string, args: Json = {}) =>
    (await call(name, args)).structuredContent.error as Json;
  return { tool, fails };
}

describe('from a layer set to a model, by an agent', () => {
  it(
    'checks, assembles, imports, rigs with rig.starter, evaluates and exports',
    { timeout: WORK },
    async () => {
      const { tool, fails } = client();
      const work = join(root, 'work');
      const { layers, base } = mochiSplitSet();
      await writeSet(new NodeFileSystem(), work, layers, base);

      // Stage 5: the set is clean, and assembles.
      const checked = await tool('mochi_layers', { action: 'check', path: work });
      expect(checked.findings).toEqual([]);
      const assembled = await tool('mochi_layers', {
        action: 'assemble',
        path: work,
        out: join(work, 'layers'),
      });
      expect(assembled.layers).toHaveLength(12);

      // Stage 6: import, the hidden mouth variant too.
      await tool('mochi_project', { action: 'new', path: join(work, 'Mochi.mochi') });
      const imported = await tool('mochi_import_art', {
        path: join(work, 'layers'),
        options: { includeHidden: true },
      });
      expect(imported.itemResults[0].meshes).toHaveLength(12);

      // Stage 7: the starting rig, one transaction.
      const dry = await tool('mochi_run', {
        label: 'Starting rig',
        commands: [{ name: 'rig.starter', args: { path: join(work, 'layers') } }],
        dryRun: true,
      });
      expect(dry.committed).toBe(false);
      const rigged = await tool('mochi_run', {
        label: 'Starting rig',
        commands: [{ name: 'rig.starter', args: { path: join(work, 'layers') } }],
      });
      const r = rigged.itemResults[0] as Json;
      expect(r.parameters).toEqual([
        'ParamBodyAngleZ',
        'ParamAngleZ',
        'ParamAngleX',
        'ParamAngleY',
        'ParamEyeLOpen',
        'ParamEyeBallX',
        'ParamEyeBallY',
        'ParamEyeROpen',
        'ParamMouthOpenY',
        'ParamHairFront',
        'ParamHairBack',
      ]);
      expect(r.reused).toEqual([]);
      expect(r.deformers).toHaveLength(3);
      expect(r.physics).toEqual(['Hair front', 'Hair back']);
      expect(r.skipped).toEqual(['breathing (ParamBreath): a warp over the chest']);
      const iris = r.meshes.find((m: Json) => m.role === 'irisL');
      expect(iris.parameters).toEqual([
        'ParamAngleX',
        'ParamAngleY',
        'ParamAngleZ',
        'ParamBodyAngleZ',
        'ParamEyeBallX',
        'ParamEyeBallY',
        'ParamEyeLOpen',
      ]);
      const irisMesh = await tool('mochi_query', { ref: '@mesh:ArtMesh_Iris_L' });
      const white = await tool('mochi_query', { ref: '@mesh:ArtMesh_Eye_white_L' });
      expect(irisMesh.clip).toEqual({ masks: [white.uid], invert: false });
      const project = await tool('mochi_query', { ref: 'project' });
      expect(project.standardGroups.eyeBlink).toHaveLength(2);
      expect(project.standardGroups.lipSync).toHaveLength(1);

      // Stage 8: it validates, and the numbers at poses are a rig's.
      const valid = await tool('mochi_validate', { targetVersion: 'auto' });
      expect(valid.violations).toEqual([]);
      expect(valid.lint.filter((l: Json) => l.severity === 'error')).toEqual([]);
      expect(valid.export.ok).toBe(true);
      const at = async (parameters: Record<string, number> = {}) => {
        const e = await tool('mochi_evaluate', { parameters });
        const by = new Map<string, Json>(e.drawables.map((d: Json) => [d.id, d]));
        return (id: string) => {
          const d = by.get(`ArtMesh_${id}`)!;
          const b = d.bounds;
          return {
            opacity: d.opacity as number,
            w: b.maxX - b.minX,
            h: b.maxY - b.minY,
            cx: (b.minX + b.maxX) / 2,
            cy: (b.minY + b.maxY) / 2,
            ...b,
          };
        };
      };
      const rest = await at();
      // At rest everything is where the layers put it.
      expect(rest('Iris_L').cx).toBeCloseTo(355, 0);
      expect(rest('Face').minX).toBeCloseTo(160 - 3, 0);
      expect([rest('Mouth').opacity, rest('Mouth_open').opacity]).toEqual([1, 0]);

      const shut = await at({ ParamEyeLOpen: 0 });
      expect(shut('Eye_white_L').h).toBeLessThan(rest('Eye_white_L').h * 0.1);
      expect(shut('Iris_L').h).toBeLessThan(rest('Iris_L').h * 0.1);
      expect(shut('Eye_white_R').h).toBeCloseTo(rest('Eye_white_R').h, 3);

      const look = await at({ ParamEyeBallX: 1, ParamEyeBallY: 1 });
      expect(look('Iris_L').cx - rest('Iris_L').cx).toBeGreaterThan(4);
      expect(look('Iris_R').cx - rest('Iris_R').cx).toBeGreaterThan(4);
      expect(look('Iris_L').cy - rest('Iris_L').cy).toBeLessThan(-4);
      expect(look('Highlight_L').cx - rest('Highlight_L').cx).toBeGreaterThan(4);
      expect(look('Eye_white_L').cx).toBeCloseTo(rest('Eye_white_L').cx, 3);

      const turn = await at({ ParamAngleX: 30 });
      // The middle of the head goes right; its outline nearly stays.
      expect(turn('Mouth').cx - rest('Mouth').cx).toBeGreaterThan(10);
      expect(Math.abs(turn('Hair_back').minX - rest('Hair_back').minX)).toBeLessThan(6);
      expect(turn('Body').cx).toBeCloseTo(rest('Body').cx, 3);
      const up = await at({ ParamAngleY: 30 });
      expect(up('Mouth').cy - rest('Mouth').cy).toBeLessThan(-5);

      const roll = await at({ ParamAngleZ: 30 });
      expect(roll('Hair_front').cx - rest('Hair_front').cx).toBeGreaterThan(20);
      expect(roll('Body').cx).toBeCloseTo(rest('Body').cx, 3);
      const lean = await at({ ParamBodyAngleZ: 10 });
      expect(lean('Face').cx - rest('Face').cx).toBeGreaterThan(10);
      expect(lean('Body').maxX - rest('Body').maxX).toBeGreaterThan(1);

      const open = await at({ ParamMouthOpenY: 1 });
      expect([open('Mouth').opacity, open('Mouth_open').opacity]).toEqual([0, 1]);

      const sway = await at({ ParamHairFront: 1 });
      expect(sway('Hair_front').maxX - rest('Hair_front').maxX).toBeGreaterThan(3);
      expect(sway('Hair_front').minY).toBeCloseTo(rest('Hair_front').minY, 3);
      const back = await at({ ParamHairBack: -1 });
      expect(back('Hair_back').minX - rest('Hair_back').minX).toBeLessThan(-5);

      // Stage 9: the export runs in Mochi2D, and the hair swings after the head.
      const out = join(work, 'export');
      await tool('mochi_project', { action: 'save' });
      await tool('mochi_export', { out, mocVersion: 'auto' });
      const files = new Map<string, Uint8Array>();
      for (const f of await readdir(out, { recursive: true, withFileTypes: true }))
        if (f.isFile()) {
          const path = join(f.parentPath, f.name);
          files.set(relative(out, path).split('\\').join('/'), await readFile(path));
        }
      const stem = [...files.keys()].find((f) => f.endsWith('.model3.json'))!;
      const settings = JSON.parse(new TextDecoder().decode(files.get(stem)!));
      expect(settings.Groups).toEqual([
        { Target: 'Parameter', Name: 'EyeBlink', Ids: ['ParamEyeLOpen', 'ParamEyeROpen'] },
        { Target: 'Parameter', Name: 'LipSync', Ids: ['ParamMouthOpenY'] },
      ]);
      const rt = await ModelRuntime.load(new MemoryFileSource('agent', files), stem);
      rt.setParameter('ParamAngleZ', 30);
      let hair = 0;
      for (let i = 0; i < 60; i++) {
        rt.update(1 / 60);
        hair = Math.max(hair, Math.abs(rt.getParameter('ParamHairBack')));
      }
      expect(hair).toBeGreaterThan(0.05);

      // It is one step: a second run is refused, and one undo takes it all back.
      const again = await fails('mochi_run', {
        label: 'Again',
        commands: [{ name: 'rig.starter', args: { path: join(work, 'layers') } }],
      });
      expect(again).toMatchObject({ code: 'E_ALREADY_BOUND', command: 'rig.starter' });
      await tool('mochi_undo', { steps: 1 });
      const undone = await tool('mochi_query', { kind: ['parameter', 'warp', 'rotation'] });
      expect(undone.total).toBe(0);
      // Files only inside the allowed directories.
      expect(
        await fails('mochi_run', {
          label: 'Outside',
          commands: [{ name: 'rig.starter', args: { path: join(outside, 'layers') } }],
        }),
      ).toMatchObject({ code: 'E_FORBIDDEN' });
      await tool('mochi_project', { action: 'close', discard: true });
    },
  );

  it(
    'rigs by roles given by hand, reuses parameters, and says what it left',
    { timeout: WORK },
    async () => {
      const { tool, fails } = client();
      await tool('mochi_project', { action: 'new', path: join(root, 'ByHand.mochi') });
      await tool('mochi_import_art', { path: join(root, 'mochi.psd') });
      // A parameter that is there already, with fewer keys.
      await tool('mochi_run', {
        label: 'Before',
        commands: [
          {
            name: 'param.create',
            args: { exportId: 'ParamAngleZ', min: -30, max: 30, default: 0, keys: [0] },
          },
        ],
      });
      const roles = {
        eyeL: ['@mesh:ArtMesh_Eye_L'],
        eyeR: ['@mesh:ArtMesh_Eye_R'],
        mouth: ['@mesh:ArtMesh_Mouth'],
        hairFront: ['@mesh:ArtMesh_Hair_front'],
        face: ['@mesh:ArtMesh_Face'],
      };
      const r = (
        await tool('mochi_run', {
          label: 'Starting rig',
          commands: [{ name: 'rig.starter', args: { roles, physics: false } }],
        })
      ).itemResults[0] as Json;
      expect(r.reused).toEqual(['ParamAngleZ']);
      expect(r.parameters).not.toContain('ParamBodyAngleZ');
      expect(r.physics).toEqual([]);
      expect(r.skipped).toEqual([
        "the left eye's gaze (ParamEyeBallX, ParamEyeBallY): no mesh has the role irisL",
        "the right eye's gaze (ParamEyeBallX, ParamEyeBallY): no mesh has the role irisR",
      ]);
      const z = await tool('mochi_query', { ref: '@param:ParamAngleZ' });
      expect(z.keys).toEqual([-30, 0, 30]);
      // One mouth: it opens downward.
      const height = async (parameters: Record<string, number>) => {
        const e = await tool('mochi_evaluate', { parameters, ids: ['ArtMesh_Mouth'] });
        return e.drawables[0].bounds.maxY - e.drawables[0].bounds.minY;
      };
      expect(await height({ ParamMouthOpenY: 1 })).toBeGreaterThan((await height({})) * 1.6);
      // The body and the back hair had no role: they are as they were.
      const body = await tool('mochi_query', { ref: '@mesh:ArtMesh_Body' });
      expect([body.deformer, body.rig.bindings]).toEqual([null, []]);

      expect(
        await fails('mochi_run', {
          label: 'No roles',
          commands: [{ name: 'rig.starter', args: {} }],
        }),
      ).toMatchObject({ code: 'E_SHAPE' });
      expect(
        await fails('mochi_run', {
          label: 'Unknown role',
          commands: [{ name: 'rig.starter', args: { roles: { tail: ['@mesh:ArtMesh_Body'] } } }],
        }),
      ).toMatchObject({ code: 'E_SHAPE' });
      await tool('mochi_project', { action: 'close', discard: true });
    },
  );

  it(
    'refuses a layers.json that is not one, and names roles that are not roles',
    { timeout: WORK },
    async () => {
      const { tool, fails } = client();
      await tool('mochi_project', { action: 'new', path: join(root, 'Roles.mochi') });
      await tool('mochi_import_art', { path: join(root, 'mochi.psd') });
      const dir = join(root, 'roles');
      await mkdir(dir, { recursive: true });
      const starter = (layers: unknown) =>
        writeFile(join(dir, 'layers.json'), JSON.stringify({ layers })).then(() => ({
          label: 'Starting rig',
          commands: [{ name: 'rig.starter', args: { path: dir } }],
        }));
      for (const layers of [[null, 5, 'x'], [[]], [{ name: 'Face', role: 7 }], [{ name: {} }]]) {
        const e = await fails('mochi_run', await starter(layers));
        expect(e, JSON.stringify(layers)).toMatchObject({ code: 'E_ASSET_FORMAT' });
        expect(e.message).toContain('layer 1');
      }
      // Only roles that are not roles: nothing would be rigged, and that is an error, not a success.
      const none = await fails(
        'mochi_run',
        await starter([
          { name: 'Face', role: 'evil' },
          { name: 'Mouth', role: 'evil' },
        ]),
      );
      expect(none).toMatchObject({ code: 'E_SHAPE' });
      expect(none.message).toContain('"evil"');
      // Some known, some not: the known ones are rigged, the others named.
      const r = (
        await tool(
          'mochi_run',
          await starter([
            { name: 'Mouth', role: 'mouth' },
            { name: 'Body', role: 'other' },
            { name: 'Face', role: 'evil' },
            { name: 'Eye L', role: 'evil' },
          ]),
        )
      ).itemResults[0] as Json;
      expect(r.skipped[0]).toContain('2 layer(s) with the role "evil"');
      expect(r.meshes.map((m: Json) => [m.role, m.parameters])).toEqual([
        ['mouth', ['ParamMouthOpenY']],
        ['other', []],
      ]);
      await tool('mochi_project', { action: 'close', discard: true });
    },
  );
});
