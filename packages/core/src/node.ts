/** Node.js implementations of the core's I/O interfaces. Only this module imports Node APIs. */
import { createReadStream } from 'node:fs';
import { execFile } from 'node:child_process';
import { hostname, uptime } from 'node:os';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import { randomUUID, createHash } from 'node:crypto';
import {
  access,
  constants,
  copyFile,
  link,
  lstat,
  mkdir,
  open,
  readFile,
  readlink,
  readdir,
  realpath,
  rename,
  rm,
  stat,
} from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { loadProject } from './project.js';
import { MochiError } from './errors.js';
import { sha256Hex, type FileSystem } from './fs.js';
import { LIMITS, tooLarge } from './limits.js';
import {
  JOURNAL,
  IgnoredJournal,
  encodeJournal,
  recoveryOverlay,
  readJournal,
  conflict,
  currentHash,
  type Journal,
} from './journal.js';
import { isProjectFile, OBJECT_DIRS, MANIFEST } from './project-layout.js';

// Flush the directory entry after the file data. On Windows a directory
// handle cannot be flushed: flush the published file, or the remaining
// transaction file after an unlink, using a writable handle.
// NTFS logs renames in order. Flush each published file before the next step.
async function flushName(path: string, remaining?: string) {
  const windows = process.platform === 'win32';
  const file = await open(windows ? (remaining ?? path) : dirname(path), windows ? 'r+' : 'r');
  try {
    await file.sync();
  } catch (e) {
    if (
      windows ||
      !['EINVAL', 'ENOTSUP', 'EOPNOTSUPP'].includes((e as NodeJS.ErrnoException).code ?? '')
    )
      throw e;
  } finally {
    await file.close();
  }
}

async function flushMember(root: string, path: string, remaining?: string) {
  await flushName(path, remaining);
  if (process.platform !== 'win32') {
    for (let dir = dirname(path); dir !== root && dir.startsWith(root + sep); dir = dirname(dir))
      await flushName(dir);
  }
}

async function diskHash(path: string) {
  const before = await stamp(path);
  if (!before) return null;
  const h = createHash('sha256');
  for await (const bytes of createReadStream(path)) h.update(bytes);
  if ((await stamp(path))?.id !== before.id) throw conflict(path);
  return h.digest('hex');
}
/**
 * Publish one complete file at a time. Each writer owns a separate sibling, even if
 * two saves in one process overlap. Respect the existing file's write access and mode.
 */
export async function writeAtomic(
  path: string,
  bytes: Uint8Array | AsyncIterable<Uint8Array>,
  flush = false,
  expected?: string | null,
  root?: string,
): Promise<void> {
  const staged = await stageFile(path, bytes, flush);
  try {
    if (
      expected !== undefined &&
      ((await diskHash(staged.path)) !== expected ||
        (await stamp(staged.path))?.id !== staged.before)
    )
      throw conflict(staged.path);
    await rename(staged.tmp, staged.path);
    if (flush) await flushMember(root ?? dirname(staged.path), staged.path);
  } catch (e) {
    await rm(staged.tmp, { force: true });
    throw writeError(path, e);
  }
}

function writeError(path: string, e: unknown) {
  const code = (e as NodeJS.ErrnoException).code;
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS')
    return new MochiError(
      'E_FORBIDDEN',
      `Cannot save ${path}. Replacing a file needs write access to the file and its folder. Choose a writable folder.`,
      { path },
    );
  if (code === 'ENOSPC' || code === 'EDQUOT')
    return new MochiError('E_RANGE', `Cannot save ${path}. There is not enough space.`, {
      path,
      details: { code },
    });
  return e;
}

function changedDuringRead(path: string) {
  return new MochiError('E_REVISION_MISMATCH', `${path} changed while being read. Open it again.`, {
    path,
  });
}

