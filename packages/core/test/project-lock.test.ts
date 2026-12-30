import { mkdtemp, readFile, readlink, rm, utimes, writeFile } from 'node:fs/promises';
import { hostname, tmpdir, uptime } from 'node:os';
import { performance } from 'node:perf_hooks';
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
      String(0x7ffffffe),
      JSON.stringify({ pid: 0x7ffffffe, boot: 1, started: 1 }),
    ]) {
      await writeFile(path, text);
      await utimes(path, new Date(1000), new Date(1000));
      await save();
      expect(await fs.exists(path)).toBe(false);
    }
    // A legacy writer supplies no reliable identity beyond its live PID.
    await writeFile(path, String(process.ppid));
    await utimes(path, new Date(1000), new Date(1000));
    await expect(save()).rejects.toMatchObject({ code: 'E_BUSY' });
    if (process.platform === 'linux') {
      await writeFile(
        path,
        JSON.stringify({ pid: process.ppid, boot: 1, started: 1, startTicks: '0' }),
      );
      await save();
    }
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

it('does not steal a lock from another host or PID namespace, or a live writer with our PID', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mochi-host-'));
  const lock = join(dir, '.mochi-save.lock');
  const disk = new NodeFileSystem();
  const save = () => saveProject(disk, dir, Session.create().doc, new MemoryAssetStore());
  try {
    const local = {
      hostname: hostname(),
      pidNamespace: process.platform === 'linux' ? await readlink('/proc/self/ns/pid') : undefined,
      pid: process.pid,
      boot: Date.now() - uptime() * 1000,
      started: performance.timeOrigin,
    };
    for (const entry of [
      { ...local, hostname: 'different-' + local.hostname },
      { ...local, hostname: 'different-' + local.hostname, pid: 0x7ffffffe, boot: 1, started: 1 },
      { ...local, pidNamespace: 'pid:[foreign]', pid: 0x7ffffffe },
      local,
      {
        ...local,
        boot: 1,
        pid: process.ppid,
        started: process.platform === 'win32' ? local.started : 2,
      },
    ]) {
      const text = JSON.stringify(entry);
      await writeFile(lock, text);
      await expect(save()).rejects.toMatchObject({
        code: 'E_BUSY',
        path: lock,
        message: expect.stringContaining(
          `${lock}. If no Mochi Maker is open on any computer using this folder, delete this file.`,
        ),
      });
      expect(await readFile(lock, 'utf8')).toBe(text);
    }
    await writeFile(
      lock,
      JSON.stringify({
        ...local,
        pid: process.ppid,
        bootId: '00000000-0000-0000-0000-000000000001',
        boot: local.boot - 120000,
        started: local.boot - 60000,
      }),
    );
    await save();
    expect(await disk.exists(lock)).toBe(false);
    await writeFile(lock, JSON.stringify({ ...local, started: local.started - 60_000 }));
    await save();
    expect(await disk.exists(lock)).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
