/**
 * The editor in the desktop build (M14). When the page runs in Mochi Maker's Electron
 * window, the preload gives it `window.mochiDesktop`, and this module takes over the File menu's
 * work: native dialogs, project folders saved straight to disk, recent projects, export to a
 * folder, art and physics imports, auto-saved copies with recovery after a crash, the live link
 * on a file watcher, and the bridge in the main process. The browser build never loads any of it.
 */
import { panelText as tr, japanesePanel } from './panel-text.js';
import { exportModel } from '@mochi-maker/export';
import { h } from './dom.js';
import { dialog } from './dialogs.js';
import type { Editor } from './editor.js';
import type { BridgeHost } from './host.js';
import type { LiveLink } from './livelink.js';

type Files = [string, Uint8Array][];

/** The preload's API (packages/desktop/src/preload.ts). */
export interface DesktopApi {
  info(): Promise<{ version: string; platform: string; autosaveFolder: string; keep: number }>;
  openProject(): Promise<{
    dir: string;
    name: string;
    files: Files;
    diskRevision?: string;
    warning?: string;
  } | null>;
  openRecent(
    dir: string,
  ): Promise<{
    dir: string;
    name: string;
    files: Files;
    diskRevision?: string;
    warning?: string;
  } | null>;
  saveProject(
    dir: string | null,
    name: string,
    files: Files,
    key: string,
    diskRevision?: string,
  ): Promise<{ dir: string; name: string; diskRevision?: string } | null>;
  pickArt(): Promise<{ path: string; name: string; bytes: Uint8Array; mtime: number } | null>;
  readArt(path: string): Promise<{ bytes: Uint8Array; mtime: number; size: number }>;
  watchArt(path: string): Promise<boolean>;
  unwatchArt(): Promise<boolean>;
  onArtChanged(fn: (path: string) => void): void;
  pickPhysics(): Promise<{ path: string; name: string; text: string } | null>;
  /** A model folder chosen in a dialog, read for import (its files by relative path). */
  pickModel(): Promise<{ dir: string; name: string; files: Files } | null>;
  exportToFolder(files: Files, dir?: string): Promise<{ dir: string } | null>;
  /**
   * Asks for the folder before the work whose result goes there, and gives its `dir` for `saveProject` or
   * `exportToFolder`; null when cancelled. For a host that opens its folder dialog only right after the person's own
   * press, which a long render outlasts. Without it, those two ask themselves.
   */
  pickFolder?(use: 'project' | 'export'): Promise<string | null>;
  recent(): Promise<string[]>;
  autosave(
    key: string,
    name: string,
    dir: string | null,
    files: Files,
    diskRevision?: string,
  ): Promise<unknown>;
  recovery(): Promise<
    { key: string; name: string; dir: string | null; time: number; diskRevision?: string }[]
  >;
  readAutosave(key: string, time: number): Promise<Files>;
  clearAutosave(key: string): Promise<void>;
  bridge(): Promise<{ url: string; port: number; pairingCode: string } | { error: string }>;
  /** Tells the main process whether closing the window would lose work. */
  setDirty(dirty: boolean, name: string, key: string): Promise<void>;
  /** The person chose Save when closing: save, then close. */
  onSaveAndClose(fn: () => void): void;
  closeWindow(): Promise<void>;
}

export const desktopApi = (): DesktopApi | null =>
  (window as unknown as { mochiDesktop?: DesktopApi }).mochiDesktop ?? null;

/** The files of what a host gives, with every array of bytes one of this page's own. */
function own<T>(v: T): T {
  if (Object.prototype.toString.call(v) === '[object Uint8Array]')
    return (v instanceof Uint8Array ? v : new Uint8Array(v as ArrayLike<number>)) as T;
  if (Array.isArray(v)) return v.map(own) as T;
  if (typeof v !== 'object' || v === null) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, own(x)])) as T;
}

/**
 * The host's API as the editor uses it. A host may run in the page around the editor's frame, and an array made there is no
 * `Uint8Array` here: what tells bytes from a Blob by their kind then takes them for one. What it gives is made our own.
 */
function hosted(api: DesktopApi): DesktopApi {
  return new Proxy({} as DesktopApi, {
    get(mine, name) {
      if (name in mine) return Reflect.get(mine, name) as unknown;
      const f = Reflect.get(api, name) as unknown;
      if (typeof f !== 'function') return f;
      return (...args: unknown[]) => {
        const r = (f as (...a: unknown[]) => unknown).apply(api, args);
        return r && typeof (r as Promise<unknown>).then === 'function'
          ? (r as Promise<unknown>).then(own)
          : r;
      };
    },
  });
}