async function stamp(path: string, reading = false) {
  try {
    const s = await stat(path, { bigint: true });
    if (reading && !s.isFile()) return undefined;
    if (!s.isFile()) throw new MochiError('E_PROJECT_FORMAT', `${path} is not a file.`, { path });
    return { id: [s.dev, s.ino, s.mtimeNs, s.size].join('/'), mode: Number(s.mode & 0o777n) };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}

async function stageFile(
  path: string,
  bytes: Uint8Array | AsyncIterable<Uint8Array>,
  flush = false,
) {
  try {
    return await prepareFile(path, bytes, flush);
  } catch (e) {
    throw writeError(path, e);
  }
}

async function prepareFile(
  path: string,
  bytes: Uint8Array | AsyncIterable<Uint8Array>,
  flush: boolean,
) {
  await mkdir(dirname(path), { recursive: true });
  const before = await stamp(path);
  const mode = before?.mode;
  if (before) {
    path = await realpath(path);
    await access(path, constants.W_OK);
  }
  const tmp = join(dirname(path), '.mochi-' + randomUUID() + '.tmp');
  const file = await open(tmp, 'wx', mode);
  try {
    try {
      await file.writeFile(bytes);
      if (flush) await file.sync();
      // open() applies the process mask, even when replacing a shared file.
      if (mode !== undefined && process.platform !== 'win32') await file.chmod(mode);
    } finally {
      await file.close();
    }
    return { tmp, path, before: before?.id };
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

// Removable volumes may support atomic renames but not hard links. In both
// cases a pre-existing destination belongs to someone else and must stay there.
async function linkOrCopyExclusive(from: string, to: string) {
  try {
    await link(from, to);
  } catch (e) {
    if (
      !['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'EMLINK', 'ENOSYS'].includes(
        (e as NodeJS.ErrnoException).code ?? '',
      )
    )
      throw e;
    await copyFile(from, to, constants.COPYFILE_EXCL);
  }
}

/**
 * Keep every old member in place until the last input, write and close succeeds.
 * Each sibling is private to this call. A changed destination invalidates the batch.
 */
export async function writeBatch(
  files: AsyncIterable<[string, Uint8Array]> | Iterable<[string, Uint8Array]>,
): Promise<void> {
  type Member = Awaited<ReturnType<typeof stageFile>> & { backup?: string; installed?: string };
  const staged: Member[] = [];
  const unchanged = async ({ path, before }: Member) => {
    if ((await stamp(path))?.id !== before)
      throw new MochiError(
        'E_REVISION_MISMATCH',
        `${path} changed while saving. Reopen it before saving again.`,
        { path },
      );
  };
  try {
    for await (const [path, bytes] of files) staged.push(await stageFile(path, bytes));
    // Keep an independent name for each old file until the whole batch has landed.
    for (const member of staged) {
      await unchanged(member);
      if (member.before && staged.length > 1) {
        const backup = member.tmp + '.previous';
        await linkOrCopyExclusive(member.path, backup);
        member.backup = backup;
      }
    }
    for (const member of staged) {
      await unchanged(member);
      const installed = (await stamp(member.tmp))!.id;
      await rename(member.tmp, member.path).catch((e) => {
        throw writeError(member.path, e);
      });
      member.tmp = '';
      member.installed = installed;
    }
  } catch (failure) {
    const errors: unknown[] = [];
    for (const member of staged.reverse()) {
      if (!member.installed) continue;
      try {
        if ((await stamp(member.path))?.id !== member.installed) continue;
        if (member.backup) {
          await rename(member.backup, member.path);
          member.backup = undefined;
        } else await rm(member.path);
      } catch (e) {
        // Leave the previous file available when the folder itself is unavailable.
        member.backup = undefined;
        errors.push(e);
      }
    }
    if (errors.length)
      throw new AggregateError(
        [failure, ...errors],
        'Could not restore all files after a failed save.',
      );
    throw failure;
  } finally {
    for (const { tmp, backup } of staged) {
      if (tmp) await rm(tmp, { force: true });
      if (backup) await rm(backup, { force: true });
    }
  }
}

// A second writer must not replace a committed journal while its owner is installing it.
// Publish a complete lock record and reclaim it only when its local process has gone.
const saving = new Set<string>();

// The session identifier stays the same when the wall clock changes.
let sessionId: Promise<string | undefined> | undefined;
async function bootSession(): Promise<string | undefined> {
  try {
    let value: string;
    if (process.platform === 'linux')
      value = await readFile('/proc/sys/kernel/random/boot_id', 'utf8');
    else if (process.platform === 'darwin')
      value = (
        await promisify(execFile)('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], {
          timeout: 3000,
        })
      ).stdout;
    else return;
    return /^[a-f0-9-]{36}$/i.test(value.trim()) ? value.trim().toLowerCase() : undefined;
  } catch {
    return;
  }
}

// Field 22 counts ticks since boot. The command in parentheses can contain spaces.
async function startTicks(pid: number): Promise<string | undefined> {
  if (process.platform !== 'linux') return;
  try {
    const stat = await readFile('/proc/' + pid + '/stat', 'utf8');
    const ticks = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
    return ticks && /^\d+$/.test(ticks) ? ticks : undefined;
  } catch {
    return;
  }
}
async function writerIdentity(created: number) {
  const pidNamespace =
    process.platform === 'linux'
      ? await readlink('/proc/self/ns/pid').catch(() => undefined)
      : undefined;
  return {
    hostname: hostname(),
    bootId: await (sessionId ??= bootSession()),
    startTicks: await startTicks(process.pid),
    pidNamespace,
    pid: process.pid,
    boot: created - uptime() * 1000,
    // Compare with OS process creation times, never a remote volume's mtime.
    started: performance.timeOrigin,
  };
}
type WriterIdentity = Awaited<ReturnType<typeof writerIdentity>>;

// Only a contested lock needs an OS lookup. A live PID may have been reused
// after the previous writer exited. If the lookup is unavailable, err on the
// side of a live writer. A torn lock gets a short grace period for creation.
async function staleLock(
  lock: string,
  size: number,
  modified: number,
  created: number,
  local: WriterIdentity,
) {
  const damaged = () => created - modified > 30_000;
  if (size > 1024) return damaged();
  let owner;
  try {
    owner = JSON.parse(await readFile(lock, 'utf8'));
  } catch {
    return damaged();
  }
  // A local process lookup says nothing about a writer on another machine
  // or in another Linux PID namespace, even if its PID happens to match.
  if (owner?.hostname !== undefined && owner.hostname !== local.hostname) return false;
  if (owner?.pidNamespace !== undefined && owner.pidNamespace !== local.pidNamespace) return false;
  if (
    owner?.hostname !== undefined &&
    process.platform === 'linux' &&
    (!owner.pidNamespace || !local.pidNamespace)
  )
    return false;

  const legacy = typeof owner === 'number';
  const pid = legacy ? owner : owner?.pid;
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff) return damaged();
  if (!legacy && (!Number.isFinite(owner.started) || !Number.isFinite(owner.boot)))
    return damaged();
  try {
    process.kill(pid, 0);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
  if (legacy) return false;
  if (
    typeof owner.bootId === 'string' &&
    local.bootId &&
    /^[a-f0-9-]{36}$/i.test(owner.bootId) &&
    owner.bootId.toLowerCase() !== local.bootId
  )
    return true;
  if (owner.pid === local.pid) return owner.started !== local.started;
  if (process.platform === 'linux' && typeof owner.startTicks === 'string') {
    const current = await startTicks(owner.pid);
    return current !== undefined && owner.startTicks !== current;
  }
  if (process.platform !== 'win32') return false;
  try {
    const { stdout } = await promisify(execFile)(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        `-Command`,
        `[DateTimeOffset]::new((Get-Process -Id ${pid}).StartTime).ToUnixTimeMilliseconds()`,
      ],
      { timeout: 3000 },
    );
    const birth = Number(stdout.trim());
    return Number.isFinite(birth) && birth > owner.started + 2000;
  } catch {
    return false;
  }
}
async function claim(dir: string) {
  const lock = join(dir, '.mochi-save.lock');
  const busy = () =>
    new MochiError(
      'E_BUSY',
      `Another save is in progress. The lock is ${lock}. If no Mochi Maker is open on any computer using this folder, delete this file.`,
      { path: lock },
    );
  if (saving.has(dir)) throw busy();
  saving.add(dir);
  try {
    const owner = join(dir, '.mochi-' + randomUUID() + '.tmp');
    let claimed: string | undefined;
    const file = await open(owner, 'wx');
    try {
      // Compare both lock ages on this volume's timestamp scale. Only the disk
      // adapter needs process identity, and only while acquiring a project lock.
      let created: number, local: WriterIdentity;
      try {
        created = (await file.stat()).mtimeMs;
        local = await writerIdentity(created);
        await file.writeFile(JSON.stringify(local));
        await file.sync();
      } finally {
        await file.close();
      }
      try {
        await linkOrCopyExclusive(owner, lock);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        const s = await lstat(lock);
        if (!s.isFile() || !(await staleLock(lock, s.size, s.mtimeMs, created, local)))
          throw busy();
        const moved = join(dir, '.mochi-' + randomUUID() + '.tmp');
        await rename(lock, moved).catch((e: NodeJS.ErrnoException) => {
          if (e.code === 'ENOENT') throw busy();
          throw e;
        });
        const now = await lstat(moved);
        if (
          s.dev !== now.dev ||
          s.ino !== now.ino ||
          s.mtimeMs !== now.mtimeMs ||
          s.size !== now.size
        ) {
          // A different writer won. Restore its exact file without replacing a later lock.
          await linkOrCopyExclusive(moved, lock)
            .then(() => rm(moved))
            .catch(() => {});
          throw busy();
        }
        await rm(moved);
        try {
          await linkOrCopyExclusive(owner, lock);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw busy();
          throw e;
        }
      }
    } finally {
      await rm(owner, { force: true });
    }
    claimed = (await stamp(lock))?.id;
    const release = async () => {
      try {
        if (claimed && (await stamp(lock))?.id === claimed) {
          await rm(lock);
          if (process.platform !== 'win32') await flushName(lock);
        }
      } finally {
        saving.delete(dir);
      }
    };
    try {
      await flushName(lock);
    } catch (e) {
      await release();
      throw e;
    }
    return release;
  } catch (e) {
    saving.delete(dir);
    throw writeError(dir, e);
  }
}

// Use the original relative name in the journal. Atomic writes resolve the target,
// while removing a stale file unlinks just the project entry. The marker itself is private.
async function member(dir: string, rel: string) {
  if (!isProjectFile(rel) && rel !== JOURNAL)
    throw new MochiError('E_PROJECT_FORMAT', `${rel} is not a file of a Mochi Maker project.`);
  const path = join(dir, rel);
  const info = await lstat(path).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e;
  });
  if (
    info &&
    !info.isFile() &&
    !(rel !== JOURNAL && info.isSymbolicLink() && (await stat(path)).isFile())
  )
    throw new MochiError('E_PROJECT_FORMAT', `Cannot replace ${path} in the project.`, { path });
  return path;
}

