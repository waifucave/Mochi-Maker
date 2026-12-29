/**
 * The editor inside another app's panel (host-panel.ts): the model keeps clear of whatever is open at every width, a
 * dragged parameter shows its effect beside its card, and the folder a project is saved to belongs to that project.
 * Headless Chromium through Playwright; skipped where Chromium is missing, except in CI's render job.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import {
  buildEditor,
  folderFiles,
  launch,
  openGolden,
  serve,
  type Browser,
  type Page,
} from './harness.js';

const SAMPLE = fileURLToPath(new URL('../../../samples/mochi', import.meta.url));
const required = process.env.MOCHI_MAKER_REQUIRE_RENDER === '1';
let browser: Browser | null = null;
let server: Server | undefined;
let url = '';

beforeAll(async () => {
  browser = await launch();
  if (!browser) {
    if (required)
      throw new Error('Chromium is required (MOCHI_MAKER_REQUIRE_RENDER=1) but missing.');
    return;
  }
  const s = await serve(await buildEditor());
  server = s.server;
  url = s.url;
}, 120_000);

afterAll(async () => {
  await browser?.close();
  server?.close();
});

/** The editor in a page as wide as a panel, with a host that keeps files in memory. */
async function open(
  width: number,
  options: {
    height?: number;
    home?: boolean;
    locale?: string;
    hostLanguage?: string;
    colorScheme?: 'light' | 'dark';
  } = {},
): Promise<Page> {
  const p = await browser!.newPage({
    viewport: { width, height: options.height ?? 760 },
    locale: options.locale,
    colorScheme: options.colorScheme,
  });
  await p.addInitScript((language?: string) => {
    const saves: { dir: string | null; name: string }[] = [];
    const none = async () => null;
    Object.assign(window, {
      saves,
      mochiPanel: { language },
      mochiDesktop: {
        info: async () => ({ version: '0', platform: 'test', autosaveFolder: '', keep: 5 }),
        openProject: none,
        pickArt: none,
        pickPhysics: none,
        pickModel: none,
        exportToFolder: none,
        recent: async () => ['Kitsune'],
        recovery: async () => [],
        autosave: none,
        clearAutosave: none,
        watchArt: async () => false,
        unwatchArt: async () => true,
        setDirty: none,
        closeWindow: none,
        onArtChanged() {},
        onSaveAndClose() {},
        bridge: async () => ({ error: 'none' }),
        saveProject: async (dir: string | null, name: string) => {
          saves.push({ dir, name });
          return { dir: dir ?? 'Picked', name };
        },
      },
    });
  }, options.hostLanguage);
  await p.goto(options.home ? url : `${url}?nohome`);
  await p.waitForFunction(() => window.mochi !== undefined);
  // Embedded panels take their appearance from the host, not the browser preference.
  if (options.colorScheme)
    await p.evaluate((theme) => {
      document.documentElement.dataset.appearance = theme;
    }, options.colorScheme);
  return p;
}

async function importSample(p: Page): Promise<void> {
  const files = Object.entries(await folderFiles(SAMPLE)).map(
    ([k, v]) => [k, Buffer.from(v).toString('base64')] as const,
  );
  await p.evaluate(async (list) => {
    await window.mochiEditor.editor.importModel(
      new Map(list.map(([k, v]) => [k, Uint8Array.from(atob(v), (c) => c.charCodeAt(0))])),
    );
    await window.mochiEditor.viewport.idle();
  }, files);
}

/** The drawn model's box, and those of the cards and dialogs over the canvas, in page pixels. */
const boxes = (p: Page) =>
  p.evaluate(() => {
    const { viewport, editor } = window.mochiEditor;
    const at = viewport.canvas.getBoundingClientRect();
    const model = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const m of editor.view.ofKind('artMesh'))
      for (const [x, y] of viewport.meshScreen(m.uid) ?? []) {
        model.x0 = Math.min(model.x0, at.left + x);
        model.x1 = Math.max(model.x1, at.left + x);
        model.y0 = Math.min(model.y0, at.top + y);
        model.y1 = Math.max(model.y1, at.top + y);
      }
    const over = [...document.querySelectorAll('.card, .dialog.modeless')].map((el) => {
      const r = el.getBoundingClientRect();
      return { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom };
    });
    return { model, over };
  });