/** How often unsaved work is copied. */
export const AUTOSAVE_MS = 60_000;

export class DesktopFiles {
  /** The open project's folder on disk (null: never saved). */
  dir: string | null = null;
  private diskRevision?: string;
  /** The auto-save key of the open project (new for each project opened or made). */
  key = DesktopFiles.newKey();
  /** The revision last saved to disk. */
  saved = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private reported = '';
  private saving?: { session: Editor['session']; as: boolean; done: Promise<boolean> };
  private serializing = Promise.resolve();
  private recoveryWrite = Promise.resolve();
  /** The project the folder belongs to: another one (new, imported, from a zip) has no folder until it is saved. */
  private of: Editor['session'];

  readonly api: DesktopApi;

  constructor(
    private readonly editor: Editor,
    host: DesktopApi,
    private readonly link: LiveLink,
  ) {
    const api = (this.api = hosted(host));
    this.of = editor.session;
    editor.on('project', () => {
      if (this.of !== editor.session) {
        this.of = editor.session;
        this.dir = null;
        this.diskRevision = undefined;
        this.key = DesktopFiles.newKey();
        this.saved = editor.session.revision;
      }
      this.report();
    });
    editor.on('document', () => this.report());
    api.onArtChanged(() => void link.check());
    // Closing with unsaved work: the main process asks Save, Don't Save or Cancel; on Save the
    // window closes once the save is done (and stays open if it was cancelled or failed).
    api.onSaveAndClose(() => {
      void this.save()
        .then((ok) => (ok ? this.api.closeWindow() : undefined))
        .catch((e) => this.editor.report(e));
    });
  }

  /** Keeps the main process told whether there is unsaved work (for the question on close). */
  report(): void {
    const state = JSON.stringify([this.dirty, this.editor.name, this.key]);
    if (state === this.reported) return;
    this.reported = state;
    void this.api.setDirty(this.dirty, this.editor.name, this.key);
  }

  static newKey(): string {
    return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }

  get dirty(): boolean {
    return this.editor.session.revision !== this.saved;
  }

  private async load(r: {
    dir: string | null;
    name: string;
    files: Files;
    warning?: string;
    diskRevision?: string;
  }): Promise<void> {
    let warning = r.warning ?? '';
    await this.editor.openFiles(new Map(r.files), r.name, (message) => {
      warning = [warning, message].filter(Boolean).join(' ');
    });
    const copyOnly = warning.includes(' is linked.');
    this.dir = copyOnly ? null : r.dir;
    this.diskRevision = copyOnly ? undefined : r.diskRevision;
    this.key = DesktopFiles.newKey();
    this.saved = this.editor.session.revision;
    this.report();
    if (warning) {
      if (japanesePanel() && warning.includes(' is linked.'))
        warning = `${warning.split(' is linked.')[0]} はリンクです。「名前を付けて保存」で別のフォルダにコピーを保存してください。`;
      this.editor.emit('message', { level: 'warning', text: warning });
      return;
    }
    this.editor.emit('message', {
      level: 'info',
      text: japanesePanel() ? `${r.dir ?? r.name} を開きました。` : `Opened ${r.dir ?? r.name}.`,
    });
  }

  /** A model folder for import, from a folder dialog; null when cancelled. */
  async pickModel(): Promise<Map<string, Uint8Array> | null> {
    const r = await this.api.pickModel();
    return r ? new Map(r.files) : null;
  }

  /** After an import: the new project is unsaved work (it asks on close). */
  imported(): void {
    this.saved = -1;
    this.report();
  }

  async open(): Promise<void> {
    const r = await this.api.openProject();
    if (r) await this.load(r);
  }

  async openRecent(dir: string): Promise<void> {
    const opened = await this.api.openRecent(dir);
    if (opened) await this.load(opened);
  }

