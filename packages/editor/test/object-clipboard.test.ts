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
