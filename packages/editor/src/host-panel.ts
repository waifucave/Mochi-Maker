/**
 * The editor inside another app's panel. An app that shows the editor in a panel of its own, next to its own work, puts
 * `window.mochiPanel` on the page before the editor starts. The editor then draws its panel layout (panel.ts): the model
 * fills the page, one bar of tools lies over it, and the palettes are cards that open when asked. Without it, in a browser
 * and in the desktop build, nothing of that is made.
 *
 * It says how the editor looks, never what it may do: files go through `window.mochiDesktop` as in the desktop build.
 */
export interface PanelHost {
  /** The host's interface language, e.g. ja-JP. Omit to use the browser language. */
  language?: string;
  /** The app's own drawing for a control, by name; null keeps the editor's sign. */
  icon?(name: string, size: number): Element | null;
}

export const panelHost = (): PanelHost | null =>
  (window as unknown as { mochiPanel?: PanelHost }).mochiPanel ?? null;
