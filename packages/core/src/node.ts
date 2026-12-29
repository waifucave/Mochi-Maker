/** Node.js implementations of the core's I/O interfaces. Only this module imports Node APIs. */
import { randomUUID } from 'node:crypto';
import {
  access,
  constants,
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
  try {
    await replaceFile(path, bytes);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS')
      throw new MochiError(
        'E_FORBIDDEN',
        `Cannot save ${path}. Replacing a file needs write access to the file and its folder. Choose a writable folder.`,
        { path },
      );
    throw e;
  }
}

async function replaceFile(path: string, bytes: Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  let mode: number | undefined;
  try {
    path = await realpath(path);
    await access(path, constants.W_OK);
    mode = (await stat(path)).mode & 0o777;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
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
    await rename(tmp, path);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

export class NodeFileSystem implements FileSystem {
  async readText(path: string): Promise<string> {
    return new TextDecoder().decode(await this.readBytes(path));
  }
  async writeText(path: string, text: string): Promise<void> {
    await this.writeBytes(path, new TextEncoder().encode(text));
  }
  async readBytes(path: string): Promise<Uint8Array> {
    try {
      return new Uint8Array(await readFile(path));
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