  /** Saves to the project's folder (asking for one the first time, or with `as`). */
  async save(as = false): Promise<boolean> {
    const session = this.editor.session;
    if (this.saving?.session === session) {
      // Save and Close and project replacement must wait for the actual result.
      const pending = this.saving;
      const ok = await pending.done;
      if (!ok || session !== this.editor.session || this.dirty) return false;
      return as && !pending.as ? this.save(true) : true;
    }
    const done = this.saveCurrent(as).catch((e) => {
      if (japanesePanel() && e instanceof Error) {
        const name = e.message.match(/[^/\\]+\.(?:json|png|wav|lock)\b/i)?.[0] ?? this.editor.name;
        this.editor.report(
          new Error(
            `${name} を保存できませんでした。変更を残すには「名前を付けて保存」で別のフォルダにコピーを保存してください。`,
          ),
        );
      } else this.editor.report(e);
      return false;
    });
    this.saving = { session, as, done };
    try {
      return await done;
    } finally {
      if (this.saving?.done === done) this.saving = undefined;
    }
  }

  /** Serialize only the in-memory file updates, never a dialog or a host write. */
  private snapshot(session: Editor['session']) {
    const next = this.serializing.then(async () => {
      if (session !== this.editor.session) return null;
      const revision = session.revision;
      const files = [...(await this.editor.saveFiles())];
      return session === this.editor.session ? { files, revision } : null;
    });
    this.serializing = next.then(
      () => {},
      () => {},
    );
    return next;
  }

  private async saveCurrent(as: boolean): Promise<boolean> {
    const session = this.editor.session;
    let dir = as ? null : this.dir;
    if (dir === null && this.api.pickFolder) {
      dir = await this.api.pickFolder('project');
      if (dir === null) return false;
    }
    const snapshot = await this.snapshot(session);
    if (!snapshot || session !== this.editor.session) return false;
    const { files, revision } = snapshot;
    const r = await this.api.saveProject(
      dir,
      this.editor.name,
      files,
      this.key,
      as ? undefined : this.diskRevision,
    );
    if (!r || session !== this.editor.session) return false;
    this.dir = r.dir;
    this.diskRevision = r.diskRevision;
    this.saved = revision;
    if (this.editor.name !== r.name) {
      this.editor.name = r.name;
      this.editor.emit('project', undefined);
    }
    this.report();
    // Never leave an older recovery copy as the only option after a newer manual save.
    const previousKey = this.key;
    if (this.dirty) {
      const freshKey = DesktopFiles.newKey();
      if (!(await this.autosaveNow(freshKey)) || session !== this.editor.session) return false;
      this.key = freshKey;
      this.report();
    }
    await this.recoveryWrite;
    await this.api.clearAutosave?.(previousKey);
    if (session !== this.editor.session) return false;
    const japanese = japanesePanel();
    if (this.dirty) {
      this.editor.emit('message', {
        level: 'warning',
        text: japanese
          ? `${r.dir} に保存しました。その後の変更はまだ保存されていません。`
          : `Saved ${r.dir}. Newer changes are still unsaved.`,
      });
      return false;
    }
    this.editor.emit('message', {
      level: 'info',
      text: japanese ? `${r.dir} に保存しました。` : `Saved ${r.dir}.`,
    });
    return true;
  }

  /** Imports art from a file chosen in a dialog, and links it (the file watcher re-imports). */
  async importArt(): Promise<void> {
    const r = await this.api.pickArt();
    if (!r) return;
    await this.linkFile(r.path, r.name);
  }

  /** The live link on a real file: read through the main process, re-read when it changes. */
  async linkFile(path: string, name: string): Promise<void> {
    const api = this.api;
    await this.link.link({
      name,
      async getFile() {
        const f = await api.readArt(path);
        return new File([f.bytes as BlobPart], name, { lastModified: Math.round(f.mtime) });
      },
      watch: () => {
        void api.watchArt(path);
        return () => void api.unwatchArt();
      },
    });
  }

  async importPhysics(): Promise<void> {
    const r = await this.api.pickPhysics();
    if (!r) return;
    const res = await this.editor.runItems(`Import ${r.name}`, [
      { name: 'physics.import', args: { text: r.text } },
    ]);
    const out = res?.itemResults[0] as
      | { added: string[]; replaced: string[]; unmatched: { setting: string; parameter: string }[] }
      | undefined;
    if (out)
      this.editor.emit('message', {
        level: out.unmatched.length ? 'warning' : 'info',
        text: japanesePanel()
          ? `${r.name} の物理演算グループを ${out.added.length} 件追加し、${out.replaced.length} 件置き換えました。${out.unmatched.length ? '対応するパラメータなし ' + out.unmatched.map((u) => u.setting + ' / ' + u.parameter).join('、') : ''}`
          : `${r.name}: ${out.added.length} physics group(s) added, ${out.replaced.length} replaced${
              out.unmatched.length
                ? `; no parameter for ${out.unmatched.map((u) => `${u.setting}'s ${u.parameter}`).join(', ')}`
                : ''
            }.`,
      });
  }

