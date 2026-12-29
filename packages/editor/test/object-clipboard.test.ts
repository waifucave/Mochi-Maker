import { afterEach, expect, it, vi } from 'vitest';
import { FRAGMENT_FORMAT } from '@mochi-maker/core';
import { ObjectClipboard } from '../src/clipboard.js';
import { Editor } from '../src/editor.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('rejects incomplete or unrelated clipboard text instead of pasting a stale copy', async () => {
  const editor = new Editor();
  const clipboard = new ObjectClipboard(editor);
  clipboard.fragment = { format: FRAGMENT_FORMAT, version: 1, objects: [], roots: [], refs: {} };
  const paste = vi.spyOn(editor, 'runItems');
  const errors: string[] = [];
  editor.on('message', (m) => {
    if (m.level === 'error') errors.push(m.text);
  });
  for (const text of [JSON.stringify({ format: FRAGMENT_FORMAT }), '花🌸'.repeat(50000), '{}']) {
    vi.stubGlobal('navigator', { clipboard: { readText: async () => text } });
    await clipboard.paste();
    expect(paste).not.toHaveBeenCalled();
  }
  expect(errors).toHaveLength(3);
  expect(editor.session.revision).toBe(0);
});

it('does not cut matching objects from a newly opened project', async () => {
  const editor = new Editor();
  const clipboard = new ObjectClipboard(editor);
  const make = () =>
    editor.session.run('deformer.createRotation', {
      exportId: 'Rotation_A',
      origin: { x: 0, y: 0 },
    });
  editor.select(make().uid);
  vi.stubGlobal('navigator', {
    clipboard: {
      writeText: async () => {
        editor.newProject();
        make();
      },
    },
  });
  await clipboard.cut();
  expect(editor.view.ofKind('rotation')).toHaveLength(1);
});

it('does not paste into a new project while waiting for the clipboard', async () => {
  const editor = new Editor();
  const clipboard = new ObjectClipboard(editor);
  const paste = vi.spyOn(editor, 'runItems');
  vi.stubGlobal('navigator', {
    clipboard: {
      readText: async () => {
        editor.newProject();
        return JSON.stringify({
          format: FRAGMENT_FORMAT,
          version: 1,
          objects: [],
          roots: [],
          refs: {},
        });
      },
    },
  });
  await clipboard.paste();
  expect(paste).not.toHaveBeenCalled();
});

it('pastes the local copy after a refused write even when reading works', async () => {
  const editor = new Editor();
  const clipboard = new ObjectClipboard(editor);
  const a = editor.session.run('deformer.createRotation', {
    exportId: 'Rotation_A',
    origin: { x: 0, y: 0 },
  });
  editor.select(a.uid);
  const writeText = vi.fn(async () => {});
  writeText.mockRejectedValueOnce(new Error('unavailable'));
  vi.stubGlobal('navigator', { clipboard: { writeText, readText: async () => 'old text' } });
  await clipboard.copy();
  await clipboard.paste();
  expect(editor.view.ofKind('rotation')).toHaveLength(2);
  // A subsequent successful copy should use the readable clipboard again.
  editor.select(a.uid);
  await clipboard.copy();
  await clipboard.paste();
  expect(editor.view.ofKind('rotation')).toHaveLength(2);
});
