import { expect, it } from 'vitest';
import { Editor } from '../src/editor.js';

it('saves a headless project without copying history or overwriting neighboring files', async () => {
  const editor = new Editor();
  const files = await editor.saveFiles();
  const mixed = new Map(files);
  mixed.set('.mochi-cache/history.jsonl', new Uint8Array([1]));
  mixed.set('notes.json', new Uint8Array([2]));
  await editor.openFiles(mixed, '絵🌸');
  expect(await editor.saveFiles()).toEqual(files);
});