  /** Exports the .moc3 set (or the motions) into a folder chosen in a dialog. */
  async exportToFolder(only?: 'motions'): Promise<void> {
    await this.exportMade(async () => {
      const r = await exportModel(this.editor.doc, this.editor.assets, {
        features: this.editor.features,
      });
      const files = [...r.files].filter(([p]) => !only || p.endsWith('.motion3.json'));
      if (only === 'motions' && files.length === 0) {
        this.editor.emit('message', {
          level: 'error',
          text: tr('There are no motions to export.'),
        });
        return null;
      }
      return {
        files,
        what: japanesePanel()
          ? `バージョン ${r.report.mocVersion} の ${files.length} ファイル`
          : `version ${r.report.mocVersion}, ${files.length} files,`,
      };
    });
  }

  /** Exports what `make` makes into a folder the person picks: before the work, where the host can ask then. */
  async exportMade(make: () => Promise<{ files: Files; what: string } | null>): Promise<void> {
    const dir = this.api.pickFolder ? await this.api.pickFolder('export') : undefined;
    if (dir === null) return;
    const made = await make();
    const out = made && (await this.api.exportToFolder(made.files, dir));
    if (made && out)
      this.editor.emit('message', {
        level: 'info',
        text: japanesePanel()
          ? `${made.what}を ${out.dir} に書き出しました。`
          : `Exported ${made.what} to ${out.dir}.`,
      });
  }

  /** Copies unsaved work every minute. */
  startAutosave(ms = AUTOSAVE_MS): void {
    clearInterval(this.timer);
    this.timer = setInterval(() => void this.autosaveNow().catch((e) => this.editor.report(e)), ms);
  }

  async autosaveNow(key = this.key): Promise<boolean> {
    if (!this.dirty) return false;
    const session = this.editor.session;
    const snapshot = await this.snapshot(session);
    if (
      !snapshot ||
      session !== this.editor.session ||
      !this.dirty ||
      snapshot.revision <= this.saved
    )
      return false;
    const name = this.editor.name;
    const dir = this.dir,
      diskRevision = this.diskRevision;
    const save = this.recoveryWrite.then(async () => {
      if (session !== this.editor.session || snapshot.revision <= this.saved) return false;
      await this.api.autosave(key, name, dir, snapshot.files, diskRevision);
      return true;
    });
    this.recoveryWrite = save.then(
      () => {},
      () => {},
    );
    return save;
  }

  /** After a crash: offers the copies the last session left. */
  async offerRecovery(): Promise<void> {
    const list = await this.api.recovery();
    if (list.length === 0) return;
    const d = dialog(
      tr('Recover unsaved work'),
      [
        h(
          'div.facts',
          tr(
            'Mochi Maker closed without saving these projects. Their latest auto-saved copies can be opened.',
          ),
        ),
        h(
          'div.rows',
          list.map((m) =>
            h(
              'div.row',
              h('span', `${m.name} — ${new Date(m.time).toLocaleString()}`),
              h(
                'button.primary',
                {
                  dataset: { testid: `recover-${m.key}` },
                  on: {
                    click: async () => {
                      d.close();
                      const files = await this.api.readAutosave(m.key, m.time);
                      await this.load({
                        dir: m.dir,
                        name: m.name,
                        files,
                        diskRevision: m.diskRevision,
                      });
                      // Not saved yet: the recovered copy counts as unsaved work.
                      this.saved = -1;
                      this.key = m.key;
                      this.report();
                    },
                  },
                },
                tr('Recover'),
              ),
              h(
                'button',
                {
                  on: {
                    click: async () => {
                      await this.api.clearAutosave(m.key);
                      d.close();
                    },
                  },
                },
                tr('Discard'),
              ),
            ),
          ),
        ),
      ],
      { testid: 'recovery' },
    );
  }

  /** Connects to the bridge in the main process, pairing with its code (the window is the person's). */
  async connectBridge(host: BridgeHost): Promise<void> {
    const b = await this.api.bridge();
    if ('error' in b) {
      this.editor.emit('message', { level: 'warning', text: b.error });
      return;
    }
    const state = await host.connect(b.url);
    if (state === 'pairing') host.pair(b.pairingCode);
  }
}