async function install(fs: NodeFileSystem, dir: string, record: Journal) {
  const marker = join(dir, JOURNAL);
  const markerId = (await stamp(marker))?.id;
  await flushName(marker);
  for (const change of record.files) {
    const path = await member(dir, change.path);
    const actual = await currentHash(fs, dir, change.path);
    if (actual === change.newHash) {
      if (actual !== null) await flushMember(dir, path);
      else if (await fs.exists(dirname(path))) await flushMember(dir, path, marker);
      continue;
    }
    if (actual !== change.oldHash) throw conflict(path);
    if (change.text === null) {
      if ((await diskHash(path)) !== change.oldHash) throw conflict(path);
      await rm(path);
      await flushMember(dir, path, marker);
    } else
      await writeAtomic(path, new TextEncoder().encode(change.text), true, change.oldHash, dir);
  }
  if (!markerId || (await stamp(marker))?.id !== markerId) throw conflict(marker);
  await rm(marker);
  await flushName(marker, join(dir, '.mochi-save.lock'));
}

// Keep unrelated files as named. On case-insensitive volumes the project
// layout has one spelling even when the directory entry has a different one.
export async function projectSpelling(dir: string, rel: string) {
  const lower = rel.toLowerCase();
  if (process.platform === 'linux' || lower === rel || (!isProjectFile(lower) && lower !== JOURNAL))
    return rel;
  const actual = await stamp(join(dir, rel)),
    canonical = await stamp(join(dir, lower));
  return actual && actual.id === canonical?.id ? lower : rel;
}

