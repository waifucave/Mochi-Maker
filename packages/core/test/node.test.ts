import { chmod, mkdtemp, open, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { NodeFileSystem, writeBatch } from '@mochi-maker/core/node';

it('lets an open reader finish the previous file while saving a replacement', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mochi-save-'));
  const path = join(dir, '絵🌸.json');
  const fs = new NodeFileSystem();
  await writeFile(path, 'before');
  const reader = await open(path, 'r');
  try {
    await fs.writeText(path, 'after');
    expect(await reader.readFile('utf8')).toBe('before');
    expect(await readFile(path, 'utf8')).toBe('after');
    await expect(fs.writeText(dir, 'cannot replace a folder')).rejects.toThrow();
    expect(await readdir(dir)).toEqual(['絵🌸.json']);
  } finally {
    await reader.close();
    await rm(dir, { recursive: true, force: true });
  }
});

it('publishes a whole concurrent write and leaves a read-only file alone', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mochi-writes-'));
  const fs = new NodeFileSystem();
  const path = join(dir, 'new', 'model.zip');
  try {
    const versions = ['a'.repeat(80000), 'b'.repeat(40000)];
    await Promise.all(versions.map((v) => fs.writeText(path, v)));
    const saved = await fs.readText(path);
    expect(versions).toContain(saved);
    expect(await readdir(join(dir, 'new'))).toEqual(['model.zip']);
    await chmod(path, 0o444);
    await expect(fs.writeText(path, 'change')).rejects.toThrow();
    expect(await fs.readText(path)).toBe(saved);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('keeps an existing file group-writable when the creation mask excludes group writes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mochi-mode-'));
  const path = join(dir, 'shared.json');
  try {
    await writeFile(path, 'before');
    await chmod(path, 0o664);
    const before = (await stat(path)).mode & 0o777;
    await new NodeFileSystem().writeText(path, 'after');
    expect((await stat(path)).mode & 0o777).toBe(before);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('names the destination when the folder cannot accept an atomic replacement', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mochi-folder-'));
  const path = join(dir, 'shared.json');
  try {
    await writeFile(path, 'before');
    await chmod(dir, 0o555);
    await expect(new NodeFileSystem().writeText(path, 'after')).rejects.toMatchObject({
      code: 'E_FORBIDDEN',
      path,
      message: expect.stringContaining(path),
    });
    expect(await readFile(path, 'utf8')).toBe('before');
    expect(await readdir(dir)).toEqual(['shared.json']);
  } finally {
    await chmod(dir, 0o755);
    await rm(dir, { recursive: true, force: true });
  }
});

it('leaves a concurrent edit intact when another project member is still being prepared', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mochi-concurrent-'));
  const path = join(dir, 'parts.json');
  try {
    await writeFile(path, 'before');
    async function* changes(): AsyncGenerator<[string, Uint8Array]> {
      yield [path, new TextEncoder().encode('stale')];
      await writeFile(path, 'newer change');
      yield [join(dir, 'layers.json'), new Uint8Array([5])];
    }
    await expect(writeBatch(changes())).rejects.toMatchObject({
      code: 'E_REVISION_MISMATCH',
      path,
    });
    expect(await readFile(path, 'utf8')).toBe('newer change');
    expect(await readdir(dir)).toEqual(['parts.json']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('reads non-regular inputs without treating them as stored project files', async () => {
  const fs = new NodeFileSystem();
  expect(await fs.readText(devNull)).toBe('');
});
