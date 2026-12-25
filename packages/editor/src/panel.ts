/**
 * The panel layout: the editor inside another app's panel (host-panel.ts), drawn as one quiet page. The model fills it at
 * every width. Over it lie the model's name with the file actions, undo and the main button at the top; one bar of tools;
 * the magnification at the foot; and the palettes as cards that open when asked (cards.ts). What is used less is behind
 * More. The model keeps clear of whatever is open, until the person zooms or moves it themselves.
 *
 * It uses the editor's own actions, menus and palettes: nothing here does anything the browser build can't.
 */
import type { CardDock } from './cards.js';
import type { PanelHost } from './host-panel.js';
import { fill, h } from './dom.js';
import type { Editor } from './editor.js';
import type { Keymap } from './keymap.js';
import type { MenuItem } from './panels.js';
import type { Viewport } from './viewport.js';
import './panel.css';

/** The measures of the page: what the parts keep from its edge and from each other, and how high they are. */
const GAP = 10;
const TOP = 52;
const BAR = 46;
const FOOT = 42;

export type PanelMenu = MenuItem | null | { label: string; items: () => PanelMenu[] };

export interface PanelParts {
  host: PanelHost;
  editor: Editor;
  viewport: Viewport;
  dock: CardDock;
  keymap: Keymap;
  /** The canvas with what is drawn over it by the editor itself (messages, mesh editing). */
  viewBody: HTMLElement;
  /** The magnification's controls. */
  viewControls: HTMLElement;
  animating(): boolean;
  dirty(): boolean;
  /** The name's menu, what the main button offers, and everything else. */
  menus: { file(): PanelMenu[]; share(): PanelMenu[]; more(): PanelMenu[] };
}

export class Panel {
  readonly el: HTMLElement;
  private readonly top = h('header.top');
  private readonly bar = h('div.bar', { role: 'toolbar', dataset: { testid: 'toolbar' } });
  private menu: HTMLElement | null = null;

  constructor(private readonly p: PanelParts) {
    document.documentElement.classList.add('in-panel');
    p.dock.sign = (name, size) => this.sign(name, size);
    this.el = h('div.page', p.viewBody, p.viewControls, this.top, this.bar, p.dock.layer);
    p.dock.onResize = () => this.settle();
    this.ink();
    // A dialog that leaves the canvas free (Physics, Auto Mesh, a template) lies where a card would.
    new MutationObserver(() => this.besides()).observe(document.body, { childList: true });
    // The host sets its colours on the page, and again when its theme changes.
    new MutationObserver(() => this.ink()).observe(document.documentElement, {
      attributeFilter: ['style', 'data-appearance'],
    });
    new ResizeObserver(() => {
      p.dock.resized(this.el.clientWidth);
      this.settle();
    }).observe(this.el);
  }

  private sign(name: string, size = 18): Node {
    return this.p.host.icon?.(name, size) ?? h('span.sign', SIGNS[name] ?? '•');
  }

  /** Draws the selection, meshes and tools over the canvas in the page's own colours. */
  private ink(): void {
    const css = getComputedStyle(document.documentElement);
    const [main, card, dim, faint] = ['main', 'card', 'dim', 'faint'].map((n) =>
      css.getPropertyValue(`--q-${n}`).trim(),
    ) as [string, string, string, string];
    this.p.viewport.look = {
      lines: dim,
      focus: main,
      highlight: dim,
      hover: dim,
      selected: main,
      edited: main,
      editedToo: dim,
      point: card,
      editedPoint: card,
      pickedPoint: main,
      pointEdge: main,
      box: main,
      boxFill: card,
      deformer: main,
      deformerFill: card,
      deformerEdge: main,
      path: main,
      pathDim: faint,
      pathFill: card,
      anchor: main,
      anchorEdge: card,
      net: dim,
      halo: card,
    };
    this.p.viewport.drawOverlay();
  }

  /** The open dialogs beside the canvas. */
  private beside: HTMLElement[] = [];
  private readonly sizes = new ResizeObserver(() => this.settle());

  private besides(): void {
    const now = [...document.querySelectorAll<HTMLElement>('body > .dialog.modeless')];
    if (now.length === this.beside.length && now.every((el, i) => el === this.beside[i])) return;
    const more = now.some((el) => !this.beside.includes(el));
    this.beside = now;
    this.sizes.disconnect();
    for (const el of now) this.sizes.observe(el);
    if (more) this.p.dock.clear('right');
    this.settle();
  }

  // ---------------------------------------------------------------- the room for the model