async function publish(
  fs: NodeFileSystem,
  dir: string,
  files: AsyncIterable<[string, Uint8Array]> | Iterable<[string, Uint8Array]>,
  cleanAssets: boolean,
  baseline?: Map<string, string>,
) {
  const marker = await member(dir, JOURNAL);
  const pending = await readJournal(fs, dir);
  if (pending) {
    for (const entry of pending.files) await member(dir, entry.path);
    await install(fs, dir, pending);
    if (baseline)
      for (const c of pending.files) {
        if (c.newHash === null) baseline.delete(c.path);
        else baseline.set(c.path, c.newHash);
      }
  }
  const verify = (rel: string, actual: string | null) => {
    if (baseline && (baseline.get(rel) ?? null) !== actual) throw conflict(join(dir, rel));
  };
  const keep = new Set<string>();
  const unchanged: Record<string, string> = {};
  const record: Journal = { version: 1, files: [], unchanged };
  const written: string[] = [],
    removed: string[] = [];
  for await (const [rel, bytes] of files) {
    const path = await member(dir, rel);
    if (keep.has(rel)) throw new MochiError('E_PROJECT_FORMAT', `Duplicate project file: ${rel}`);
    keep.add(rel);
    const oldHash = await currentHash(fs, dir, rel),
      newHash = await sha256Hex(bytes);
    verify(rel, oldHash);
    if (oldHash === newHash) {
      unchanged[rel] = oldHash;
      continue;
    }
    if (rel.startsWith('assets/')) {
      if (oldHash !== null) throw conflict(path);
      await writeAtomic(path, bytes, true, null, dir);
      unchanged[rel] = newHash;
    } else {
      if (bytes.length > LIMITS.projectFileBytes)
        throw tooLarge(path, bytes.length, LIMITS.projectFileBytes);
      if (oldHash !== null)
        await access(path, constants.W_OK).catch((e) => {
          throw writeError(path, e);
        });
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      record.files.push({ path: rel, oldHash, newHash, text });
    }
    written.push(rel);
  }
  if (!keep.has(MANIFEST)) throw new MochiError('E_PROJECT_FORMAT', `Missing ${MANIFEST}.`);
  const folders = ['', ...Object.keys(OBJECT_DIRS)];
  if (cleanAssets) folders.push('assets');
  for (const folder of folders) {
    fs.checkPath?.(join(dir, folder));
    const entries = await readdir(join(dir, folder)).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return [];
      throw e;
    });
    for (const entry of entries.sort()) {
      const rel = await projectSpelling(dir, folder ? folder + '/' + entry : entry);
      if (keep.has(rel) || !isProjectFile(rel)) continue;
      await member(dir, rel);
      const oldHash = await currentHash(fs, dir, rel);
      verify(rel, oldHash);
      if (oldHash === null) continue;
      record.files.push({ path: rel, oldHash, newHash: null, text: null });
      removed.push(rel);
    }
  }
  if (record.files.length) {
    // Core retains unused content-addressed assets for undo. Capture their actual
    // hashes only when a journal will be published, without rewriting any of them.
    if (!cleanAssets)
      for (const entry of await fs.list(join(dir, 'assets'))) {
        const rel = await projectSpelling(dir, 'assets/' + entry);
        if (!isProjectFile(rel) || Object.hasOwn(unchanged, rel)) continue;
        const hash = await currentHash(fs, dir, rel);
        if (hash !== null) unchanged[rel] = hash;
      }
    for (const change of record.files)
      if ((await currentHash(fs, dir, change.path)) !== change.oldHash)
        throw conflict(join(dir, change.path));
    // The rename of the flushed record commits the revision. Never roll back past it.
    await writeAtomic(marker, encodeJournal(record), true, null, dir);
    try {
      await install(fs, dir, record);
    } catch (e) {
      if (e instanceof MochiError && e.code === 'E_REVISION_MISMATCH') throw e;
      throw new MochiError(
        'E_PROJECT_FORMAT',
        `Saved in ${marker}. Could not finish writing the folder. Reopen it and save again. ${(e as Error).message}`,
        { path: marker },
      );
    }
  }
  return { written, removed };
}