/** Whether the model is on the page, whole, with nothing over it. */
async function clear(p: Page): Promise<boolean> {
  const { model: m, over } = await boxes(p);
  const { width, height } = p.viewportSize()!;
  return (
    m.x1 - m.x0 > 60 &&
    m.x0 >= 0 &&
    m.y0 >= 0 &&
    m.x1 <= width &&
    m.y1 <= height &&
    over.every((o) => o.x1 <= m.x0 || o.x0 >= m.x1 || o.y1 <= m.y0 || o.y0 >= m.y1)
  );
}
const poll = <T>(fn: () => T | Promise<T>) => expect.poll(fn, { timeout: 30_000 });
const dirOf = (p: Page) => p.evaluate(() => window.mochiEditor.desktop!.dir);

describe('the panel layout', () => {
  for (const width of [280, 460, 860])
    it(`keeps the model clear of what is open at ${width}`, async (t) => {
      if (!browser) return t.skip();
      const p = await open(width);
      await importSample(p);
      await poll(() => clear(p)).toBe(true);
      for (const palette of ['parameter', 'parts', 'inspector', 'log']) {
        await p.evaluate((id) => window.mochiEditor.dock.show(id), palette);
        await p.waitForSelector(`[data-palette="${palette}"]`);
        await poll(() => clear(p)).toBe(true);
      }
      await p.evaluate(() => window.mochiEditor.keymap.run('model.physics'));
      await p.waitForSelector('.dialog.modeless');
      await poll(() => clear(p)).toBe(true);
      await p.close();
    }, 90_000);

  for (const locale of ['en-US', 'ja-JP'])
    for (const colorScheme of ['light', 'dark'] as const) {
      it(`shows ${locale} file and export actions in ${colorScheme} without translating the project name`, async (t) => {
        if (!browser) return t.skip();
        const p = await open(460, {
          home: true,
          locale: locale === 'ja-JP' ? 'en-US' : 'ja-JP',
          hostLanguage: locale,
          colorScheme,
        });
        const ja = locale === 'ja-JP';
        const picture = async (name: string) => {
          expect(
            await p.evaluate(() =>
              getComputedStyle(document.documentElement).getPropertyValue('--q-ground').trim(),
            ),
          ).toBe(colorScheme === 'dark' ? '#191919' : '#f5f5f5');
          if (process.env.MOCHI_PANEL_PICTURES)
            await p.screenshot({
              path: `${process.env.MOCHI_PANEL_PICTURES}/panel-${locale}-${colorScheme}-${name}.png`,
            });
        };
        expect(await p.getByTestId('home-new').textContent()).toBe(ja ? '新規モデル' : 'New model');
        await picture('home');
        const clipped = () =>
          p.evaluate(() =>
            [
              ...document.querySelectorAll<HTMLElement>(
                '.panel-menu .label, .bar .values > span:last-child',
              ),
            ]
              .filter(
                (el) =>
                  el.clientWidth > 0 &&
                  (el.scrollWidth > el.clientWidth + 1 ||
                    el.getBoundingClientRect().height >
                      el.parentElement!.getBoundingClientRect().height + 1),
              )
              .map((el) => el.textContent),
          );
        expect(await clipped()).toEqual([]);
        await p.getByTestId('home-new').click();
        await p.evaluate(() => {
          const e = window.mochiEditor.editor;
          e.name = 'Save';
          e.emit('project', undefined);
        });
        expect(await p.getByTestId('project-name').textContent()).toBe('Save');
        await p.getByTestId('project-name').click();
        expect(await p.getByTestId('menu-file.save').textContent()).toContain(ja ? '保存' : 'Save');
        await picture('file');
        expect(await clipped()).toEqual([]);
        await p.keyboard.press('Escape');
        await p.getByTestId('share').click();
        expect(await p.getByTestId('menu-file.exportMotion').textContent()).toContain(
          ja ? 'モーションファイルを書き出す' : 'Export Motion Files',
        );
        await picture('export');
        expect(await clipped()).toEqual([]);
        await p.keyboard.press('Escape');
        await p.getByTestId('more').click();
        await picture('more');
        expect(await clipped()).toEqual([]);
        await p.keyboard.press('Escape');
        await p.setViewportSize({ width: 1000, height: 720 });
        await p.waitForFunction(
          () =>
            window.mochiEditor.dock.isShown('parameter') ||
            document.querySelector('.cards:not(.narrow)') !== null,
        );
        await p.evaluate(() => {
          window.mochiEditor.dock.show('parts');
          window.mochiEditor.dock.show('parameter');
        });
        await p.waitForSelector('[data-palette="parameter"]');
        expect(await p.locator('.parameter input.search').getAttribute('placeholder')).toBe(
          ja ? 'パラメータ検索' : 'Find a parameter',
        );
        expect(await p.locator('[data-palette="parts"] .empty').textContent()).toContain(
          ja ? '原画を読み込んでください' : 'Open a project',
        );
        await picture('cards');
        await p.close();
      });
    }

  it('displays a supplied menu name literally even if it matches a command', async (t) => {
    if (!browser) return t.skip();
    const p = await open(460, { hostLanguage: 'ja-JP', locale: 'en-US' });
    await p.evaluate(() => {
      // This label has already been resolved by the command or document supplying it.
      window.mochiEditor.keymap.get('file.save')!.label = 'Save';
    });
    await p.getByTestId('project-name').click();
    expect(await p.getByTestId('menu-file.save').locator('.label').textContent()).toBe('Save');
    await p.keyboard.press('Escape');
    await p.getByTestId('more').click();
    expect(await p.getByTestId('panel-animate').textContent()).toBe('アニメーションを作る');
    await p.close();
  });

  it('pauses and resumes a named agent in the host language', async (t) => {
    if (!browser) return t.skip();
    const p = await open(960, { hostLanguage: 'ja-JP', locale: 'en-US' });
    await p.evaluate(() => {
      const { host, access } = window.mochiEditor;
      host.clients = [
        { id: 'one', name: 'Save', scopes: ['read', 'edit'], connectedAt: Date.now() },
      ];
      host.current = { client: 'Save', label: 'Open' };
      access.renderBand();
    });
    expect(await p.getByTestId('band-doing').textContent()).toBe('Save が「Open」を実行中');
    const pause = p.getByTestId('pause-agents');
    expect(await pause.textContent()).toBe('エージェントを一時停止');
    for (const width of [960, 380]) {
      await p.setViewportSize({ width, height: 700 });
      await p.evaluate((width) => {
        document.documentElement.dataset.appearance = width === 380 ? 'dark' : 'light';
      }, width);
      if (process.env.MOCHI_PANEL_PICTURES)
        await p.screenshot({
          path: `${process.env.MOCHI_PANEL_PICTURES}/panel-ja-JP-agents-${width}.png`,
        });
      const clearance = await p.evaluate(() => {
        const band = document.querySelector<HTMLElement>('.band')!;
        const controls = [...document.querySelectorAll('.top button')];
        return (
          band.getBoundingClientRect().top -
          Math.max(...controls.map((el) => el.getBoundingClientRect().bottom))
        );
      });
      expect(clearance).toBeGreaterThanOrEqual(0);
    }
    await pause.click({ timeout: 3000 });
    expect(await pause.textContent()).toBe('エージェントを再開');
    expect(await p.getByTestId('band-lease').textContent()).toBe('エージェントは一時停止中です。');
    if (process.env.MOCHI_PANEL_PICTURES)
      await p.screenshot({ path: `${process.env.MOCHI_PANEL_PICTURES}/panel-ja-JP-agents.png` });
    await pause.click({ timeout: 3000 });
    await p.close();
  });

  it('opens every panel palette by its stable identifier under Japanese labels', async (t) => {
    if (!browser) return t.skip();
    const p = await open(460, { locale: 'ja-JP', colorScheme: 'dark' });
    for (const id of [
      'parts',
      'deformer',
      'drawOrder',
      'parameter',
      'expression',
      'inspector',
      'toolDetails',
      'timeline',
      'scene',
      'template',
      'art',
      'preview',
      'project',
      'history',
      'validation',
      'log',
    ]) {
      await p.evaluate((id) => window.mochiEditor.dock.show(id), id);
      await p.waitForSelector(`[data-palette="${id}"]`);
      const tab = p.locator('.card [role="tab"][aria-selected="true"]');
      if (id === 'toolDetails') {
        const tool = await p.locator('[data-palette="toolDetails"]').textContent();
        expect(tool).toContain('矢印');
        expect(tool).toContain('レベル2');
      }
      expect(await tab.textContent(), id).toMatch(/[ぁ-んァ-ン一-龠]/);
      if (process.env.MOCHI_PANEL_PICTURES) {
        await p.screenshot({
          path: `${process.env.MOCHI_PANEL_PICTURES}/panel-ja-JP-palette-${id}.png`,
        });
      }
    }
    await p.close();
  }, 60000);

  it('keeps Remove within the expression card and all physics fields within the side card', async (t) => {
    if (!browser) return t.skip();
    const p = await open(1280);
    await openGolden(p, 'golden-11-animation');
    await p.getByTestId('card-values').click();
    await p.locator('[data-tab="expression"]').click();
    await p.locator('[data-expression="smile"]').click();
    const remove = p.locator('.expressions [title="Remove"]');
    expect(await remove.count()).toBe(3);
    expect(
      await remove.evaluateAll((buttons) =>
        buttons.every(
          (b) =>
            b.getBoundingClientRect().right <=
            b.closest('.card-body')!.getBoundingClientRect().right,
        ),
      ),
    ).toBe(true);
    await remove.first().click();
    await poll(() => remove.count()).toBe(2);
    await p.evaluate(() => window.mochiEditor.physics.open());
    await poll(() => p.locator('.physics-edit').count()).toBe(1);
    expect(await p.locator('.dialog-body').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(
      true,
    );
    await p.close();
  }, 90_000);

  it('has one card open in a narrow panel, one at each side in a wide one', async (t) => {
    if (!browser) return t.skip();
    const p = await open(460);
    const both = async () => {
      await p.evaluate(() => {
        window.mochiEditor.dock.show('parts');
        window.mochiEditor.dock.show('parameter');
      });
      return p.locator('.card').count();
    };
    expect(await both()).toBe(1);
    await p.setViewportSize({ width: 860, height: 760 });
    await poll(both).toBe(2);
    await p.setViewportSize({ width: 460, height: 760 });
    await poll(() => p.locator('.card').count()).toBe(1);
    expect(await p.locator('[data-palette="parameter"]').count()).toBe(1);
    await p.close();
  });

  it('turns the head as Angle Z is dragged, with the model in view', async (t) => {
    if (!browser) return t.skip();
    const p = await open(460);
    await importSample(p);
    const tilt = () =>
      p.evaluate(() => {
        const { viewport, editor } = window.mochiEditor;
        const eye = (id: string) => {
          const m = editor.view.ofKind('artMesh').find((x) => x.exportId === id)!;
          const pts = viewport.meshScreen(m.uid)!;
          return [0, 1].map((k) => pts.reduce((s, q) => s + q[k]!, 0) / pts.length);
        };
        const [r, l] = [eye('ArtMesh_Eye_R'), eye('ArtMesh_Eye_L')];
        return (Math.atan2(l[1]! - r[1]!, l[0]! - r[0]!) * 180) / Math.PI;
      });
    // The model's idle motion doesn't play over the pose.
    const rest = await tilt();
    await p.waitForTimeout(700);
    expect(await tilt()).toBeCloseTo(rest, 3);
    await p.getByTestId('card-values').click();
    const rail = (await p.locator('.param[data-param="ParamAngleZ"] input.range').boundingBox())!;
    const y = rail.y + rail.height / 2;
    await p.mouse.move(rail.x + rail.width / 2, y);
    await p.mouse.down();
    await p.mouse.move(rail.x + rail.width - 8, y, { steps: 6 });
    await poll(async () => (await tilt()) - rest).toBeGreaterThan(8);
    expect(await clear(p)).toBe(true);
    await p.mouse.up();
    await p.close();
  }, 60_000);

  it('shows nothing over the model once nothing is picked, and still takes the pointer', async (t) => {
    if (!browser) return t.skip();
    const p = await open(460);
    await importSample(p);
    const pick = (id: string | null) =>
      p.evaluate((id) => {
        const { editor, viewport } = window.mochiEditor;
        const m = editor.view.ofKind('artMesh').find((x) => x.exportId === id);
        editor.select(m?.uid ?? null, []);
        return getComputedStyle(viewport.overlay).opacity;
      }, id);
    expect(await pick('ArtMesh_Hair_front')).toBe('1');
    expect(await pick(null)).toBe('0');
    const { model } = await boxes(p);
    await p.mouse.click((model.x0 + model.x1) / 2, model.y1 - 20);
    await poll(() => p.evaluate(() => window.mochiEditor.editor.selection.uids.length)).toBe(1);
    await p.close();
  });

  it('leaves the view alone once the person has zoomed', async (t) => {
    if (!browser) return t.skip();
    const p = await open(860);
    await importSample(p);
    await poll(() => clear(p)).toBe(true);
    const view = () =>
      p.evaluate(() => {
        const { zoom, x, y } = window.mochiEditor.viewport.view.viewTransform;
        return [zoom, x, y];
      });
    await p.evaluate(() => window.mochiEditor.viewport.zoomAt(400, 300, 2));
    const zoomed = await view();
    await p.evaluate(() => window.mochiEditor.dock.show('parameter'));
    await p.waitForSelector('.card');
    expect(await view()).toEqual(zoomed);
    await p.evaluate(() => window.mochiEditor.keymap.run('view.fit'));
    await poll(() => clear(p)).toBe(true);
    await p.close();
  });

  it('opens the timeline on a motion to animate, and Done and Cancel to edit a mesh', async (t) => {
    if (!browser) return t.skip();
    const p = await open(460);
    await importSample(p);
    await p.getByTestId('more').click();
    await p.getByTestId('panel-animate').click();
    await poll(() => p.getByTestId('timeline-readout').textContent()).toContain('/ 3 s');
    await poll(() => clear(p)).toBe(true);
    await p.getByTestId('card-close-timeline').click();
    await p.getByTestId('more').click();
    await p.getByTestId('panel-animate').click();
    await p.evaluate(() => {
      const { editor, keymap } = window.mochiEditor;
      editor.select(editor.view.ofKind('artMesh')[0]!.uid);
      keymap.run('mesh.toggle');
    });
    await p.getByTestId('mesh-done').click();
    await poll(() => p.getByTestId('mesh-done').count()).toBe(0);
    expect(await p.evaluate(() => window.mochiEditor.editor.meshEdit)).toBeNull();
    await p.close();
  }, 60_000);

  it('keeps Home open for an invalid canvas width and accepts the correction', async (t) => {
    if (!browser) return t.skip();
    const p = await open(460, { home: true });
    const width = p.getByTestId('home-width');
    await width.fill('-1');
    await p.getByTestId('home-new').click();
    expect(await width.isVisible()).toBe(true);
    await width.fill('640');
    await p.getByTestId('home-new').press('Enter');
    await poll(() => p.evaluate(() => window.mochiEditor.editor.view.project().canvas.width)).toBe(
      640,
    );
    await p.close();
  });

  it('fits Home into a low, narrow panel, with the projects on the disk', async (t) => {
    if (!browser) return t.skip();
    const p = await open(320, { height: 380, home: true });
    await poll(() => p.getByTestId('home-recent').allTextContents()).toEqual(['Kitsune']);
    const box = (await p.getByTestId('home').boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    expect(box.y + box.height).toBeLessThanOrEqual(380);
    expect(await p.getByTestId('home').textContent()).not.toContain('browser');
    await p.close();
  });

  it('keeps Home where it is when the projects on the disk arrive', async (t) => {
    if (!browser) return t.skip();
    const p = await open(460, { home: true });
    await p.evaluate(() => {
      const w = window as unknown as {
        mochiDesktop: { recent(): Promise<string[]> };
        arrive(): void;
      };
      w.mochiDesktop.recent = () => new Promise((done) => (w.arrive = () => done(['One', 'Two'])));
      window.mochiEditor.keymap.run('file.new');
    });
    const before = await p.getByTestId('home-new').boundingBox();
    await p.evaluate(() => (window as unknown as { arrive(): void }).arrive());
    await poll(() => p.getByTestId('home-recent').count()).toBe(2);
    expect(await p.getByTestId('home-new').boundingBox()).toEqual(before);
    await p.close();
  });

  it('asks before unsaved changes make way for another project', async (t) => {
    if (!browser) return t.skip();
    const p = await open(460, { home: true });
    const change = (id: string) =>
      p.evaluate(
        (id) =>
          void window.mochiEditor.editor.transact('Mark', [
            { name: 'param.create', args: { exportId: id, min: 0, max: 1 } },
          ]),
        id,
      );
    const parameters = () =>
      p.evaluate(() => window.mochiEditor.editor.view.ofKind('parameter').map((x) => x.exportId));
    const newModel = async () => {
      await p.evaluate(() => window.mochiEditor.keymap.run('file.new'));
      await p.getByTestId('home-new').click();
    };
    const saves = () =>
      p.evaluate(() => (window as unknown as { saves: { dir: string | null }[] }).saves.length);
    // Nothing to lose: nothing is asked.
    await p.getByTestId('home-new').click();
    expect(await p.getByTestId('keep-changes').count()).toBe(0);
    await change('ParamOne');
    await newModel();
    await p.getByTestId('keep-stay').click();
    expect(await parameters()).toEqual(['ParamOne']);
    // Saved first, then the new one.
    await newModel();
    await p.getByTestId('keep-save').click();
    await poll(parameters).toEqual([]);
    expect(await saves()).toBe(1);
    // Let go.
    await change('ParamTwo');
    await newModel();
    await p.getByTestId('keep-drop').click();
    await poll(parameters).toEqual([]);
    expect(await saves()).toBe(1);
    await p.close();
  }, 60_000);

  it('saves a new or imported model to a folder of its own', async (t) => {
    if (!browser) return t.skip();
    const p = await open(460, { home: true });
    const held = () => p.evaluate(() => void (window.mochiEditor.desktop!.dir = 'Before'));
    await held();
    await p.getByTestId('home-new').click();
    expect(await dirOf(p)).toBeNull();
    await p.evaluate(() => window.mochiEditor.desktop!.save());
    expect(await p.evaluate(() => (window as unknown as { saves: unknown[] }).saves)).toEqual([
      { dir: null, name: 'Untitled' },
    ]);
    // Saved: the next save goes to the same folder.
    expect(await dirOf(p)).toBe('Picked');
    await p.evaluate(() => window.mochiEditor.desktop!.save());
    expect(await dirOf(p)).toBe('Picked');
    await held();
    await importSample(p);
    expect(await dirOf(p)).toBeNull();
    await p.close();
  });
});

describe('a host in the page around the editor', () => {
  it('gives files the editor renders and exports: arrays of the other page are made its own', async (t) => {
    if (!browser) return t.skip();
    const p = await open(460);
    const files = Object.entries(await folderFiles(SAMPLE)).map(
      ([k, v]) => [k, Buffer.from(v).toString('base64')] as const,
    );
    const r = await p.evaluate(async (list) => {
      const outside = document.body.appendChild(document.createElement('iframe'))
        .contentWindow as unknown as { Uint8Array: Uint8ArrayConstructor };
      const { desktop, editor, movie } = window.mochiEditor;
      const given = list.map(([k, v]) => {
        const s = atob(v);
        return [k, outside.Uint8Array.from(s, (c) => c.charCodeAt(0))] as [string, Uint8Array];
      });
      Object.assign((window as unknown as { mochiDesktop: object }).mochiDesktop, {
        pickModel: async () => ({ dir: 'Out', name: 'mochi', files: given }),
      });
      const got = (await desktop!.pickModel())!;
      await editor.importModel(got);
      const motion = editor.view.ofKind('motion')[0]!.uid;
      const made = await movie.render({
        motion,
        width: 60,
        height: 80,
        fps: 2,
        format: 'png',
        background: null,
        range: 'scene',
      });
      return { foreign: given[0]![1] instanceof Uint8Array, frames: made.frames };
    }, files);
    expect(r.foreign).toBe(false);
    expect(r.frames).toBeGreaterThan(1);
    await p.close();
  }, 60_000);
});

describe('a host that asks for folders itself', () => {
  it('is asked before the work, and a cancelled question starts none', async (t) => {
    if (!browser) return t.skip();
    const p = await open(460);
    const said = await p.evaluate(async () => {
      const desktop = window.mochiEditor.desktop!;
      const log: string[] = [];
      const answers: (string | null)[] = ['Out', null, null, 'New'];
      Object.assign(desktop.api, {
        pickFolder: async (use: string) => {
          log.push(`asked: ${use}`);
          return answers.shift()!;
        },
        exportToFolder: async (_files: unknown, dir: string) => {
          log.push(`written: ${dir}`);
          return { dir };
        },
        saveProject: async (dir: string) => {
          log.push(`saved: ${dir}`);
          return { dir, name: dir };
        },
      });
      const make = async () => {
        log.push('made');
        return { files: [], what: 'it' };
      };
      await desktop.exportMade(make);
      await desktop.exportMade(make);
      log.push(String(await desktop.save()), String(await desktop.save()), desktop.dir ?? 'none');
      return log;
    });
    expect(said).toEqual([
      'asked: export',
      'made',
      'written: Out',
      'asked: export',
      'asked: project',
      'asked: project',
      'saved: New',
      'false',
      'true',
      'New',
    ]);
    await p.close();
  });
});

describe('the browser build', () => {
  it('has no panel layout', async (t) => {
    if (!browser) return t.skip();
    const p = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await p.goto(`${url}?nohome`);
    await p.waitForFunction(() => window.mochi !== undefined);
    expect(await p.locator('.layout').count()).toBe(1);
    expect(await p.locator('.page, .bar').count()).toBe(0);
    await p.close();
  });
});
