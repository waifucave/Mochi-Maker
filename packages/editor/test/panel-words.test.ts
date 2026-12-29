import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { panelText } from '../src/panel-text.js';
import { Editor } from '../src/editor.js';
import { Keymap } from '../src/keymap.js';
import type { SettingsStore } from '../src/settings.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('shows Japanese action names in the panel without changing shortcuts or command IDs', () => {
  vi.stubGlobal('window', { mochiPanel: {} });
  vi.stubGlobal('navigator', { language: 'ja-JP', platform: 'Linux' });
  const action = {
    id: 'file.save',
    label: 'File › Save',
    category: 'Menus' as const,
    keys: ['Ctrl+S'],
    run: vi.fn(),
  };
  const make = () => {
    const keymap = new Keymap({} as SettingsStore);
    keymap.register([action]);
    return keymap;
  };
  const panel = make();
  expect(panel.get('file.save')?.label).toBe('ファイル › 保存');
  expect(panel.keysOf('file.save')).toEqual(['Ctrl+S']);
  panel.run('file.save');
  expect(action.run).toHaveBeenCalledOnce();
  vi.stubGlobal('navigator', { language: 'en-US', platform: 'Linux' });
  expect(make().get('file.save')?.label).toBe('File › Save');
  vi.stubGlobal('navigator', { language: 'ja-JP', platform: 'Linux' });
  vi.stubGlobal('window', {});
  expect(make().get('file.save')?.label).toBe('File › Save');
});

it('names only a new unnamed project in Japanese and preserves a saved English name', async () => {
  vi.stubGlobal('window', { mochiPanel: {} });
  vi.stubGlobal('navigator', { language: 'ja-JP', platform: 'Linux' });
  const e = new Editor();
  expect(e.name).toBe('無題');
  const files = await e.saveFiles();
  await e.openFiles(files, 'Untitled');
  expect(e.name).toBe('Untitled');
  e.newProject();
  expect(e.name).toBe('無題');
});

it('translates empty palettes and their prompts without changing unknown text', () => {
  vi.stubGlobal('window', { mochiPanel: {} });
  vi.stubGlobal('navigator', { language: 'ja-JP', platform: 'Linux' });
  for (const label of [
    'Empty. Open a project, or import art.',
    'No re-import yet.',
    'Nothing drawn yet.',
    'Nothing logged yet.',
    'Pick a motion in the Scene palette.',
    'No preview builds yet.',
  ]) {
    expect(panelText(label)).toMatch(/[ぁ-んァ-ン一-龠]/);
  }
  expect(panelText('blue bird')).toBe('blue bird');
});

it('translates controls in the command, motion, model and physics dialogs', () => {
  vi.stubGlobal('window', { mochiPanel: {} });
  vi.stubGlobal('navigator', { language: 'ja-JP', platform: 'Linux' });
  for (const word of [
    'Dry run',
    'Paste Keyframes to Selected Rows',
    'Import WAV…',
    'Add group',
    'Adjust Spacing',
    'New Parameter',
    'Frame rate',
    'New Template',
    'Create token',
    'Find',
    'Parent deformer',
  ]) {
    expect(panelText(word), word).toMatch(/[ぁ-んァ-ン一-龠]/);
  }
  expect(panelText('ParamAngleX')).toBe('ParamAngleX');
});

it('translates each built-in static command label including its parent menus', () => {
  vi.stubGlobal('window', { mochiPanel: {} });
  vi.stubGlobal('navigator', { language: 'ja-JP' });
  const src = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  const labels = [...src.matchAll(/label: '([^']+)'/g)];
  expect(labels.length).toBeGreaterThan(100);
  for (const [, label] of labels)
    for (const word of label!.split(' › ')) expect(panelText(word), word).not.toBe(word);
});

it('translates the tool hint at each edit level', () => {
  vi.stubGlobal('window', { mochiPanel: {} });
  vi.stubGlobal('navigator', { language: 'ja-JP' });
  expect(panelText('Arrow')).toBe('矢印');
  for (const label of [
    'Level 1: drag single points.',
    'Level 2: drag the Bézier control points (round: corners, rings: handles) or the grid points.',
    'Level 3: drag the box around the whole object.',
  ])
    expect(panelText(label)).toContain('レベル');
});

it('uses the host panel language even if the browser has a different one', () => {
  vi.stubGlobal('navigator', { language: 'en-US' });
  vi.stubGlobal('window', { mochiPanel: { language: 'ja-JP' } });
  expect(panelText('Save')).toBe('保存');
  vi.stubGlobal('navigator', { language: 'ja-JP' });
  vi.stubGlobal('window', { mochiPanel: { language: 'en-US' } });
  expect(panelText('Save')).toBe('Save');
  vi.stubGlobal('window', { mochiPanel: { language: ' ' } });
  expect(panelText('Save')).toBe('保存');
});

it('translates bridge controls and status labels in a Japanese panel', () => {
  vi.stubGlobal('navigator', { language: 'en-US' });
  vi.stubGlobal('window', { mochiPanel: { language: 'ja' } });
  for (const label of [
    'Pause agents',
    'Resume agents',
    'Agents are paused.',
    'Agents may edit.',
    'idle',
    'Connected agents',
    'Tokens',
    'Bridge',
    'never used',
    'Connecting…',
    'Not connected. Agents cannot reach this editor.',
  ]) {
    expect(panelText(label), label).toMatch(/[ぁ-んァ-ン一-龠]/);
  }
});

it('explains ignored recovery in the host language and names the conflicting file', async () => {
  vi.stubGlobal('window', { mochiPanel: { language: 'ja-JP' } });
  const editor = new Editor(),
    files = await editor.saveFiles(),
    enc = new TextEncoder();
  const { sha256Hex } = await import('@mochi-maker/core');
  const message = vi.fn();
  const text = '{"parts":[]} ';
  files.set(
    '.mochi-save.json',
    enc.encode(
      JSON.stringify({
        version: 1,
        files: [
          { path: 'parts.json', oldHash: null, newHash: await sha256Hex(enc.encode(text)), text },
        ],
      }),
    ),
  );
  await editor.openFiles(files, 'Save', message);
  expect(message).toHaveBeenCalledWith(expect.stringMatching(/parts.json.*変更.*別のフォルダー/));
  expect(editor.name).toBe('Save');
});
