/**
 * Project folders and export folders on disk. A project is written file by file, and
 * the files of the project's own layout that the new save no longer has are removed, so a saved
 * folder is exactly the project. Other files in the folder are left alone.
 */
import { createHash } from 'node:crypto';
import { readdir, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

import { NodeFileSystem, projectSpelling, writeBatch } from '@mochi-maker/core/node';
import { JOURNAL, isProjectFile, MochiError } from '@mochi-maker/core';

async function walk(
  dir: string,
  base = dir,
  out: string[] = [],
  project = false,
  linked?: (name: string) => void,
): Promise<string[]> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    const raw = relative(base, p).split(sep).join('/');
    const rel =
      project && !e.isDirectory() && !e.isSymbolicLink() ? await projectSpelling(base, raw) : raw;
    if (
      project &&
      e.isSymbolicLink() &&
      (tracked(rel.toLowerCase()) ||
        ['assets', 'meshes', 'deformers', 'motions', 'expressions'].includes(rel.toLowerCase()))
    )
      linked?.(rel);
    if (project && e.isFile() && tracked(rel) && (await stat(p)).nlink > 1) linked?.(rel);
    if (
      project &&
      (rel === '.mochi-save.lock' || /^\.mochi-[^/]+\.tmp$|^\.mochi-save-[^/]+\.ignored$/.test(rel))
    )
      continue;
    if (e.isDirectory()) await walk(p, base, out, project, linked);
    else if (e.isFile()) out.push(rel);
    else if (project && e.isSymbolicLink()) {
      if (isProjectFile(rel) && (await stat(p)).isFile()) out.push(rel);
      else if (
        dir === base &&
        ['meshes', 'assets', 'expressions', 'motions', 'deformers'].includes(rel) &&
        (await stat(p)).isDirectory()
      ) {
        // Only direct project files belong to a linked directory. Never traverse another tree.
        for (const leaf of await readdir(p)) {
          const key = rel + '/' + leaf;
          if (isProjectFile(key) && (await stat(join(p, leaf))).isFile()) out.push(key);
        }
      }
    }
  }
  return out;
}

const MiB = 2 ** 20;

/** Caps on a folder read whole: the number of files, each file's size, and all of them. */
export interface FolderCaps {
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
}

/**
 * The caps on files from others, as the core's LIMITS has them (test/limits.test.ts checks that
 * they are the same): a project folder, a model folder, and one art file.
 */
export const CAPS = {
  project: { maxEntryBytes: 256 * MiB, maxTotalBytes: 1024 * MiB, maxEntries: 50_000 },
  model: { maxEntryBytes: 64 * MiB, maxTotalBytes: 256 * MiB, maxEntries: 2000 },
  fileBytes: 512 * MiB,
} as const;

const size = (n: number) => `${Math.round((n / MiB) * 10) / 10} MiB`;

/** The refusal for a cap, in the words the rest of Mochi Maker uses ("too large"). */
export function tooLarge(what: string, n: string, limit: string): Error {
  return new Error(`${what} is too large: ${n}, more than the ${limit} Mochi Maker accepts.`);
}

/** Refuses a file larger than `limit` bytes, by its size on disk, before it is read. */
export async function checkFileSize(path: string, limit: number = CAPS.fileBytes): Promise<void> {
  const s = await stat(path);
  if (s.size > limit) throw tooLarge(path, size(s.size), size(limit));
}

/**
 * Every file of a folder, by its path inside it (with /), within `caps`: the files are counted
 * and their sizes summed from the disk before any is read.
 */
