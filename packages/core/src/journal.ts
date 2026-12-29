/** The recovery record is an overlay, never a set of arbitrary filesystem operations. */
import { MochiError } from './errors.js';
import { joinPath, sha256Hex, type FileSystem } from './fs.js';
import { LIMITS, readCapped } from './limits.js';
import { isProjectFile, MANIFEST, OBJECT_DIRS } from './project-layout.js';

export const JOURNAL = '.mochi-save.json';
export type Change = {
  path: string;
  oldHash: string | null;
  newHash: string | null;
  text: string | null;
};
export type Journal = { version: 1; files: Change[]; unchanged?: Record<string, string> };

/** Leave independently edited files alone and tell the opener what changed. */
async function changedOutsideSave(fs: FileSystem, dir: string, record: Journal) {
  const before = record.unchanged;
  if (!before) return [];
  const listed = new Set(record.files.map((f) => f.path));
  const other = new Set(Object.keys(before));
  for (const folder of ['', ...Object.keys(OBJECT_DIRS), 'assets']) {
    for (const entry of await fs.list(joinPath(dir, folder))) {
      const name = joinPath(folder, entry);
      if (isProjectFile(name) && !listed.has(name)) other.add(name);
    }
  }
  const changed: string[] = [];
  for (const name of other)
    if ((await currentHash(fs, dir, name)) !== before[name]) changed.push(name);
  return changed;
}

export function conflict(path: string) {
  return new MochiError(
    'E_REVISION_MISMATCH',
    `Ignored ${JOURNAL} because ${path} changed. Review the project before using Save As or explicitly setting the journal aside.`,
    { path },
  );
}
export async function currentHash(fs: FileSystem, dir: string, path: string) {
  const full = joinPath(dir, path);
  if (!(await fs.exists(full))) return null;
  const limit = path.startsWith('assets/') ? LIMITS.fileBytes : LIMITS.projectFileBytes;
  return sha256Hex(await readCapped(fs, full, limit));
}

const hash = (h: unknown) => h === null || (typeof h === 'string' && /^[a-f0-9]{64}$/.test(h));

/** Validate the whole record, including deletions, before using even one change. */
export async function readJournal(fs: FileSystem, dir: string): Promise<Journal | undefined> {
  const path = joinPath(dir, JOURNAL);
  if (!(await fs.exists(path))) return;
  const invalid = () =>
    new MochiError(
      'E_PROJECT_FORMAT',
      `Ignored an invalid interrupted save in ${path}. Use Save As or explicitly set the journal aside after reviewing the project.`,
      { path },
    );
  const data = await readCapped(fs, path, LIMITS.projectArchive.maxEntryBytes);
  let record: Journal;
  try {
    record = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  } catch {
    throw invalid();
  }
  if (
    record?.version !== 1 ||
    !Array.isArray(record.files) ||
    record.files.length > 2 * LIMITS.projectFiles + 10
  )
    throw invalid();
  const seen = new Set<string>();
  for (const entry of record.files) {
    if (!entry || typeof entry.path !== 'string') throw invalid();
    const { path: rel, oldHash, newHash, text } = entry;
    if (
      !isProjectFile(rel) ||
      seen.has(rel) ||
      !hash(oldHash) ||
      !hash(newHash) ||
      oldHash === newHash
    )
      throw invalid();
    seen.add(rel);
    if (text === null) {
      if (newHash !== null || rel === MANIFEST) throw invalid();
    } else {
      if (typeof text !== 'string' || !rel.endsWith('.json')) throw invalid();
      const bytes = new TextEncoder().encode(text);
      if (bytes.length > LIMITS.projectFileBytes || (await sha256Hex(bytes)) !== newHash)
        throw invalid();
    }
  }
  if (record.unchanged !== undefined) {
    if (
      !record.unchanged ||
      typeof record.unchanged !== 'object' ||
      Array.isArray(record.unchanged)
    )
      throw invalid();
    for (const [name, value] of Object.entries(record.unchanged))
      if (!isProjectFile(name) || seen.has(name) || typeof value !== 'string' || !hash(value))
        throw invalid();
  }
  for (const entry of record.files) {
    const actual = await currentHash(fs, dir, entry.path);
    if (actual !== entry.oldHash && actual !== entry.newHash)
      throw conflict(joinPath(dir, entry.path));
  }
  return record;
}

export async function recoveryOverlay(
  fs: FileSystem,
  dir: string,
  warn: (message: string, error: MochiError) => void,
): Promise<Map<string, Uint8Array | null>> {
  const overlay = new Map<string, Uint8Array | null>();
  try {
    const record = await readJournal(fs, dir);
    if (record) {
      const changed = await changedOutsideSave(fs, dir, record);
      if (changed.length) {
        const issue = new MochiError(
          'E_REVISION_MISMATCH',
          `Recovered ${JOURNAL} and kept separate changes in ${changed.join(', ')}. Review them before saving.`,
          { path: joinPath(dir, changed[0]!), details: { kept: changed } },
        );
        warn(issue.message, issue);
      }
    }
    for (const { path, text } of record?.files ?? [])
      overlay.set(path, text === null ? null : new TextEncoder().encode(text));
  } catch (e) {
    if (!(e instanceof MochiError) || !['E_PROJECT_FORMAT', 'E_REVISION_MISMATCH'].includes(e.code))
      throw e;
    warn(e.message, e);
  }
  return overlay;
}