  /** Tells the canvas what is covered now, and fits the model into the rest unless the person has moved it. */
  private settle(): void {
    const { dock, viewport } = this.p;
    const page = this.el.getBoundingClientRect();
    if (page.width === 0) return;
    const follow = viewport.covered === null || viewport.isFitted;
    const over = { top: TOP, right: 0, bottom: GAP + FOOT + BAR, left: 0 };
    for (const [side, el] of dock.shown()) {
      const r = el.getBoundingClientRect();
      if (dock.narrow || side === 'bottom')
        over.bottom = Math.max(over.bottom, page.bottom - r.top);
      else if (side === 'left') over.left = r.right - page.left;
      else over.right = page.right - r.left;
    }
    for (const el of this.beside) {
      const r = el.getBoundingClientRect();
      if (dock.narrow) over.bottom = Math.max(over.bottom, page.bottom - r.top);
      else over.right = Math.max(over.right, page.right - r.left);
    }
    document.documentElement.classList.toggle('narrow-panel', dock.narrow);
    // The bar rests above a card that lies along the foot, and gives way to a sheet.
    const lying = dock.shown().find(([side]) => side === 'bottom');
    const sheet = dock.narrow && dock.shown().length + this.beside.length > 0;
    this.el.classList.toggle('sheet', sheet);
    const foot = lying && !sheet ? lying[1].offsetHeight + GAP : FOOT;
    this.el.style.setProperty('--foot', `${foot}px`);
    if (lying && !sheet) over.bottom += BAR + GAP;
    viewport.covered = over;
    if (follow) viewport.fit();
    viewport.drawOverlay();
    this.render();
  }

  // ---------------------------------------------------------------- the strip and the bar

  render(): void {
    const { p } = this;
    const act = (id: string, icon: string, testid?: string): HTMLButtonElement | null => {
      const a = p.keymap.get(id);
      if (!a) return null;
      const key = p.keymap.shortcut(id);
      const name = a.label.replace(/^[^›]*› /, '');
      return this.button(icon, key ? `${name} (${key})` : name, () => p.keymap.run(id), {
        on: a.checked?.() ?? undefined,
        disabled: !(a.enabled?.() ?? true),
        testid: testid ?? `tb-${id}`,
      });
    };
    const card = (id: string, icon: string, name: string) =>
      this.button(icon, name, () => p.dock.toggleCard(id), {
        on: p.dock.isOpen(id),
        testid: `card-${id}`,
      });
    const session = p.editor.session;
    fill(
      this.top,
      h(
        'div.top-name',
        card('parts', 'sidebar', 'Parts'),
        h(
          'button.name',
          {
            title: p.editor.name,
            'aria-haspopup': 'menu',
            dataset: { testid: 'project-name' },
            on: { click: (e) => this.openMenu(e.currentTarget as HTMLElement, p.menus.file()) },
          },
          h('span', p.editor.name),
          p.dirty() ? h('i.unsaved', { title: 'Unsaved changes' }) : null,
        ),
      ),
      h(
        'div.top-acts',
        this.button('undo', 'Undo', () => p.editor.undo(), {
          disabled: !session.canUndo,
          testid: 'undo',
        }),
        session.canRedo
          ? this.button('redo', 'Redo', () => p.editor.redo(), { testid: 'redo' })
          : null,
        card('options', 'controls', 'All options'),
        h(
          'button.main',
          {
            'aria-haspopup': 'menu',
            dataset: { testid: 'share' },
            on: {
              click: (e) => this.openMenu(e.currentTarget as HTMLElement, p.menus.share(), true),
            },
          },
          'Export',
        ),
      ),
    );
    const line = () => h('span.line');
    const values = h(
      'button.values',
      {
        class: p.dock.isOpen('values') ? 'on' : '',
        'aria-pressed': String(p.dock.isOpen('values')),
        dataset: { testid: 'card-values' },
        on: { click: () => p.dock.toggleCard('values') },
      },
      this.sign('pose'),
      h('span', 'Parameters'),
    );
    fill(
      this.bar,
      p.editor.meshEdit
        ? [
            act('tool.arrow', 'pointer', 'tool-arrow'),
            act('tool.lasso', 'lasso', 'tool-lasso'),
            act('tool.add', 'pen-add', 'tool-add'),
            act('tool.brush', 'brush', 'tool-brush'),
            line(),
            act('mesh.connect', 'link-add'),
            act('mesh.flipEdge', 'swap'),
          ]
        : p.animating()
          ? [
              act('anim.prevKey', 'key-previous'),
              act('anim.play', p.keymap.get('anim.play')?.checked?.() ? 'pause' : 'play'),
              act('anim.nextKey', 'key-next'),
              line(),
              card('timeline', 'timeline', 'Timeline'),
            ]
          : [
              act('tool.arrow', 'pointer', 'tool-arrow'),
              act('tool.lasso', 'lasso', 'tool-lasso'),
              act('tool.brush', 'brush', 'tool-brush'),
              line(),
              act('mesh.toggle', 'mesh', 'mesh-edit'),
              act('model.createWarp', 'warp'),
              act('model.createRotation', 'rotate'),
            ],
      line(),
      p.editor.meshEdit
        ? [
            h(
              'button.values',
              {
                dataset: { testid: 'mesh-cancel' },
                on: { click: () => p.keymap.run('mesh.cancel') },
              },
              'Cancel',
            ),
            h(
              'button.values.main',
              {
                dataset: { testid: 'mesh-done' },
                on: { click: () => p.keymap.run('mesh.confirm') },
              },
              'Done',
            ),
          ]
        : values,
      this.button('more', 'More', (el) => this.openMenu(el, p.menus.more(), true), {
        testid: 'more',
      }),
    );
  }

