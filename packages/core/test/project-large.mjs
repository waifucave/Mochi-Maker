/** Run after npm run build on Linux. Exercises the real disk writer above 256 MiB. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Session,
  canonicalText,
  loadProject,
  saveProject,
  projectFiles,
  JOURNAL,
} from '@mochi-maker/core';
import { NodeFileSystem } from '@mochi-maker/core/node';

const disk = new NodeFileSystem();
const dir = await fs.mkdtemp(join(tmpdir(), 'mochi-large-'));
const session = Session.create();
for (let i = 0; i < 17; i++)
  session.run('motion.create', { name: 'part' + i, duration: 1, fps: 30 });
async function* project() {
  const spaces = ' '.repeat(16 * 1024 * 1024);
  for (const [name, text] of projectFiles(session.doc)) {
    yield [name, new TextEncoder().encode(text + (name.startsWith('motions/') ? spaces : ''))];
  }
}
const rename = fs.rename;
try {
  fs.rename = async (from, to) => {
    if (to.endsWith('mochi-project.json')) throw new Error('stop before first manifest');
    await rename(from, to);
  };
  syncBuiltinESMExports();
  try {
    await assert.rejects(disk.commitProject(dir, project()), /Saved in .*mochi-save.json/);
  } finally {
    fs.rename = rename;
    syncBuiltinESMExports();
  }
  const marker = join(dir, JOURNAL);
  const bytes = await disk.size(marker);
  assert.ok(bytes > 256 * 1024 * 1024);
  const view = await loadProject(disk, dir);
  assert.equal(canonicalText(view.doc), canonicalText(session.doc));
  await saveProject(disk, dir, view.doc, view.assets);
  assert.equal(await disk.exists(marker), false);
  assert.equal(canonicalText((await loadProject(disk, dir)).doc), canonicalText(session.doc));
  console.log('Recovered first save and finished journal of', bytes, 'bytes');
} finally {
  await fs.rm(dir, { recursive: true, force: true });
}