export async function readFolder(
  dir: string,
  caps: FolderCaps = CAPS.project,
  warn: (message: string) => void = (message) => console.warn(message),
): Promise<[string, Uint8Array][]> {
  const fs = new NodeFileSystem();
  let paths = await walk(dir, dir, [], caps === CAPS.project, (name) => warn(linkWarning(name)));
  let overlay = new Map<string, Uint8Array | null>();
  // The record may describe many members. Send only the recovered files to
  // the renderer when it exceeds one entry, keeping the existing IPC limits.
  if (
    caps === CAPS.project &&
    paths.includes(JOURNAL) &&
    (await stat(join(dir, JOURNAL))).size > caps.maxEntryBytes
  ) {
    overlay = await fs.projectOverlay(dir, warn);
    const names = new Set(paths);
    names.delete(JOURNAL);
    for (const [name, bytes] of overlay) {
      if (bytes === null) names.delete(name);
      else names.add(name);
    }
    paths = [...names];
  }
  if (paths.length > caps.maxEntries)
    throw tooLarge(
      dir,
      `${paths.length.toLocaleString('en-US')} files`,
      `${caps.maxEntries.toLocaleString('en-US')} files`,
    );
  let total = 0;
  for (const p of paths) {
    const n = overlay.get(p)?.length ?? (await stat(join(dir, p))).size;
    if (n > caps.maxEntryBytes) throw tooLarge(`${dir}: ${p}`, size(n), size(caps.maxEntryBytes));
    total += n;
  }
  if (total > caps.maxTotalBytes)
    throw tooLarge(`${dir}, all files together,`, size(total), size(caps.maxTotalBytes));
  const out: [string, Uint8Array][] = [];
  for (const p of paths) out.push([p, overlay.get(p) ?? (await fs.readBytes(join(dir, p)))]);
  return out;
}

type Member = [string, Uint8Array];
const tracked = (name: string) => name === JOURNAL || isProjectFile(name);
function digest(entries: [string, string][]): string {
  return createHash('sha256')
    .update(JSON.stringify(entries.sort(([a], [b]) => (a < b ? -1 : a === b ? 0 : 1))))
    .digest('hex');
}
function bytesRevision(files: Member[]) {
  return digest(
    files
      .filter(([name]) => tracked(name))
      .map(([name, bytes]) => [name, createHash('sha256').update(bytes).digest('hex')]),
  );
}
const linkWarning = (name: string) =>
  `${name} is linked. Use Save As to save a copy in a different folder.`;
async function diskRevision(dir: string, fs: NodeFileSystem, rejectLinks = false) {
  const entries: [string, string][] = [];
  for (const name of await walk(dir, dir, [], true, (name) => {
    if (rejectLinks) throw new MochiError('E_FORBIDDEN', linkWarning(name), { path: name });
  })) {
    if (!tracked(name)) continue;
    const hash = createHash('sha256');
    for await (const part of fs.readChunks(join(dir, name))) hash.update(part);
    entries.push([name, hash.digest('hex')]);
  }
  return new Map(entries);
}

/** Hash the raw opening including any recovery record. A recovered view
 * contains the new values, whereas the folder still holds the old ones. */
export async function readProject(dir: string) {
  const disk = new NodeFileSystem();
  return disk.stableProjectRead(dir, async () => {
    let warning = '';
    const files = await readFolder(dir, CAPS.project, (message) => {
      warning = message;
    });
    const marker = join(dir, JOURNAL);
    const oversized = ((await disk.size(marker)) ?? 0) > CAPS.project.maxEntryBytes;
    const diskRevisionAtOpen = oversized
      ? digest([...(await diskRevision(dir, disk))])
      : bytesRevision(files);
    return { files, warning, diskRevision: diskRevisionAtOpen };
  });
}

/** Saves a project's files into its folder, removing project files it no longer has. */
export async function writeProject(
  dir: string,
  files: Member[],
  expected?: string | null,
): Promise<string> {
  for (const [p] of files)
    if (!isProjectFile(p)) throw new Error(`${p} is not a file of a Mochi Maker project.`);
  const disk = new NodeFileSystem();
  await disk.commitProject(dir, files, true, async (root) => {
    if (expected === undefined) return;
    const baseline = await diskRevision(root, disk, true);
    if (digest([...baseline]) !== (expected ?? digest([])))
      throw new MochiError(
        'E_REVISION_MISMATCH',
        `${dir} changed since it was opened here. Open it again or use Save As in another folder.`,
        { path: dir },
      );
    return baseline;
  });
  return bytesRevision(files);
}

/** Writes export files into a folder (relative paths only). */
export async function writeFolder(dir: string, files: [string, Uint8Array][]): Promise<void> {
  for (const [p] of files) {
    if (p.startsWith('/') || p.split('/').includes('..') || p.includes('\\'))
      throw new Error(`${p} is not a relative path inside the folder.`);
  }
  await writeBatch(files.map(([p, b]): [string, Uint8Array] => [join(dir, p), b]));
}

export async function isFolder(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory();
  } catch {
    return false;
  }
}