  private button(
    icon: string,
    name: string,
    run: (el: HTMLElement) => void,
    o: { on?: boolean | undefined; disabled?: boolean; testid?: string } = {},
  ): HTMLButtonElement {
    return h(
      'button.tb',
      {
        class: o.on ? 'on' : '',
        title: name,
        'aria-label': name,
        ...(o.on === undefined ? {} : { 'aria-pressed': String(o.on) }),
        disabled: o.disabled ?? false,
        dataset: o.testid ? { testid: o.testid } : {},
        on: { click: (e) => run(e.currentTarget as HTMLElement) },
      },
      this.sign(icon),
    );
  }

  // ---------------------------------------------------------------- menus

  /** A menu at a button: groups with a line between, and a longer list as a page of its own with a way back. */
  private openMenu(anchor: HTMLElement, items: PanelMenu[], end = false): void {
    const again = this.menu?.isConnected && this.menu.dataset.of === anchor.dataset.testid;
    this.menu?.remove();
    if (again) return;
    const at = anchor.getBoundingClientRect();
    const menu = h('div.ctx-menu.panel-menu', {
      role: 'menu',
      dataset: {
        of: anchor.dataset.testid ?? '',
        testid: `menu-of-${anchor.dataset.testid ?? ''}`,
      },
    });
    this.menu = menu;
    const draw = (list: PanelMenu[], back?: { label: string; to: PanelMenu[] }) => {
      fill(
        menu,
        back
          ? [
              h(
                'button.back',
                { role: 'menuitem', on: { click: () => draw(back.to) } },
                this.sign('chevron-left', 16),
                h('span.label', back.label),
              ),
              h('hr'),
            ]
          : null,
        list.map((it) => {
          if (it === null) return h('hr');
          if ('items' in it)
            return h(
              'button',
              {
                role: 'menuitem',
                on: { click: () => draw(it.items(), { label: it.label, to: list }) },
              },
              h('span.label', it.label),
              this.sign('chevron-right', 16),
            );
          return h(
            'button',
            {
              role: 'menuitem',
              disabled: it.disabled ?? false,
              dataset: it.testid ? { testid: it.testid } : {},
              on: {
                click: () => {
                  menu.remove();
                  it.run?.();
                },
              },
            },
            h('span.label', it.label),
            it.checked ? this.sign('check', 16) : it.key ? h('span.key', it.key) : null,
          );
        }),
      );
      menu.scrollTop = 0;
      place();
    };
    const place = () => {
      const page = this.el.getBoundingClientRect();
      const [w, hh] = [menu.offsetWidth, menu.offsetHeight];
      const x = end ? at.right - w : at.left;
      const below = at.bottom + 6;
      // Under its button, or over it where there is no room (a button of the bar).
      const y = below + hh <= page.bottom - GAP ? below : Math.max(page.top + GAP, at.top - 6 - hh);
      menu.style.left = `${Math.min(Math.max(x, page.left + GAP), page.right - GAP - w)}px`;
      menu.style.top = `${y}px`;
    };
    document.body.append(menu);
    draw(items);
    menu.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    const away = (e: Event) => {
      if (
        menu.isConnected &&
        (menu.contains(e.target as Node) || anchor.contains(e.target as Node))
      )
        return;
      menu.remove();
      window.removeEventListener('pointerdown', away, true);
    };
    window.addEventListener('pointerdown', away, true);
  }
}

/** The editor's own signs, where the host has no drawing. */
const SIGNS: Record<string, string> = {
  sidebar: '▤',
  undo: '↶',
  redo: '↷',
  controls: '☰',
  close: '×',
  more: '⋯',
  pointer: '➤',
  lasso: '◌',
  brush: '◍',
  mesh: '◇',
  warp: '▦',
  rotate: '↻',
  play: '▶',
  pause: '❚❚',
  'key-previous': '|◂',
  'key-next': '▸|',
  timeline: '≡',
  pose: '◐',
  check: '✓',
  'pen-add': '+',
  'link-add': '⟷',
  swap: '⇄',
  'chevron-left': '‹',
  'chevron-right': '›',
};
