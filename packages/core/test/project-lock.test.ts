import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir, uptime } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { MemoryAssetStore, Session, saveProject } from '@mochi-maker/core';
import { NodeFileSystem } from '@mochi-maker/core/node';

it('reclaims lifeless save locks but names a fresh lock and leaves it intact', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mochi-lock-'));
  const path = join(dir, '.mochi-save.lock');
  const fs = new NodeFileSystem();
  const save = () => saveProject(fs, dir, Session.create().doc, new MemoryAssetStore());
  try {
    for (const text of [
      '',
      'torn',
      String(process.ppid),
      JSON.stringify({ pid: process.ppid, boot: 1, started: 1 }),
    ]) {
      await writeFile(path, text);
      await utimes(path, new Date(1000), new Date(1000));
      await save();
      expect(await fs.exists(path)).toBe(false);
    }
    // A live process can reuse a PID on the same boot. Here its actual
    // creation is later than the previous owner's recorded start.
    const boot = Date.now() - uptime() * 1000;
    await writeFile(path, JSON.stringify({ pid: process.ppid, boot, started: boot - 10_000 }));
    await save();
    expect(await fs.exists(path)).toBe(false);
    for (const text of [
      '',
      'torn',
      String(process.ppid),
      JSON.stringify({
        pid: process.ppid,
        boot: Date.now() - uptime() * 1000,
        started: Date.now() - 1000,
      }),
    ]) {
      await writeFile(path, text);
      await expect(save()).rejects.toMatchObject({
        code: 'E_BUSY',
        message: expect.stringContaining('.mochi-save.lock'),
      });
      expect(await readFile(path, 'utf8')).toBe(text);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
