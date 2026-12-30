import { mkdtemp, readFile, rm, writeFile, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { expect, it, vi } from 'vitest';
import { NodeFileSystem } from '@mochi-maker/core/node';

const lag = 60 * 60 * 1000;
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...real,
    open: async (path: string, flags: string, mode?: number) => {
      const file = await real.open(path, flags, mode);
      if (flags === 'wx') {
        const diskTime = new Date(Date.now() - lag);
        await file.utimes(diskTime, diskTime);
      }
      return file;
    },
  };
});

it('records the process start on the host clock even when storage is an hour behind', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mochi-skew-'));
  const lock = join(dir, '.mochi-save.lock');
  const disk = new NodeFileSystem();
  try {
    let record: Record<string, unknown> = {};
    async function* members(): AsyncGenerator<[string, Uint8Array]> {
      record = JSON.parse(await readFile(lock, 'utf8'));
      yield ['mochi-project.json', new TextEncoder().encode('{}')];
    }
    await disk.commitProject(dir, members());
    expect(record.started).toBe(performance.timeOrigin);
    const other = { ...record, pid: process.ppid, startTicks: undefined };
    await writeFile(lock, JSON.stringify(other));
    const diskTime = new Date(Date.now() - lag);
    await utimes(lock, diskTime, diskTime);
    await expect(disk.commitProject(dir, members())).rejects.toMatchObject({ code: 'E_BUSY' });
    expect(JSON.parse(await readFile(lock, 'utf8'))).toEqual(other);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
