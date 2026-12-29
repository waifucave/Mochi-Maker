/** Writing an export to disk: a folder or a deterministic zip (design 4.3, step 6). */
import {
  joinPath,
  LIMITS,
  MochiError,
  parseJson,
  readCapped,
  type FileSystem,
} from '@mochi-maker/core';
import {
  EXPORT_REPORT_FORMAT,
  reportText,
  type ExportReport,
  type ExportResult,
} from '@mochi-maker/export';
import { zipSync } from 'fflate';

export const REPORT_FILE = 'mochi-export.json';

/**
 * Writes an export to `target`: a `.zip` file (fixed timestamps, so the archive is byte-identical
 * for the same export), or a folder. A folder must be empty or hold a previous export, whose files
 * the new export no longer has are removed; `force` writes into any folder.
 */
export async function writeExport(
  fs: FileSystem,
  target: string,
  r: ExportResult,
  options: { force?: boolean } = {},
): Promise<void> {
  const report = new TextEncoder().encode(reportText(r.report));
  if (target.toLowerCase().endsWith('.zip')) {
    const entries: Record<string, [Uint8Array, { mtime: Date }]> = {};
    const mtime = new Date('1980-01-01T00:00:00Z');
    for (const [path, bytes] of r.files) entries[path] = [bytes, { mtime }];
    entries[REPORT_FILE] = [report, { mtime }];
    await fs.writeBytes(target, zipSync(entries, { level: 6 }));
    return;
  }
  const reportPath = joinPath(target, REPORT_FILE);
  let previous: string[] = [];
  if (await fs.exists(reportPath)) {
    const bytes = await readCapped(fs, reportPath, LIMITS.projectFileBytes);
    try {
      const old = parseJson(new TextDecoder().decode(bytes)) as ExportReport;
      if (
        old?.format !== EXPORT_REPORT_FORMAT ||
        old.version !== 1 ||
        !Array.isArray(old.files) ||
        !old.files.length ||
        !old.files.every((f) => typeof f?.path === 'string' && f.path.length > 0)
      )
        throw new Error();
      previous = old.files.map((f) => f.path);
    } catch {
      // With force this is an ordinary nonempty folder, with no known stale files.
      if (!options.force)
        throw new MochiError('E_PROJECT_FORMAT', `${reportPath} is not a complete export report.`);
    }
  } else if ((await fs.list(target)).length > 0 && !options.force)
    throw new MochiError(
      'E_FORBIDDEN',
      `${target} is not empty and holds no previous export; use an empty folder, or force.`,
    );
  async function* output(): AsyncGenerator<[string, Uint8Array]> {
    for (const [path, bytes] of r.files) yield [joinPath(target, path), bytes];
    yield [reportPath, report];
  }
  if (fs.writeBatch) await fs.writeBatch(output());
  else for await (const [path, bytes] of output()) await fs.writeBytes(path, bytes);

  // A case-only name change can address the same file on disk.
  const key = (path: string) => path.normalize('NFC').toLowerCase();
  const names = new Map([...r.files.keys()].map((path) => [key(path), path]));
  for (const old of previous) {
    if (r.files.has(old)) continue;
    const path = joinPath(target, old);
    const current = names.get(key(old));
    if (current && (await fs.sameFile?.(path, joinPath(target, current)))) continue;
    await fs.remove(path);
  }
}
