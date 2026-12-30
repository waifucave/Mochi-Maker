/** After npm run build: node packages/core/test/project-exit.mjs
 * Each child stops immediately after a real filesystem operation. No catch or finally runs. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Session,
  MemoryAssetStore,
  canonicalText,
  loadProject,
  saveProject,
} from '@mochi-maker/core';
import { NodeFileSystem } from '@mochi-maker/core/node';

const disk = new NodeFileSystem(),
  assets = new MemoryAssetStore();
const session = Session.create();
for (const name of ['old', 'older']) session.run('motion.create', { name, duration: 1, fps: 30 });
const old = session.doc;
for (const name of ['old', 'older']) session.run('motion.delete', { target: '@motion~' + name });
session.run('motion.create', { name: 'new', duration: 2, fps: 30 });
const image = await assets.put(new Uint8Array([1, 2, 3]));
const sound = await assets.put(new Uint8Array([4, 5, 6]));
session.run('layer.create', { name: '春', asset: image, x: 0, y: 0, width: 4, height: 4 });
session.run('sound.create', {
  name: 'rain',
  asset: sound,
  sampleRate: 16000,
  channels: 1,
  frames: 16000,
});
const current = session.doc;

if (process.argv[2] === 'write') {
  const [, , , dir, cut] = process.argv;
  let step = 0;
  for (const op of ['rename', 'rm']) {
    const original = fs[op];
    fs[op] = async (...args) => {
      const result = await original(...args);
      const name = basename(args[op === 'rename' ? 1 : 0]);
      if ((op === 'rename' || name.endsWith('.json')) && ++step === Number(cut)) {
        process.stdout.write(op + ' ' + name + '\n');
        process.exit(91);
      }
      return result;
    };
  }
  syncBuiltinESMExports();
  await saveProject(disk, dir, current, assets);
} else {
  const root = await fs.mkdtemp(join(tmpdir(), 'mochi-exit-'));
  const stopped = [];
  try {
    // Check an existing project's actual spelling on each runner's disk.
    const folded = join(root, 'case');
    await saveProject(disk, folded, old, assets);
    await fs.rename(join(folded, 'motions'), join(folded, 'Motions'));
    if (await disk.exists(join(folded, 'motions'))) {
      await fs.rename(join(folded, 'mochi-project.json'), join(folded, 'MOCHI-PROJECT.JSON'));
      assert.equal(canonicalText((await loadProject(disk, folded)).doc), canonicalText(old));
      await saveProject(disk, folded, current, assets);
      assert.equal(canonicalText((await loadProject(disk, folded)).doc), canonicalText(current));
    }
    let committed = false;
    for (let i = 1; i <= 30; i++) {
      const dir = join(root, String(i));
      await saveProject(disk, dir, old, assets);
      const child = spawnSync(
        process.execPath,
        [fileURLToPath(import.meta.url), 'write', dir, String(i)],
        { encoding: 'utf8', timeout: 30000 },
      );
      if (child.status === 0) break;
      assert.equal(child.status, 91, child.stderr);
      const step = child.stdout.trim();
      stopped.push(step);
      if (step === 'rename .mochi-save.json') committed = true;
      const view = await loadProject(disk, dir);
      const expected = canonicalText(committed ? current : old);
      assert.equal(canonicalText(view.doc), expected, step);
      if (committed) {
        assert.deepEqual(await view.assets.get(image), await assets.get(image));
        assert.deepEqual(await view.assets.get(sound), await assets.get(sound));
      }
      await saveProject(disk, dir, view.doc, view.assets);
      assert.equal(canonicalText((await loadProject(disk, dir)).doc), expected, step);
      assert.deepEqual(
        (await fs.readdir(dir)).filter((n) => n.startsWith('.mochi-')),
        [],
      );
    }
    assert.equal(stopped.indexOf('rename .mochi-save.json'), 2);
    assert.equal(stopped.filter((n) => n.startsWith('rm motion_')).length, 2);
    assert.equal(stopped.at(-1), 'rm .mochi-save.json');
    console.log('Reopened and saved after each forced exit', stopped);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}
