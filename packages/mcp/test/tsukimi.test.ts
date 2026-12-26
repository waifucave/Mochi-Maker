/** The sample model «Tsukimi»: the committed folder is her project's export, and she moves. */
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Project } from '@mochi-maker/api';
import { MemoryFileSource, ModelRuntime } from 'mochi2d/headless';
import { describe, expect, it } from 'vitest';

const SAMPLES = fileURLToPath(new URL('../../../samples/', import.meta.url));

async function filesOf(dir: string): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  for (const f of await readdir(dir, { recursive: true, withFileTypes: true }))
    if (f.isFile()) {
      const path = join(f.parentPath, f.name);
      files.set(relative(dir, path).split('\\').join('/'), new Uint8Array(await readFile(path)));
    }
  return files;
}

const IDLE = 'motions/Idle.motion3.json';

const load = async (files: Map<string, Uint8Array>) =>
  ModelRuntime.load(new MemoryFileSource('tsukimi', files), 'tsukimi.model3.json');

describe('the sample model «Tsukimi»', () => {
  it('is exactly what her project exports', async () => {
    const out = await mkdtemp(join(tmpdir(), 'tsukimi-'));
    try {
      const p = await Project.open(join(SAMPLES, 'tsukimi.mochi'));
      await p.export(out);
      await p.close();
      const exported = await filesOf(out);
      exported.delete('mochi-export.json'); // the export report, not part of the model
      const committed = await filesOf(join(SAMPLES, 'tsukimi'));
      expect([...exported.keys()].sort()).toEqual([...committed.keys()].sort());
      for (const [path, bytes] of exported)
        expect(Buffer.compare(bytes, committed.get(path)!), path).toBe(0);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 60_000);

  it('blinks, speaks, and her hair, tie and skirt follow the head and the body', async () => {
    const files = await filesOf(join(SAMPLES, 'tsukimi'));
    const settings = JSON.parse(new TextDecoder().decode(files.get('tsukimi.model3.json')!));
    expect(settings.Groups).toEqual([
      { Target: 'Parameter', Name: 'EyeBlink', Ids: ['ParamEyeLOpen', 'ParamEyeROpen'] },
      { Target: 'Parameter', Name: 'LipSync', Ids: ['ParamMouthOpenY'] },
    ]);
    expect(settings.FileReferences.Expressions).toHaveLength(6);
    expect(settings.FileReferences.Textures).toHaveLength(2);
    expect(settings.FileReferences.Motions.Idle).toHaveLength(1);

    const rt = await load(files);
    expect(await rt.startMotion('Tap', 1)).not.toBe(false); // Tilt
    const swing = ['HairFront', 'HairSide', 'HairBack', 'Ornament', 'Loose', 'Tie', 'Skirt'];
    const peak: Record<string, number> = {};
    for (let i = 0; i < 150; i++) {
      rt.update(1 / 60);
      for (const n of swing)
        peak[n] = Math.max(peak[n] ?? 0, Math.abs(rt.getParameter(`Param${n}`)));
    }
    for (const n of swing) expect(peak[n], n).toBeGreaterThan(0.2);
  }, 60_000);

  it('idles in a loop without a jump', async () => {
    const files = await filesOf(join(SAMPLES, 'tsukimi'));
    const motion = JSON.parse(new TextDecoder().decode(files.get(IDLE)!));
    expect(motion.Meta.Loop).toBe(true);
    expect(motion.Meta.Duration).toBe(7.2);
    for (const c of motion.Curves as { Id: string; Segments: number[] }[])
      expect(c.Segments.at(-1), c.Id).toBeCloseTo(c.Segments[1]!, 3);
  });
});
