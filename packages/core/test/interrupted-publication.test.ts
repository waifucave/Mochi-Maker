import { expect, it, vi } from 'vitest';
import { mkdtemp, rm, cp, readFile, symlink, lstat, rename, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { NodeFileSystem, setAsideJournal, offerLastSaved } from '@mochi-maker/core/node';
import {
  LIMITS,
  Session,
  MemoryAssetStore,
  saveProject,
  loadProject,
  canonicalText,
} from '@mochi-maker/core';

const fail = vi.hoisted(() => ({
  at: 0,
  seen: 0,
  change: '',
  touch: '',
  removal: '',
  noLinks: false,
  takeover: '',
  flushes: [] as string[],
  cut: undefined as ((op: string) => Promise<void>) | undefined,
}));
vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...original,
    open: async (path: string, flags: string, mode?: number) => {
      const handle = await original.open(path, flags, mode);
      const sync = handle.sync.bind(handle);
      handle.sync = async () => {
        await sync();
        fail.flushes.push('flush ' + basename(path));
      };
      return handle;
    },
    link: async (from: string, to: string) => {
      if (fail.noLinks)
        throw Object.assign(new Error('hard links unsupported'), { code: 'ENOTSUP' });
      return original.link(from, to);
    },
    readFile: async (path: string, ...rest: []) => {
      const bytes = await original.readFile(path, ...rest);
      if (path === fail.touch) {
        fail.touch = '';
        await original.utimes(path, new Date(1000), new Date(1000));
      }
      if (path === fail.change) {
        fail.change = '';
        await original.writeFile(path, Buffer.concat([bytes, Buffer.from(' ')]));
      }
      return bytes;
    },
    rename: async (from: string, to: string) => {
      if (fail.at && ++fail.seen === fail.at)
        throw Object.assign(new Error('interrupted'), { code: 'EIO' });
      if (fail.takeover && from.endsWith('.mochi-save.lock')) {
        await original.rename(from, from + '.old');
        await original.writeFile(from, fail.takeover);
      }
      await original.rename(from, to);
      fail.flushes.push('rename ' + basename(to));
      await fail.cut?.('rename ' + basename(to));
    },
    rm: async (path: string, options?: import('node:fs').RmOptions) => {
      if (fail.removal && basename(path) === fail.removal) throw new Error('removal failed');
      await original.rm(path, options);
      fail.flushes.push('remove ' + basename(path));
      if (path.endsWith('.json')) await fail.cut?.('remove ' + basename(path));
    },
  };
});
it('opens one whole revision after every real rename and removal, then finishes on save', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mochi-interrupt-'));
  const dir = join(root, 'live');
  const fs = new NodeFileSystem(),
    assets = new MemoryAssetStore(),
    s = Session.create();
  try {
    s.run('motion.create', { name: 'old', duration: 1, fps: 30 });
    s.run('motion.create', { name: 'older', duration: 1, fps: 30 });
    await saveProject(fs, dir, s.doc, assets);
    const before = canonicalText(s.doc);
    s.run('motion.delete', { target: '@motion~old' });
    s.run('motion.delete', { target: '@motion~older' });
    s.run('motion.create', { name: 'new', duration: 2, fps: 30 });
    const art = await assets.put(new Uint8Array([1, 2, 3]));
    const sound = await assets.put(new Uint8Array([4, 5, 6]));
    s.run('layer.create', { name: '春', asset: art, x: 0, y: 0, width: 4, height: 4 });
    s.run('sound.create', {
      name: 'rain',
      asset: sound,
      sampleRate: 16000,
      channels: 1,
      frames: 16000,
    });
    const after = canonicalText(s.doc);
    const cuts: { folder: string; op: string }[] = [];
    fail.cut = async (op) => {
      const folder = join(root, String(cuts.length));
      await cp(dir, folder, { recursive: true });
      cuts.push({ folder, op });
    };
    await saveProject(fs, dir, s.doc, assets);
    fail.cut = undefined;
    const commit = cuts.findIndex((c) => c.op === 'rename .mochi-save.json');
    expect(commit).toBe(2);
    expect(cuts.filter((c) => c.op.startsWith('remove motion_'))).toHaveLength(2);
    expect(cuts.at(-1)?.op).toBe('remove .mochi-save.json');
    for (const [i, { folder, op }] of cuts.entries()) {
      // Each copy contains the live test process's lock. First check that
      // it is respected, then model a later process reusing that same PID.
      const lock = join(folder, '.mochi-save.lock');
      const writer = JSON.parse(await fs.readText(lock));
      expect(writer.hostname).toBeTruthy();
      if (process.platform === 'linux') expect(writer.pidNamespace).toMatch(/^pid:/);
      await expect(setAsideJournal(folder)).rejects.toMatchObject({ code: 'E_BUSY' });
      const { writeFile } = await import('node:fs/promises');
      await writeFile(lock, JSON.stringify({ ...writer, started: writer.started - 60_000 }));
      if (i === commit)
        await expect(setAsideJournal(folder)).rejects.toMatchObject({ code: 'E_RANGE' });
      const reopened = await loadProject(fs, folder);
      expect(canonicalText(reopened.doc), op).toBe(i < commit ? before : after);
      if (i >= commit) {
        expect([...(await reopened.assets.get(art))]).toEqual([1, 2, 3]);
        expect([...(await reopened.assets.get(sound))]).toEqual([4, 5, 6]);
      }
      await saveProject(fs, folder, reopened.doc, reopened.assets);
      expect(await fs.exists(join(folder, '.mochi-save.json'))).toBe(false);
      expect(canonicalText((await loadProject(fs, folder)).doc), op).toBe(
        i < commit ? before : after,
      );
    }
  } finally {
    fail.cut = undefined;
    await rm(root, { recursive: true, force: true });
  }
});

