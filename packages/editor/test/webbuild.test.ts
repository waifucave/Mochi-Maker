/**
 * The web build (packages/editor/dist, released as mochi-maker-web.zip) as a stranger uses it:
 * its paths are all relative (webcheck.mjs, which the Desktop workflow runs before zipping), and
 * served from a sub-folder of a plain static server it starts, opens a project dropped on it, and
 * saves by download, with no request outside its folder and no connection to the bridge unless
 * asked. Headless Chromium through Playwright; skipped where Chromium is missing, except in CI's
 * render job.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { readFile, readFile as read } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { unzipSync, zipSync } from 'fflate';
import { checkBuild, rootPaths } from '../webcheck.mjs';
import { buildEditor, folderFiles, GOLDEN_DIR, launch, type Browser } from './harness.js';

const required = process.env.MOCHI_MAKER_REQUIRE_RENDER === '1';
let browser: Browser | null = null;
let dist = '';
let server: Server | undefined;
let site = '';

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
};

beforeAll(async () => {
  dist = await buildEditor();
  browser = await launch();
  if (!browser) {
    if (required)
      throw new Error('Chromium is required (MOCHI_MAKER_REQUIRE_RENDER=1) but missing.');
    return;
  }
  // A plain static server whose site holds the build under /tools/mochi/, and nothing else.
  server = createServer(async (req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0]!);
    if (path === '/tools/mochi') {
      res.writeHead(301, { location: '/tools/mochi/' }).end();
      return;
    }
    const inside = path.startsWith('/tools/mochi/') ? path.slice('/tools/mochi/'.length) : null;
    if (inside === null || inside.includes('..')) {
      res.writeHead(404).end();
      return;
    }
    const file = join(dist, inside === '' ? 'index.html' : inside);
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  site = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}, 120_000);

afterAll(async () => {
  await browser?.close();
  server?.close();
});

describe('the web build’s paths (webcheck.mjs)', () => {
  it('passes the build itself: every path relative, index.html at the top', () => {
    expect(checkBuild(dist)).toEqual([]);
  });

  it('refuses a path from the root in HTML, CSS and the bundle, however it is quoted', () => {
    for (const html of [
      '<script type="module" src="/assets/index.js"></script>',
      "<link rel='stylesheet' href='/assets/index.css'>",
      '<img src=/logo.svg>',
      '<img srcset="/a.png 2x">',
      '<script src="//cdn.example/x.js"></script>',
    ])
      expect(rootPaths('index.html', html), html).toHaveLength(1);
    for (const css of [
      'a{background:url(/assets/a.png)}',
      'a{background:url("/assets/a.png")}',
      "a{background:url( '/assets/a.png' )}",
      '@import "/assets/b.css";',
    ])
      expect(rootPaths('assets/index.css', css), css).toHaveLength(1);
    expect(rootPaths('assets/index.js', 'new URL("/assets/x.wasm", import.meta.url)')).toHaveLength(
      1,
    );
    // What the build writes: relative paths, and other strings with slashes.
    expect(
      rootPaths(
        'index.html',
        '<script type="module" crossorigin src="./assets/index.js"></script><a href="#x">',
      ),
    ).toEqual([]);
    expect(rootPaths('a.css', 'a{background:url(./a.png)} b{background:url(data:x)}')).toEqual([]);
    expect(rootPaths('a.js', 'fetch("./assets/a"); const r = "/^a/"; x = "/api/v1"')).toEqual([]);
  });

  it('refuses a build folder with a root path, or without index.html at the top', () => {
    const bad = mkdtempSync(join(tmpdir(), 'web-'));
    mkdirSync(join(bad, 'assets'));
    writeFileSync(join(bad, 'index.html'), '<script src="./assets/a.js"></script>');
    writeFileSync(join(bad, 'assets', 'a.css'), 'a{background:url("/x.png")}');
    expect(checkBuild(bad)).toEqual([
      expect.stringMatching(/^assets\/a\.css:1: url\(\) names a path from the root/),
    ]);
    const none = mkdtempSync(join(tmpdir(), 'web-'));
    writeFileSync(join(none, 'app.html'), '<p>');
    expect(checkBuild(none)).toEqual(['index.html is not at the top of the build.']);
  });

  it('is what the Desktop workflow runs before it zips the build', async () => {
    const wf = await read(
      join(import.meta.dirname, '../../../.github/workflows/desktop.yml'),
      'utf8',
    );
    const step = wf.slice(wf.indexOf("- name: Zip the editor's web build"));
    expect(step.indexOf('node packages/editor/webcheck.mjs packages/editor/dist')).toBeGreaterThan(
      0,
    );
    expect(step.indexOf('node packages/editor/webcheck.mjs')).toBeLessThan(
      step.indexOf('zip -qr ../../../mochi-maker-web.zip .'),
    );
  });
});

describe('the web build, served from a sub-folder', () => {
  it('starts, opens a dropped project, and saves it by download', async () => {
    if (!browser) return;
    const page = await browser.newPage({
      acceptDownloads: true,
      viewport: { width: 1400, height: 900 },
    });
    const requests: string[] = [];
    const sockets: string[] = [];
    const errors: string[] = [];
    page.on('request', (r) => requests.push(r.url()));
    page.on('websocket', (w) => sockets.push(w.url()));
    page.on('pageerror', (e) => errors.push(e.message));
    // The folder's address without its last slash: the server redirects, as most do.
    await page.goto(`${site}/tools/mochi`);
    await page.waitForFunction(() => window.mochi !== undefined, null, { timeout: 30_000 });
    expect(page.url()).toBe(`${site}/tools/mochi/`);
    await page.keyboard.press('Escape');

    // A person drops a project zip on the window.
    const zip = zipSync(
      Object.fromEntries(
        Object.entries(await folderFiles(join(GOLDEN_DIR, 'golden-1-keyforms.mochi'))).map(
          ([k, v]) => [`golden-1-keyforms.mochi/${k}`, v],
        ),
      ),
    );
    await page.evaluate((b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], 'golden-1-keyforms.mochi.zip', { type: 'application/zip' }));
      for (const type of ['dragenter', 'dragover', 'drop'])
        document.body.dispatchEvent(
          new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }),
        );
    }, Buffer.from(zip).toString('base64'));
    await page.waitForFunction(() => window.mochiEditor.editor.name === 'golden-1-keyforms', null, {
      timeout: 30_000,
    });

    // Ctrl+S saves the project as a zip download.
    await page.locator('body').click({ position: { x: 700, y: 450 } });
    await page.keyboard.press('Escape');
    const [saved] = await Promise.all([
      page.waitForEvent('download'),
      page.keyboard.press('ControlOrMeta+s'),
    ]);
    expect(saved.suggestedFilename()).toBe('golden-1-keyforms.mochi.zip');
    const names = Object.keys(unzipSync(new Uint8Array(await readFile((await saved.path())!))));
    expect(names.some((n) => n.endsWith('mochi-project.json'))).toBe(true);

    // Everything it asked for came from its own folder; nothing went to the bridge.
    const own = requests.filter((u) => !u.startsWith('blob:') && !u.startsWith('data:'));
    expect(
      own.every((u) => u.startsWith(`${site}/tools/mochi`)),
      own.join('\n'),
    ).toBe(true);
    expect(sockets).toEqual([]);
    expect(errors).toEqual([]);
    await page.close();
    // A browser page starting the editor, a drop and a save (0.75 s alone): the folder's limit for
    // the tests that drive a page.
  }, 120_000);
});
