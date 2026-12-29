import { expect, it } from 'vitest';
import { Project } from '@mochi-maker/api';
import { Editor } from '../../editor/src/editor.js';
import { MemoryFileSystem, canonicalText, MochiError } from '@mochi-maker/core';

it('walks the advertised command and operation list on dummy data', async () => {
  for (const { name } of Project.memory().describe()) {
    const p = Project.memory(undefined, { fs: new MemoryFileSystem() });
    const base = p.describe(name).examples[0]?.args ?? {};
    for (const args of [undefined, 'bad', null]) {
      await expect(p.run('Check', [{ name, args }], { dryRun: true }), name).rejects.toMatchObject({
        code: 'E_SCHEMA',
        command: name,
        at: 0,
      });
    }
    // Some commands have defaults or accept additional fields. Whichever the
    // schema permits, a dry run must not crash or commit anything.
    for (const args of [{}, { ...base, unexpectedField: 17 }]) {
      try {
        await p.run('Check', [{ name, args }], { dryRun: true });
      } catch (e) {
        expect(e, name).toBeInstanceOf(MochiError);
        expect((e as MochiError).code, name).not.toBe('E_INTERNAL');
      }
    }
    expect(p.revision, name).toBe(0);
  }
});

it('opens headless edits in the panel, undoes and redoes 60 times and returns to a bot', async () => {
  const fs = new MemoryFileSystem();
  const path = '資料🌸.mochi';
  const p = await Project.create(path, undefined, { fs });
  p.transact('start', (tx) => tx.part.create({ name: '腕🌸', exportId: 'PartA' }));
  await p.save();
  const e = new Editor();
  await e.openFiles(new Map(fs.files));
  expect(canonicalText(e.doc)).toBe(canonicalText(p.session.doc));
  for (let i = 0; i < 60; i++)
    e.session.run('object.rename', { target: '@part:PartA', name: '腕🌸' + i });
  const after = canonicalText(e.doc);
  e.session.stepHistory('undo', 60);
  expect(canonicalText(e.doc)).toBe(canonicalText(p.session.doc));
  e.session.stepHistory('redo', 60);
  expect(canonicalText(e.doc)).toBe(after);
  const files = await e.saveFiles();
  for (const [k, v] of files) await fs.writeBytes('別名🐾.mochi/' + k, v);
  const q = await Project.open('別名🐾.mochi', { fs });
  expect(canonicalText(q.session.doc)).toBe(after);
  for (const bytes of [new Uint8Array(), new TextEncoder().encode('{"format":')]) {
    const broken = new Map(files);
    broken.set('mochi-project.json', bytes);
    await expect(e.openFiles(broken)).rejects.toMatchObject({ code: 'E_PROJECT_FORMAT' });
    expect(canonicalText(e.doc)).toBe(after);
  }
});
