import { expect, it, vi } from 'vitest';
import { mkdtemp, rm, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NodeFileSystem } from '@mochi-maker/core/node';
import {
  Session,
  MemoryAssetStore,
  saveProject,
  loadProject,
  canonicalText,
} from '@mochi-maker/core';

const fail = vi.hoisted(() => ({ at: 0, seen: 0, change: '' }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...original,
    readFile: async (path: string, ...rest: []) => {
      const bytes = await original.readFile(path, ...rest);
      if (path === fail.change) {
        fail.change = '';
        await original.writeFile(path, Buffer.concat([bytes, Buffer.from(' ')]));
      }
      return bytes;
    },
    rename: async (from: string, to: string) => {
      if (fail.at && ++fail.seen === fail.at)
        throw Object.assign(new Error('interrupted'), { code: 'EIO' });
      return original.rename(from, to);
    },
  };
});
it('reopens the previous revision when publishing a staged file fails', async () => {
  const evidence = [];
  for (const at of [1, 2, 3]) {
    const path = await mkdtemp(join(tmpdir(), 'mochi-publish-'));
    try {
      const fs = new NodeFileSystem(),
        s = Session.create(),
        assets = new MemoryAssetStore();
      await saveProject(fs, path, s.doc, assets);
      const before = canonicalText(s.doc);
      s.run('part.create', { exportId: 'PartA' });
      const after = canonicalText(s.doc);
      fail.seen = 0;
      fail.at = at;
      let answer = 'done';
      try {
        await saveProject(fs, path, s.doc, assets);
      } catch (e) {
        answer = (e as NodeJS.ErrnoException).code ?? 'failed';
      }
      fail.at = 0;
      let state = 'unreadable';
      try {
        const reopened = canonicalText((await loadProject(fs, path)).doc);
        state = reopened === before ? 'old' : reopened === after ? 'new' : 'mixed';
      } catch {}
      evidence.push({
        at,
        answer,
        state,
        left: (await readdir(path)).filter((n) => n.startsWith('.mochi-')).length,
      });
    } finally {
      fail.at = 0;
      await rm(path, { recursive: true, force: true });
    }
  }
  expect(evidence).toEqual([
    { at: 1, answer: 'EIO', state: 'old', left: 0 },
    { at: 2, answer: 'EIO', state: 'old', left: 0 },
    { at: 3, answer: 'done', state: 'new', left: 0 },
  ]);
});

it('reports a project member changed during the read instead of returning a stale document', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mochi-read-'));
  try {
    const fs = new NodeFileSystem();
    await saveProject(fs, dir, Session.create().doc, new MemoryAssetStore());
    const path = join(dir, 'parts.json');
    fail.change = path;
    await expect(loadProject(fs, dir)).rejects.toMatchObject({ code: 'E_REVISION_MISMATCH', path });
    expect((await readFile(path)).at(-1)).toBe(32);
    expect((await loadProject(fs, dir)).doc.seq).toBe(1);
  } finally {
    fail.change = '';
    await rm(dir, { recursive: true, force: true });
  }
});