it('leaves a later edit alone when an interrupted save no longer matches', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mochi-conflict-'));
  try {
    const fs = new NodeFileSystem(),
      assets = new MemoryAssetStore(),
      s = Session.create();
    await saveProject(fs, dir, s.doc, assets);
    const before = canonicalText(s.doc);
    s.run('part.create', { exportId: 'PartA' });
    fail.at = 2;
    fail.seen = 0;
    await expect(saveProject(fs, dir, s.doc, assets)).rejects.toThrow();
    fail.at = 0;
    const path = join(dir, 'parts.json');
    const later = (await fs.readText(path)) + ' ';
    await fs.writeText(path, later);
    const warnings: string[] = [];
    const result = await loadProject(fs, dir, { onWarning: (message) => warnings.push(message) });
    expect(warnings.join(' ')).toContain('parts.json');
    expect(warnings.join(' ')).toContain('.mochi-save.json');
    expect(canonicalText(result.doc)).toBe(before);
    await expect(saveProject(fs, dir, s.doc, assets)).rejects.toMatchObject({
      code: 'E_REVISION_MISMATCH',
    });
    expect(await fs.readText(path)).toBe(later);
  } finally {
    fail.at = 0;
    await rm(dir, { recursive: true, force: true });
  }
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

it('keeps a failed removal in the journal until another save finishes it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mochi-remove-'));
  const fs = new NodeFileSystem(),
    assets = new MemoryAssetStore(),
    s = Session.create();
  try {
    s.run('motion.create', { name: 'old', duration: 1, fps: 30 });
    await saveProject(fs, dir, s.doc, assets);
    s.run('motion.delete', { target: '@motion~old' });
    fail.removal = (await fs.list(join(dir, 'motions')))[0]!;
    await expect(saveProject(fs, dir, s.doc, assets)).rejects.toThrow(/Saved in .*mochi-save.json/);
    expect(await fs.list(join(dir, 'motions'))).toEqual([fail.removal]);
    const opened = await loadProject(fs, dir);
    expect(canonicalText(opened.doc)).toEqual(canonicalText(s.doc));
    fail.removal = '';
    await saveProject(fs, dir, opened.doc, opened.assets);
    expect(await fs.list(join(dir, 'motions'))).toEqual([]);
    expect(await fs.exists(join(dir, '.mochi-save.json'))).toBe(false);
  } finally {
    fail.removal = '';
    await rm(dir, { recursive: true, force: true });
  }
});

