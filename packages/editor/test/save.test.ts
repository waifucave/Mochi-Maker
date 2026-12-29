import { expect, it, vi } from 'vitest';
import { DesktopFiles, type DesktopApi } from '../src/desktop.js';
import type { LiveLink } from '../src/livelink.js';
import { golden1 } from '../../export/test/golden.js';
import { Editor } from '../src/editor.js';

// The file host uses dialogs only for recovery, which needs a browser.
vi.mock('../src/dialogs.js', () => ({}));

it('saves a headless project without copying history or overwriting neighboring files', async () => {
  const editor = new Editor();
  const files = await editor.saveFiles();
  const mixed = new Map(files);
  mixed.set('.mochi-cache/history.jsonl', new Uint8Array([1]));
  mixed.set('notes.json', new Uint8Array([2]));
  await editor.openFiles(mixed, '絵🌸');
  expect(await editor.saveFiles()).toEqual(files);
});

function duringSave(change: (editor: Editor) => void) {
  const editor = new Editor();
  editor.session.run('part.create', { exportId: 'PartA' });
  const api = {
    onArtChanged() {},
    onSaveAndClose() {},
    async setDirty() {},
    async saveProject() {
      change(editor);
      return { dir: '花.mochi', name: '花' };
    },
  };
  const desktop = new DesktopFiles(editor, api as unknown as DesktopApi, {} as LiveLink);
  return { editor, desktop };
}

it('keeps edits made during Save As unsaved and stops a pending close', async () => {
  const { desktop } = duringSave((editor) => {
    editor.session.run('part.create', { exportId: 'PartB' });
  });
  const mayClose = await desktop.save(true);
  expect(desktop.dir).toBe('花.mochi');
  expect(desktop.dirty).toBe(true);
  expect(mayClose).toBe(false);
});

it('does not give a new project the previous save’s folder or name', async () => {
  const { editor, desktop } = duringSave((editor) => editor.newProject());
  const mayClose = await desktop.save();
  expect(desktop.dir).toBeNull();
  expect(editor.name).toBe('Untitled');
  expect(mayClose).toBe(false);
});

it('takes only one folder and write for a double press of Save', async () => {
  let writes = 0;
  const { desktop } = duringSave(() => writes++);
  await Promise.all([desktop.save(), desktop.save()]);
  expect(writes).toBe(1);
  expect(desktop.dirty).toBe(false);
});

it('does not send an autosave to a project opened during serialization', async () => {
  const { editor, desktop } = duringSave(() => {});
  const copied = vi.fn(async () => {});
  desktop.api.autosave = copied;
  const saving = desktop.autosaveNow();
  editor.newProject();
  await saving;
  expect(copied).not.toHaveBeenCalled();
});

it('does not send an empty motion export to the host or report a saved folder', async () => {
  const { desktop, editor } = duringSave(() => {});
  const g = await golden1();
  editor.openSession(g.session, g.assets, 'model');
  const write = vi.fn(async () => ({ dir: 'out' }));
  desktop.api.exportToFolder = write;
  const messages: string[] = [];
  editor.on('message', (m) => messages.push(m.text));
  await desktop.exportToFolder('motions');
  expect(write).not.toHaveBeenCalled();
  expect(messages).toEqual(['There are no motions to export.']);
});

it('reports a refused write, stops replacement and permits a later save', async () => {
  const { desktop, editor } = duringSave(() => {});
  const report = vi.spyOn(editor, 'report');
  const error = new Error('read-only folder');
  const save = desktop.api.saveProject;
  desktop.api.saveProject = async () => {
    throw error;
  };
  expect(await desktop.save()).toBe(false);
  expect(report).toHaveBeenCalledWith(error);
  expect(desktop.dir).toBeNull();
  expect(desktop.dirty).toBe(true);
  desktop.api.saveProject = save;
  expect(await desktop.save()).toBe(true);
  expect(desktop.dirty).toBe(false);
});
