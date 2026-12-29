/**
 * The palettes as cards over the canvas, for the panel layout (panel.ts). It stands in for the dock: everything that shows,
 * hides or toggles a palette goes on asking the dock, and gets a card. A card holds the palettes that belong together,
 * one at a time. In a narrow panel one card is open, a sheet from below; in a wide one, one at each side. Nothing of the
 * arrangement is kept, and the stored layout of the browser build is neither read nor changed.
 */
import { panelText as tr } from './panel-text.js';
import { Dock } from './dock.js';
import { fill, h } from './dom.js';

export type Side = 'left' | 'right' | 'bottom';

interface Card {
  id: string;
  side: Side;
  tabs: string[];
}

/** Which palettes share a card, and where it lies in a wide panel. */
export const CARDS: readonly Card[] = [
  { id: 'parts', side: 'left', tabs: ['parts', 'deformer', 'drawOrder'] },
  { id: 'values', side: 'right', tabs: ['parameter', 'expression'] },
  { id: 'options', side: 'right', tabs: ['inspector', 'toolDetails'] },
  { id: 'timeline', side: 'bottom', tabs: ['timeline', 'scene', 'template'] },
  { id: 'art', side: 'right', tabs: ['art', 'preview', 'project'] },
  { id: 'record', side: 'right', tabs: ['history', 'validation', 'log'] },
];

/** Narrower than this, one card at a time, from below. */
export const NARROW = 760;

export class CardDock extends Dock {
  readonly layer = h('div.cards');
  /** The open card of each side. */
  private readonly open = new Map<Side, string>();
  /** The palette each card shows. */
  private readonly tab = new Map<string, string>(CARDS.map((c) => [c.id, c.tabs[0]!]));
  private readonly els = new Map<string, HTMLElement>();
  private readonly sizes = new ResizeObserver(() => this.onResize());
  /** The panel's width, as last laid out. */
  width = 0;
  /** Draws a sign (the panel's icons). */
  sign: (name: string, size: number) => Node = () => document.createTextNode('');

  constructor(view: HTMLElement) {
    super(view, false);
  }

  get narrow(): boolean {
    return this.width < NARROW;
  }

  private cardOf(palette: string): Card | undefined {
    return CARDS.find((c) => c.tabs.includes(palette));
  }

  isOpen(card: string): boolean {
    return [...this.open.values()].includes(card);
  }

  /** The open cards' elements, by side. */
  shown(): [Side, HTMLElement][] {
    return [...this.open].map(([side, id]) => [side, this.els.get(id)!]);
  }

  override isShown(palette: string): boolean {
    const c = this.cardOf(palette);
    return c !== undefined && this.isOpen(c.id) && this.tab.get(c.id) === palette;
  }

  override show(palette: string): void {
    const c = this.cardOf(palette);
    if (!c) return;
    this.tab.set(c.id, palette);
    this.openCard(c);
  }

  override hide(palette: string): void {
    const c = this.cardOf(palette);
    if (c) this.closeCard(c.id);
  }

  override setHideAll(on: boolean): void {
    if (!on) return;
    this.open.clear();
    this.changed();
  }

  /** Animating, the timeline is what one works in: it opens with that workspace, and goes with it. */
  override switchTo(id: string): void {
    const was = this.activeId;
    super.switchTo(id);
    if (this.activeId === was) return;
    if (this.activeId === 'animation') this.show('timeline');
    else this.hide('timeline');
  }

  /** Opens a card at the palette it showed last, or closes it. */
  toggleCard(id: string): void {
    const c = CARDS.find((x) => x.id === id);
    if (!c) return;
    if (this.isOpen(id)) this.closeCard(id);
    else this.openCard(c);
  }

  private openCard(c: Card): void {
    // A narrow panel has room for one, the one asked for last.
    // The one asked for last is the last in the map: it stays when the panel gets narrow.
    if (this.narrow) this.open.clear();
    this.open.delete(c.side);
    this.open.set(c.side, c.id);
    this.changed();
  }

  closeCard(id: string): void {
    for (const [side, open] of this.open) if (open === id) this.open.delete(side);
    this.changed();
  }

  /** Makes room for something else at a side (all of them in a narrow panel, which has one). */
  clear(side: Side): void {
    if (this.narrow ? this.open.size === 0 : !this.open.has(side)) return;
    if (this.narrow) this.open.clear();
    else this.open.delete(side);
    this.changed();
  }

  /** The panel has another width now. */
  resized(width: number): void {
    const was = this.narrow;
    this.width = width;
    if (this.narrow && !was && this.open.size > 1) {
      const last = [...this.open].at(-1)!;
      this.open.clear();
      this.open.set(...last);
      this.changed();
    }
    this.layer.classList.toggle('narrow', this.narrow);
  }

  /** A card's rarer settings, shown when asked: what they are called, for the cards that have some. */
  private readonly details = new Map([['timeline', tr('Motion settings')]]);

  override render(): void {
    this.sizes.disconnect();
    fill(
      this.layer,
      [...this.open].map(([side, id]) =>
        this.card(
          CARDS.find((c) => c.id === id)!,
          side,
        ),
      ),
    );
    this.onResize();
    // A list fills after it is shown, and a card is as high as what it holds.
    for (const [, el] of this.shown()) this.sizes.observe(el);
  }

  private card(c: Card, side: Side): HTMLElement {
    const at = this.tab.get(c.id)!;
    const palette = this.palettes.get(at);
    const tabs = c.tabs.filter((t) => this.palettes.has(t));
    if (palette) queueMicrotask(() => palette.el.dispatchEvent(new Event('shown')));
    const el = h(
      'section.card',
      { dataset: { card: c.id, side }, 'aria-label': tr(palette?.title ?? c.id) },
      h(
        'header.card-head',
        h(
          'div.card-tabs',
          { role: 'tablist' },
          tabs.map((t) =>
            h(
              'button.dock-tab',
              {
                class: t === at ? 'on' : '',
                role: 'tab',
                'aria-selected': t === at ? 'true' : 'false',
                dataset: { tab: t },
                on: { click: () => this.show(t) },
              },
              tr(this.palettes.get(t)!.title),
            ),
          ),
        ),
        this.details.has(at)
          ? h(
              'button.card-close.card-details',
              {
                title: this.details.get(at)!,
                'aria-label': this.details.get(at)!,
                dataset: { testid: `card-details-${c.id}` },
                on: { click: () => el.classList.toggle('detailed') },
              },
              this.sign('controls', 16),
            )
          : null,
        h(
          'button.card-close',
          {
            title: tr('Close'),
            'aria-label': tr('Close'),
            dataset: { testid: `card-close-${c.id}` },
            on: { click: () => this.closeCard(c.id) },
          },
          this.sign('close', 16),
        ),
      ),
      h('div.card-body', palette?.el ?? null),
    );
    this.els.set(c.id, el);
    return el;
  }
}