it('stays on the old revision when the journal cannot be published', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mochi-uncommitted-'));
  const fs = new NodeFileSystem(),
    assets = new MemoryAssetStore(),
    s = Session.create();
  try {
    const before = canonicalText(s.doc);
    await saveProject(fs, dir, s.doc, assets);
    s.run('part.create', { exportId: 'PartNew' });
    fail.at = 1;
    fail.seen = 0;
    await expect(saveProject(fs, dir, s.doc, assets)).rejects.toMatchObject({ code: 'EIO' });
    expect(canonicalText((await loadProject(fs, dir)).doc)).toBe(before);
    expect((await fs.list(dir)).filter((n) => n.startsWith('.mochi-'))).toEqual([]);
  } finally {
    fail.at = 0;
    await rm(dir, { recursive: true, force: true });
  }
});

it('saves on volumes without hard links and refuses an overlapping save', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mochi-no-links-'));
  const fs = new NodeFileSystem(),
    assets = new MemoryAssetStore(),
    s = Session.create();
  try {
    fail.noLinks = true;
    await saveProject(fs, dir, s.doc, assets);
    s.run('part.create', { exportId: 'PartAgain' });
    let overlap = false;
    fail.cut = async (op) => {
      if (op !== 'rename .mochi-save.json') return;
      await expect(
        saveProject(new NodeFileSystem(), dir, Session.create().doc, assets),
      ).rejects.toMatchObject({ code: 'E_BUSY' });
      overlap = true;
    };
    await saveProject(fs, dir, s.doc, assets);
    expect(overlap).toBe(true);
    expect(canonicalText((await loadProject(fs, dir)).doc)).toBe(canonicalText(s.doc));
    expect((await fs.list(dir)).filter((n) => n.startsWith('.mochi-'))).toEqual([]);
  } finally {
    fail.noLinks = false;
    fail.cut = undefined;
    await rm(dir, { recursive: true, force: true });
  }
});

it('replays a committed save through a linked file without removing its link', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mochi-linked-'));
  try {
    const dir = join(root, 'art.mochi'),
      fs = new NodeFileSystem(),
      assets = new MemoryAssetStore(),
      s = Session.create();
    await saveProject(fs, dir, s.doc, assets);
    const part = join(dir, 'parts.json'),
      target = join(root, 'parts-link.json');
    await rename(part, target);
    await symlink(target, part, 'file');
    s.run('part.create', { exportId: 'PartLink' });
    fail.at = 2;
    fail.seen = 0;
    await expect(saveProject(fs, dir, s.doc, assets)).rejects.toThrow(/mochi-save.json/);
    fail.at = 0;
    const loaded = await loadProject(fs, dir);
    expect(canonicalText(loaded.doc)).toEqual(canonicalText(s.doc));
    await saveProject(fs, dir, loaded.doc, loaded.assets);
    expect((await lstat(part)).isSymbolicLink()).toBe(true);
    expect(await fs.readText(target)).toContain('PartLink');
  } finally {
    fail.at = 0;
    await rm(root, { recursive: true, force: true });
  }
});

it('names and keeps a hand edit outside the set of replaced files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mochi-other-'));
  try {
    const fs = new NodeFileSystem(),
      assets = new MemoryAssetStore(),
      s = Session.create();
    s.run('part.create', { exportId: 'PartFirst' });
    await saveProject(fs, dir, s.doc, assets);
    s.run('motion.create', { name: 'committed', duration: 1, fps: 30 });
    fail.at = 2;
    fail.seen = 0;
    await expect(saveProject(fs, dir, s.doc, assets)).rejects.toThrow(/mochi-save.json/);
    fail.at = 0;
    const path = join(dir, 'parts.json');
    await fs.writeText(path, (await fs.readText(path)).replaceAll('PartFirst', 'PartManual'));
    const warnings: string[] = [];
    const loaded = await loadProject(fs, dir, { onWarning: (m) => warnings.push(m) });
    expect(warnings.join(' ')).toContain('parts.json');
    expect(warnings.join(' ')).toContain('.mochi-save.json');
    await saveProject(fs, dir, loaded.doc, loaded.assets);
    const text = canonicalText((await loadProject(fs, dir)).doc);
    expect(text).toContain('PartManual');
    expect(text).toContain('committed');
  } finally {
    fail.at = 0;
    await rm(dir, { recursive: true, force: true });
  }
});