// A journal carries new JSON, never old JSON. Offer the previous project only
// when no change has landed and its own pictures and sounds are still intact.
async function previousState(root: string, disk: NodeFileSystem) {
  let record: Journal | undefined;
  try {
    record = await readJournal(disk, root);
  } catch (e) {
    if (e instanceof IgnoredJournal) return;
    throw e;
  }
  if (!record?.unchanged) return;
  let missing: string | undefined,
    intact = true;
  for (const [member, hash] of Object.entries(record.unchanged)) {
    const actual = await currentHash(disk, root, member);
    if (actual === null && member.startsWith('assets/')) missing ??= member;
    else if (actual !== hash) intact = false;
  }
  if (!missing) return;
  for (const c of record.files)
    if ((await currentHash(disk, root, c.path)) !== c.oldHash) intact = false;
  const marker = join(root, JOURNAL);
  const markerId = (await stamp(marker))?.id;
  if (intact) {
    const old = new NodeFileSystem();
    // The caller already holds a stable read or the writer lock.
    old.stableProjectRead = (_dir, read) => read();
    old.exists = (path) => (resolve(path) === marker ? Promise.resolve(false) : disk.exists(path));
    try {
      const { doc } = await loadProject(old, root);
      for (const obj of Object.values(doc.objects)) {
        if (obj.kind !== 'layer' && obj.kind !== 'sound') continue;
        const rel = 'assets/sha256-' + obj.asset + (obj.kind === 'layer' ? '.png' : '.wav');
        if ((await currentHash(disk, root, rel)) !== obj.asset) intact = false;
      }
    } catch {
      intact = false;
    }
  }
  return { missing, intact, markerId };
}

