/** The recovery record is an overlay, never a set of arbitrary filesystem operations. */
import { MochiError } from './errors.js';
import { joinPath, sha256Hex, type FileSystem } from './fs.js';
import { Budget, LIMITS, readCapped } from './limits.js';
import { isProjectFile, MANIFEST, OBJECT_DIRS } from './project-layout.js';

export const JOURNAL = '.mochi-save.json';

/** Only a malformed record or a confirmed content conflict permits archival.
 * A transient read failure must leave the entire pending revision available. */
export class IgnoredJournal extends MochiError {}
export type Change = {
  path: string;
  oldHash: string | null;
  newHash: string | null;
  text: string | null;
};
export type Journal = { version: 1; files: Change[]; unchanged?: Record<string, string> };

// The journal remains one JSON document. One change per line lets a disk reader
// validate a large project without assembling a single, doubly escaped string.
const opening = '{"version":1,"files":[';
export async function* encodeJournal(record: Journal) {
  const enc = new TextEncoder();
  yield enc.encode(opening + '\n');
  let first = true;
  for (const entry of record.files) {
    yield enc.encode((first ? '' : ',') + JSON.stringify(entry) + '\n');
    first = false;
  }
  yield enc.encode('],"unchanged":' + JSON.stringify(record.unchanged ?? {}) + '}');
}

async function parseLarge(
  chunks: AsyncIterable<Uint8Array>,
  invalid: () => MochiError,
): Promise<Journal> {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const files: Change[] = [];
  let header = false;
  let slices: Uint8Array[] = [],
    length = 0;
  const budget = new Budget(LIMITS.projectBytes, 'The JSON in the project journal');
  function line() {
    const bytes = new Uint8Array(length);
    let at = 0;
    for (const slice of slices) {
      bytes.set(slice, at);
      at += slice.length;
    }
    slices = [];
    length = 0;
    return decoder.decode(bytes);
  }
  for await (const chunk of chunks) {
    for (let start = 0; start < chunk.length;) {
      const end = chunk.indexOf(10, start);
      const slice = chunk.subarray(start, end === -1 ? chunk.length : end);
      length += slice.length;
      // Each change wraps a single project JSON in a JSON string. Quotes and
      // backslashes may double its size. Allow room for the name and two hashes.
      if (length > 2 * LIMITS.projectFileBytes + 4096) throw invalid();
      slices.push(slice);
      if (end === -1) break;
      const text = line();
      if (!header) {
        if (text !== opening) throw invalid();
        header = true;
      } else {
        if (
          files.length >= 2 * LIMITS.projectFiles + 10 ||
          files.length > 0 !== text.startsWith(',')
        )
          throw invalid();
        const entry = JSON.parse(files.length ? text.slice(1) : text) as Change;
        if (
          !entry ||
          typeof entry.path !== 'string' ||
          entry.path.length > 1024 ||
          !isProjectFile(entry.path) ||
          Object.keys(entry).length !== 4 ||
          !hash(entry.oldHash) ||
          !hash(entry.newHash)
        )
          throw invalid();
        if (entry.text !== null) {
          if (typeof entry.text !== 'string') throw invalid();
          const size = new TextEncoder().encode(entry.text).length;
          if (size > LIMITS.projectFileBytes) throw invalid();
          budget.take(size);
        }
        files.push(entry);
      }
      start = end + 1;
    }
  }
  const last = line();
  if (!header || !last.startsWith('],"unchanged":') || !last.endsWith('}')) throw invalid();
  return { version: 1, files, unchanged: JSON.parse(last.slice('],"unchanged":'.length, -1)) };
}

/** Leave independently edited files alone and tell the opener what changed. */
async function changedOutsideSave(fs: FileSystem, dir: string, record: Journal) {
  const before = record.unchanged;
  if (!before) return [];
  const listed = new Set(record.files.map((f) => f.path));
  const other = new Set(Object.keys(before));
  for (const folder of ['', ...Object.keys(OBJECT_DIRS), 'assets']) {
    for (const entry of await fs.list(joinPath(dir, folder))) {
      const raw = joinPath(folder, entry);
      const name = fs.projectSpelling ? await fs.projectSpelling(dir, raw) : raw;
      if (isProjectFile(name) && !listed.has(name)) other.add(name);
    }
  }
  const changed: string[] = [];
  for (const name of other) {
    const actual = await currentHash(fs, dir, name);
    if (name.startsWith('assets/') && actual === null)
      throw new MochiError(
        'E_NOT_FOUND',
        `Missing picture or sound ${name} from the interrupted save. Restore it before reopening the project.`,
        { path: name },
      );
    if (actual !== before[name]) changed.push(name);
  }
  return changed;
}

function conflictMessage(path: string) {
  return `Ignored ${JOURNAL} because ${path} changed. Review the project before using Save As or explicitly setting the journal aside.`;
}
export function conflict(path: string) {
  return new MochiError('E_REVISION_MISMATCH', conflictMessage(path), { path });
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
    new IgnoredJournal(
      'E_PROJECT_FORMAT',
      `Ignored an invalid interrupted save in ${path}. Use Save As or explicitly set the journal aside after reviewing the project.`,
      { path },
    );
  let record: Journal;
  const large =
    fs.readChunks && ((await fs.size?.(path)) ?? 0) > LIMITS.projectArchive.maxEntryBytes;
  try {
    if (large) record = await parseLarge(fs.readChunks!(path), invalid);
    else {
      const data = await readCapped(fs, path, LIMITS.projectArchive.maxEntryBytes);
      record = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
    }
  } catch (e) {
    if (e instanceof SyntaxError || e instanceof TypeError) throw invalid();
    throw e;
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
    if (actual !== entry.oldHash && actual !== entry.newHash) {
      const file = joinPath(dir, entry.path);
      throw new IgnoredJournal('E_REVISION_MISMATCH', conflictMessage(file), { path: file });
    }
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
    if (!(e instanceof IgnoredJournal)) throw e;
    warn(e.message, e);
  }
  return overlay;
}