it('commits and reopens a journal larger than one archive entry without enlarging the entry cap', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mochi-big-'));
  const cap = LIMITS.projectArchive.maxEntryBytes;
  try {
    LIMITS.projectArchive.maxEntryBytes = 1024;
    const disk = new NodeFileSystem(),
      assets = new MemoryAssetStore(),
      s = Session.create();
    for (let i = 0; i < 8; i++)
      s.run('motion.create', { name: 'motion' + i, duration: 1, fps: 30 });
    fail.at = 2;
    fail.seen = 0;
    await expect(saveProject(disk, dir, s.doc, assets)).rejects.toThrow(
      /Saved in .*mochi-save.json/,
    );
    fail.at = 0;
    expect(await disk.size(join(dir, '.mochi-save.json'))).toBeGreaterThan(1024);
    const opened = await loadProject(disk, dir);
    expect(canonicalText(opened.doc)).toBe(canonicalText(s.doc));
    await saveProject(disk, dir, opened.doc, opened.assets);
    expect(await disk.exists(join(dir, '.mochi-save.json'))).toBe(false);
  } finally {
    LIMITS.projectArchive.maxEntryBytes = cap;
    fail.at = 0;
    await rm(dir, { recursive: true, force: true });
  }
});

it('does not set aside a valid journal when a file is touched during verification', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'mochi-touch-'));
  try {
    const dir = await realpath(folder),
      fs = new NodeFileSystem(),
      assets = new MemoryAssetStore(),
      s = Session.create();
    await saveProject(fs, dir, s.doc, assets);
    s.run('part.create', { exportId: 'PartKeep' });
    fail.seen = 0;
    fail.at = 2;
    await expect(saveProject(fs, dir, s.doc, assets)).rejects.toThrow(/Saved in .*mochi-save.json/);
    fail.at = 0;
    const marker = join(dir, '.mochi-save.json'),
      original = await fs.readText(marker);
    fail.touch = join(dir, 'parts.json');
    await expect(setAsideJournal(dir)).rejects.toMatchObject({
      code: 'E_REVISION_MISMATCH',
      path: fail.touch,
    });
    expect(await fs.readText(marker)).toBe(original);
    const opened = await loadProject(fs, dir);
    expect(canonicalText(opened.doc)).toBe(canonicalText(s.doc));
    await saveProject(fs, dir, opened.doc, opened.assets);
    expect(await fs.exists(marker)).toBe(false);
  } finally {
    fail.at = 0;
    fail.touch = '';
    await rm(folder, { recursive: true, force: true });
  }
});

it('reads the new revision from the start when a complete save lands between members', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mochi-overlap-'));
  const disk = new NodeFileSystem(),
    assets = new MemoryAssetStore(),
    s = Session.create();
  try {
    await saveProject(disk, dir, s.doc, assets);
    s.run('part.create', { exportId: 'PartAdded' });
    const reader = new NodeFileSystem(),
      read = reader.readBytes.bind(reader);
    let count = 0;
    reader.readBytes = async (path) => {
      const bytes = await read(path);
      if (path.endsWith('mochi-project.json') && ++count === 1)
        await saveProject(disk, dir, s.doc, assets);
      return bytes;
    };
    const reopened = await loadProject(reader, dir);
    expect(canonicalText(reopened.doc)).toBe(canonicalText(s.doc));
    expect(count).toBe(2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('restores a live lock that arrived during reclamation', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'mochi-reclaim-')),
    path = join(folder, '.mochi-save.lock');
  const disk = new NodeFileSystem();
  try {
    const { writeFile, utimes } = await import('node:fs/promises');
    await writeFile(path, 'torn');
    await utimes(path, new Date(1000), new Date(1000));
    fail.takeover = 'replacement';
    await expect(
      disk.commitProject(folder, [['mochi-project.json', new Uint8Array()]]),
    ).rejects.toMatchObject({ code: 'E_BUSY' });
    expect(await disk.readText(path)).toBe('replacement');
  } finally {
    fail.takeover = '';
    await rm(folder, { recursive: true, force: true });
  }
});

