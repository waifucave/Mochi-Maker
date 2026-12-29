import { afterEach, expect, it, vi } from 'vitest';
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
