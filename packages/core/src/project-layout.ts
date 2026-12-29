import type { Kind } from './schema.js';
export const MANIFEST = 'mochi-project.json';
export const COLLECTION_FILES: Record<string, { key: string; kinds: Kind[] }> = {
  'parameters.json': { key: 'parameters', kinds: ['parameter', 'parameterGroup'] },
  'parts.json': { key: 'parts', kinds: ['part'] },
  'layers.json': { key: 'layers', kinds: ['layer'] },
  'glues.json': { key: 'glues', kinds: ['glue'] },
  'physics.json': { key: 'settings', kinds: ['physicsSetting'] },
  'motionsync.json': { key: 'settings', kinds: ['motionSyncSetting'] },
  'sounds.json': { key: 'sounds', kinds: ['sound'] },
};

export const OBJECT_DIRS: Record<string, Kind[]> = {
  meshes: ['artMesh'],
  deformers: ['warp', 'rotation'],
  expressions: ['expression'],
  motions: ['motion'],
};

/** Only the files owned by the project belong in a save or its stale-file cleanup. */
export function isProjectFile(path: string): boolean {
  if (/[\\:\0]/.test(path)) return false;
  if (path === MANIFEST || Object.hasOwn(COLLECTION_FILES, path)) return true;
  if (/^assets\/sha256-[0-9a-f]{64}\.(png|wav)$/.test(path)) return true;
  const [dir, name, extra] = path.split('/');
  return (
    extra === undefined &&
    Object.hasOwn(OBJECT_DIRS, dir!) &&
    !!name &&
    name.endsWith('.json') &&
    !name.includes('..')
  );
}