it('flushes published names in order and identifies a missing journal asset', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mochi-flush-')),
    fs = new NodeFileSystem();
  const member = 'sha256-' + 'a'.repeat(64) + '.png';
  const enc = (s: string) => new TextEncoder().encode(s);
  try {
    fail.flushes.length = 0;
    const files: [string, Uint8Array][] = [
      ['assets/' + member, enc('image')],
      ['mochi-project.json', enc('{}')],
    ];
    await fs.commitProject(dir, files);
    const events = fail.flushes;
    const published = [
      'rename ' + member,
      'rename .mochi-save.json',
      'rename mochi-project.json',
      'remove .mochi-save.json',
    ];
    let index = -1;
    for (const op of published) {
      const next = events.indexOf(op);
      expect(next).toBeGreaterThan(index);
      if (index >= 0)
        expect(events.slice(index + 1, next).some((e) => e.startsWith('flush '))).toBe(true);
      index = next;
    }
    expect(events[index + 1]).toBe(
      'flush ' + (process.platform === 'win32' ? '.mochi-save.lock' : basename(dir)),
    );
    const { writeFile } = await import('node:fs/promises');
    await rm(join(dir, 'assets', member));
    await writeFile(
      join(dir, '.mochi-save.json'),
      JSON.stringify({
        version: 1,
        files: [],
        unchanged: { ['assets/' + member]: 'a'.repeat(64) },
      }),
    );
    await expect(fs.projectOverlay(dir, () => {})).rejects.toThrow(member);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
it('refuses another edit after the folder snapshot and before staging', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mochi-stage-')),
    fs = new NodeFileSystem(),
    file = join(dir, 'mochi-project.json');
  try {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(file, 'old');
    const { createHash } = await import('node:crypto');
    async function* changes(): AsyncGenerator<[string, Uint8Array]> {
      await writeFile(file, 'someone else');
      yield ['mochi-project.json', new TextEncoder().encode('mine')];
    }
    await expect(
      fs.commitProject(
        dir,
        changes(),
        true,
        async () =>
          new Map([['mochi-project.json', createHash('sha256').update('old').digest('hex')]]),
      ),
    ).rejects.toMatchObject({ code: 'E_REVISION_MISMATCH' });
    expect(await fs.readText(file)).toBe('someone else');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('keeps the unfinished journal beside an intact previous project only on request', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'mochi-last-'));
  const disk = new NodeFileSystem(),
    s = Session.create(),
    assets = new MemoryAssetStore();
  try {
    await saveProject(disk, folder, s.doc, assets);
    const earlier = canonicalText(s.doc);
    const art = await assets.put(new Uint8Array([9, 8, 7]));
    s.run('layer.create', { name: 'new', asset: art, x: 0, y: 0, width: 1, height: 1 });
    fail.at = 3;
    fail.seen = 0;
    await expect(saveProject(disk, folder, s.doc, assets)).rejects.toThrow();
    fail.at = 0;
    const path = join(folder, '.mochi-save.json'),
      original = await readFile(path);
    const picture = 'assets/sha256-' + art + '.png';
    await rm(join(folder, picture));
    expect(
      await offerLastSaved(folder, async (name, ok) => {
        expect(name).toBe(picture);
        expect(ok).toBe(true);
        return false;
      }),
    ).toBe(false);
    expect(await readFile(path)).toEqual(original);
    const change = JSON.parse(original.toString()).files.find(
      (c: { oldHash: string | null; text: string | null }) => c.oldHash && c.text,
    );
    const dest = join(folder, change.path),
      oldBytes = await readFile(dest);
    const { writeFile, readdir } = await import('node:fs/promises');
    await writeFile(dest, change.text);
    expect(
      await offerLastSaved(folder, async (_name, ok) => {
        expect(ok).toBe(false);
        return true;
      }),
    ).toBe(false);
    await writeFile(dest, oldBytes);
    expect(await offerLastSaved(folder, async () => true)).toBe(true);
    const backup = (await readdir(folder)).find((p) => p.endsWith('.ignored'))!;
    expect(await readFile(join(folder, backup))).toEqual(original);
    expect(canonicalText((await loadProject(disk, folder)).doc)).toBe(earlier);
  } finally {
    fail.at = 0;
    await rm(folder, { recursive: true, force: true });
  }
});
