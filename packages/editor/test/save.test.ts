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
    async autosave() {},
    async clearAutosave() {},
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
  const clear = vi.fn(async () => {});
  desktop.api.clearAutosave = clear;
  const previous = desktop.key;
  const mayClose = await desktop.save(true);
  expect(clear).toHaveBeenCalledWith(previous);
  expect(clear).not.toHaveBeenCalledWith(desktop.key);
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

it.each(['host', 'native'])(
  'keeps recovery running during the %s folder question',
  async (kind) => {
    const { desktop, editor } = duringSave(() => {});
    let cancel!: () => void;
    let asked!: () => void;
    const question = new Promise<void>((resolve) => (asked = resolve));
    const pick = async () => {
      asked();
      return new Promise<null>((resolve) => (cancel = () => resolve(null)));
    };
    if (kind === 'host') desktop.api.pickFolder = pick;
    else desktop.api.saveProject = pick;
    const saved = desktop.save();
    await question;
    editor.session.run('part.create', { exportId: 'PartB' });
    const copy = vi.fn<DesktopApi['autosave']>(async () => {});
    desktop.api.autosave = copy;
    try {
      expect(await desktop.autosaveNow()).toBe(true);
      const reopened = new Editor();
      await reopened.openFiles(new Map(copy.mock.calls[0]![3]));
      expect(reopened.view.ofKind('part').map((p) => p.exportId)).toEqual(['PartA', 'PartB']);
    } finally {
      cancel();
      await saved;
    }
    expect(desktop.dirty).toBe(true);
  },
);

it('joins the pending save when closing or replacing the same project', async () => {
  const { desktop } = duringSave(() => {});
  let finish!: () => void;
  let writing!: () => void;
  const started = new Promise<void>((resolve) => (writing = resolve));
  const pending = new Promise<void>((resolve) => (finish = resolve));
  const write = vi.fn(async () => {
    writing();
    await pending;
    return { dir: '花.mochi', name: '花' };
  });
  desktop.api.saveProject = write;
  const first = desktop.save();
  await started;
  const closing = desktop.save();
  finish();
  expect(await Promise.all([first, closing])).toEqual([true, true]);
  expect(write).toHaveBeenCalledTimes(1);
});

it('names the folder and warns that edits during the write still need a save', async () => {
  const { desktop, editor } = duringSave((e) => {
    e.session.run('part.create', { exportId: 'PartB' });
  });
  const messages: string[] = [];
  editor.on('message', (m) => messages.push(m.text));
  expect(await desktop.save()).toBe(false);
  expect(messages.at(-1)).toMatch(/花.mochi.*newer.*unsaved/i);
  expect(desktop.dirty).toBe(true);
});

it('names the export folder in a Japanese panel receipt', async () => {
  vi.stubGlobal('window', { mochiPanel: {} });
  vi.stubGlobal('navigator', { language: 'ja-JP' });
  try {
    const { editor, desktop } = duringSave(() => {});
    const g = await golden1();
    editor.openSession(g.session, g.assets, 'art');
    desktop.api.exportToFolder = async () => ({ dir: 'output/絵🌸' });
    const messages: string[] = [];
    editor.on('message', (m) => messages.push(m.text));
    await desktop.exportToFolder();
    expect(messages.at(-1)).toMatch(/ファイル.*output\/絵🌸.*書き出しました/);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('recovers the edit made during Save and retires only older copies after writing it', async () => {
  const { desktop, editor } = duringSave((e) =>
    e.session.run('part.create', { exportId: 'PartC' }),
  );
  const copies = new Map<string, [string, Uint8Array][]>();
  const first = desktop.key;
  desktop.api.autosave = async (key, _name, _dir, files) => {
    copies.set(key, files);
  };
  desktop.api.clearAutosave = async (key) => {
    expect(copies.size).toBe(2);
    copies.delete(key);
  };
  await desktop.autosaveNow();
  editor.session.run('part.create', { exportId: 'PartB' });
  expect(await desktop.save()).toBe(false);
  expect(copies.has(first)).toBe(false);
  expect(copies.size).toBe(1);
  const reopened = new Editor();
  await reopened.openFiles(new Map(copies.get(desktop.key)));
  expect(reopened.view.ofKind('part').map((part) => part.exportId)).toEqual([
    'PartA',
    'PartB',
    'PartC',
  ]);
  expect(desktop.dirty).toBe(true);
});

it('opens a first save interrupted before the manifest was installed and excludes the journal on export', async () => {
  const { sha256Hex } = await import('@mochi-maker/core');
  const source = new Editor();
  source.session.run('part.create', { exportId: 'PartFirst' });
  const expected = await source.saveFiles();
  const files = await Promise.all(
    [...expected].map(async ([path, bytes]) => ({
      path,
      oldHash: null,
      newHash: await sha256Hex(bytes),
      text: new TextDecoder().decode(bytes),
    })),
  );
  const marker = new TextEncoder().encode(JSON.stringify({ version: 1, files }));
  const editor = new Editor();
  await editor.openFiles(new Map([['春.mochi/.mochi-save.json', marker]]));
  expect(await editor.saveFiles()).toEqual(expected);
  const later = await new Editor().saveFiles();
  const messages: string[] = [];
  editor.on('message', (m) => messages.push(m.text));
  later.set('.mochi-save.json', marker);
  await editor.openFiles(later);
  expect(messages.join(' ')).toMatch(/changed/);
  expect(await editor.saveFiles()).toEqual(await new Editor().saveFiles());
});

it('passes the opening revision to each desktop save and keeps edits on a disk conflict', async () => {
  const { desktop, editor } = duringSave(() => {});
  const files = [...(await editor.saveFiles())];
  desktop.api.openProject = async () => ({ dir: 'A', name: 'A', files, diskRevision: 'opened' });
  await desktop.open();
  const expected: (string | undefined)[] = [];
  desktop.api.saveProject = async (_dir, _name, _files, _key, revision) => {
    expected.push(revision);
    if (revision === 'saved') throw new Error('changed since it was opened here');
    return { dir: 'A', name: 'A', diskRevision: 'saved' };
  };
  editor.session.run('part.create', { exportId: 'PartFirst' });
  expect(await desktop.save()).toBe(true);
  editor.session.run('part.create', { exportId: 'PartSecond' });
  expect(await desktop.save()).toBe(false);
  expect(desktop.dirty).toBe(true);
  expect(await desktop.save(true)).toBe(true);
  expect(expected).toEqual(['opened', 'saved', undefined]);
});