export async function offerLastSaved(
  dir: string,
  choose: (missing: string, available: boolean) => Promise<boolean>,
): Promise<boolean> {
  const disk = new NodeFileSystem(),
    root = await realpath(dir),
    marker = join(root, JOURNAL);
  if (!(await disk.exists(marker))) return true;
  const before = await disk.stableProjectRead(root, () => previousState(root, disk));
  if (!before) return true;
  if (!(await choose(before.missing, before.intact)) || !before.intact) return false;
  const release = await claim(root);
  try {
    const now = await previousState(root, disk);
    if (
      !now?.intact ||
      now.missing !== before.missing ||
      !before.markerId ||
      before.markerId !== now.markerId ||
      (await stamp(marker))?.id !== before.markerId
    )
      throw conflict(marker);
    const backup = join(root, '.mochi-save-' + randomUUID() + '.ignored');
    await rename(marker, backup);
    await flushName(backup);
    return true;
  } finally {
    await release();
  }
}

// A deliberate recovery operation. Never move a valid, committed save.
export async function setAsideJournal(dir: string, fs = new NodeFileSystem()): Promise<string> {
  const root = await realpath(dir);
  const marker = await member(root, JOURNAL);
  const release = await claim(root);
  try {
    const before = await stamp(marker);
    if (!before)
      throw new MochiError('E_NOT_FOUND', `No ${marker} to set aside.`, { path: marker });
    try {
      await readJournal(fs, root);
    } catch (e) {
      if (!(e instanceof IgnoredJournal)) throw e;
      if ((await stamp(marker))?.id !== before.id) throw conflict(marker);
      const backup = join(root, `.mochi-save-${randomUUID()}.ignored`);
      await rename(marker, backup);
      return backup;
    }
    throw new MochiError(
      'E_RANGE',
      `${marker} is recoverable. Open and save the project to finish it.`,
      { path: marker },
    );
  } finally {
    await release();
  }
}

