/** Node.js implementations of the core's I/O interfaces. Only this module imports Node APIs. */
import { randomUUID } from 'node:crypto';
import {
  access,
  constants,
  copyFile,
  link,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { MochiError } from './errors.js';
import type { FileSystem } from './fs.js';

/**
 * Publish one complete file at a time. Each writer owns a separate sibling, even if
 * two saves in one process overlap. Respect the existing file's write access and mode.
 */
export async function writeAtomic(path: string, bytes: Uint8Array): Promise<void> {
  const staged = await stageFile(path, bytes);
  try {
    await rename(staged.tmp, staged.path);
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

async function stageFile(path: string, bytes: Uint8Array) {
  try {
    return await prepareFile(path, bytes);
  } catch (e) {
    throw writeError(path, e);
  }
}

async function prepareFile(path: string, bytes: Uint8Array) {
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
        try {
          await link(member.path, backup);
        } catch (e) {
          if (
            !['EPERM', 'ENOTSUP', 'EXDEV', 'EMLINK'].includes(
              (e as NodeJS.ErrnoException).code ?? '',
            )
          )
            throw e;
          await copyFile(member.path, backup, constants.COPYFILE_EXCL);
        }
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

export class NodeFileSystem implements FileSystem {
  writeBatch = writeBatch;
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
  async readBytes(path: string): Promise<Uint8Array> {
    try {
      const before = await stamp(path, true);
      const bytes = await readFile(path);
      if (before && (await stamp(path, true))?.id !== before.id)
        throw new MochiError(
          'E_REVISION_MISMATCH',
          `${path} changed while being read. Open it again.`,
          { path },
        );
      return new Uint8Array(bytes);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT')
        throw new MochiError('E_NOT_FOUND', `No such file: ${path}`);
      throw e;
    }
  }
  async writeBytes(path: string, bytes: Uint8Array): Promise<void> {
    await writeAtomic(path, bytes);
  }
  async exists(path: string): Promise<boolean> {
    try {
      await stat(path);
      return true;
    } catch {
      return false;
    }
  }
  async list(dir: string): Promise<string[]> {
    try {
      return (await readdir(dir)).sort();
    } catch {
      return [];
    }
  }
  async size(path: string): Promise<number | undefined> {
    try {
      const s = await stat(path);
      return s.isFile() ? s.size : undefined;
    } catch {
      return undefined;
    }
  }
  async remove(path: string): Promise<void> {
    await rm(path, { force: true });
  }
  async mkdir(path: string): Promise<void> {
    await mkdir(path, { recursive: true });
  }
}