// The stamp also covers membership and inode changes. A save that begins
// and ends between two reads is visible even if it did not touch the manifest.
async function projectStamp(fs: NodeFileSystem, dir: string) {
  const lock = join(dir, '.mochi-save.lock');
  const idle = async () => {
    const info = await stat(lock).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e;
    });
    if (!info) return;
    const now = performance.timeOrigin + process.uptime() * 1000;
    if (!(await staleLock(lock, info.size, info.mtimeMs, now, await writerIdentity(now))))
      throw new MochiError(
        'E_BUSY',
        `Another save is in progress. The lock is ${lock}. If no Mochi Maker is open on any computer using this folder, delete this file.`,
        { path: lock },
      );
  };
  await idle();
  const hash = createHash('sha256');
  for (const folder of ['', ...Object.keys(OBJECT_DIRS), 'assets']) {
    const base = join(dir, folder);
    fs.checkPath?.(base);
    for (const entry of await fs.list(base)) {
      const rel = await projectSpelling(dir, folder ? folder + '/' + entry : entry);
      if (!isProjectFile(rel) && rel !== JOURNAL) continue;
      const path = join(dir, rel);
      fs.checkPath?.(path);
      hash.update(JSON.stringify([rel, (await stamp(path))?.id]));
    }
  }
  await idle();
  return hash.digest('hex');
}

export class NodeFileSystem implements FileSystem {
  constructor(readonly checkPath?: (path: string) => void) {}
  async stableProjectRead<T>(dir: string, read: () => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const before = await projectStamp(this, dir);
      let value: T;
      try {
        value = await read();
      } catch (e) {
        if (
          (await projectStamp(this, dir)) === before ||
          (e instanceof MochiError && e.code === 'E_REVISION_MISMATCH')
        )
          throw e;
        continue;
      }
      if ((await projectStamp(this, dir)) === before) return value;
    }
    throw changedDuringRead(dir);
  }
  async commitProject(
    dir: string,
    files: AsyncIterable<[string, Uint8Array]> | Iterable<[string, Uint8Array]>,
    cleanAssets = false,
    checkBeforeWrite?: (dir: string) => Promise<void | Map<string, string>>,
  ) {
    await this.mkdir(dir);
    const root = await realpath(dir);
    if (process.platform !== 'win32') await flushName(root);
    const release = await claim(root);
    try {
      const baseline = await checkBeforeWrite?.(root);
      return await publish(this, root, files, cleanAssets, baseline || undefined);
    } finally {
      await release();
    }
  }
  writeBatch = writeBatch;
  projectSpelling = projectSpelling;
  async sameFile(a: string, b: string) {
    const left = await stamp(a);
    return left !== undefined && left.id === (await stamp(b))?.id;
  }
  async readText(path: string): Promise<string> {
    return new TextDecoder().decode(await this.readBytes(path));
  }
  async writeText(path: string, text: string): Promise<void> {
    await this.writeBytes(path, new TextEncoder().encode(text));
  }
  async *readChunks(path: string): AsyncGenerator<Uint8Array> {
    this.checkPath?.(path);
    const before = await stamp(path);
    for await (const chunk of createReadStream(path)) yield chunk as Uint8Array;
    if ((await stamp(path))?.id !== before?.id) throw changedDuringRead(path);
  }

  projectOverlay(dir: string, warn: (message: string) => void) {
    return recoveryOverlay(this, dir, warn);
  }
  async readBytes(path: string): Promise<Uint8Array> {
    this.checkPath?.(path);
    try {
      const before = await stamp(path, true);
      const bytes = await readFile(path);
      if (before && (await stamp(path, true))?.id !== before.id) throw changedDuringRead(path);
      return new Uint8Array(bytes);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT')
        throw new MochiError('E_NOT_FOUND', `No such file: ${path}`);
      throw e;
    }
  }
  async writeBytes(path: string, bytes: Uint8Array): Promise<void> {
    this.checkPath?.(path);
    await writeAtomic(path, bytes);
  }
  async exists(path: string): Promise<boolean> {
    this.checkPath?.(path);
    try {
      await stat(path);
      return true;
    } catch {
      return false;
    }
  }
  async list(dir: string): Promise<string[]> {
    this.checkPath?.(dir);
    try {
      return (await readdir(dir)).sort();
    } catch {
      return [];
    }
  }
  async size(path: string): Promise<number | undefined> {
    this.checkPath?.(path);
    try {
      const s = await stat(path);
      return s.isFile() ? s.size : undefined;
    } catch {
      return undefined;
    }
  }
  async remove(path: string): Promise<void> {
    this.checkPath?.(path);
    await rm(path, { force: true });
  }
  async mkdir(path: string): Promise<void> {
    this.checkPath?.(path);
    await mkdir(path, { recursive: true });
  }
}
