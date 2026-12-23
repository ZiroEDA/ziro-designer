// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The controls a course page may point at, by name. A toolbar button is named by its toolbar id
 * (`data-tool-id`, set by ActionToolbar), and a dialog's parts by what they say, in English:
 * `dialog:Plot`, `button:Plot|Close`, `field:Copper Zone Properties|Net name:`, a settings page
 * `page:Board Setup|Net Classes`, a grid `grid:Board Setup|Netclasses` and a cell of it by its row's
 * first cell and its column, `cell:Board Setup|Netclasses|Power|Track Width`; and a board layer's row
 * is `layer:Edge.Cuts`. A menu is `menu:File`, and a line of an open one `item:Open Project...`. Everything else is in this table, so the page never sends a selector.
 */
import { _ } from '@ziroeda/wx/translation.js';
import type { LearnTarget } from './learn_protocol.js';

const TARGETS: Record<string, string> = {
  'home.newProjectTool': '[data-guide="manager-new"]',
  'home.files': '.ze-projecttree',
  'home.schematic': '[data-guide="launcher-schematic"]',
  'home.pcb': '[data-guide="launcher-pcb"]',
  'home.symbols': '[data-guide="launcher-symbols"]',
  'home.footprints': '[data-guide="launcher-footprints"]',
  'home.gerber': '[data-guide="launcher-gerber"]',
  'home.image': '[data-guide="launcher-image"]',
  'home.calculator': '[data-guide="launcher-calculator"]',
  'home.drawingsheet': '[data-guide="launcher-drawingsheet"]',
  'template.list': '.ze-tplsel-list',
  'template.default': '[data-guide="template-default"]',
  'template.ok': '[data-guide="template-ok"] > button:last-child',
  'template.cancel': '[data-guide="template-ok"] > button:first-child',
  'file.name': '.ze-chooser-name input',
  'file.save': '.ze-chooser-headerbar > .ze-btn.primary',
  message: '.ze-msgdlg',
  'pcb.trackWidth': '[data-guide="track-width"] > *',
  'window.home': '[data-guide="window-home"]',
  'window.schematic': '[data-guide="window-schematic"]',
  'window.pcb': '[data-guide="window-pcb"]',
  'window.symbols': '[data-guide="window-symbols"]',
  'window.footprints': '[data-guide="window-footprints"]',
  'menu.open': '.ze-menu.open > .ze-dropdown',
  'menu.sub': '.ze-menu.open .ze-submenu',
  'chooser.window': '.ze-symbol-chooser',
  'chooser.search': '.ze-symbol-chooser input',
  'fpassign.window': '.ze-fpassign',
  'fpassign.search': '.ze-fpassign .ze-search',
  'fpassign.selected': '.ze-fpassign-pane:not(.last) .ze-fpassign-row.selected',
  'fpassign.parts': 'section.ze-fpassign-pane:nth-of-type(2)',
  'fpassign.first': '.ze-fpassign-pane.last .ze-fpassign-row',
  'fpassign.ok': '.ze-fpassign .ze-modal-footer button:last-child',
};

const onScreen = (el: HTMLElement): boolean => el.checkVisibility({ visibilityProperty: true });

const says = (el: Element): string => el.textContent?.replace(/\s+/g, ' ').trim() ?? '';

const CONTROLS = 'input, textarea, select, [role="combobox"], .ze-combo';

/** The control a label names: the box inside it, or the nearest one to its right on its row. */
function labelled(dialog: HTMLElement, label: string): HTMLElement[] {
  for (const el of dialog.querySelectorAll<HTMLElement>('label, span, div')) {
    if (says(el) !== label || !onScreen(el)) continue;
    const own = (el.closest('label') ?? el).querySelector<HTMLElement>('input');
    if (own) return [own];
    const at = el.getBoundingClientRect();
    const mid = at.top + at.height / 2;
    const near = [...dialog.querySelectorAll<HTMLElement>(CONTROLS)]
      .filter(onScreen)
      .map((c) => ({ c, r: c.getBoundingClientRect() }))
      .filter(({ r }) => r.left >= at.left && r.top <= mid && r.bottom >= mid)
      .sort((a, b) => a.r.left - b.r.left)[0];
    if (near) return [near.c];
  }
  return [];
}

const rowsOf = (grid: HTMLTableElement): string[][] =>
  [...grid.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td, th')].map(says));

/** The grid named \a name, or its cell in the row starting with \a row under the heading \a col. */
function inGrid(dialog: HTMLElement, name: string, row?: string, col?: string): HTMLElement[] {
  const grid = [...dialog.querySelectorAll('table')].find(
    (t) => t.getAttribute('aria-label') === name && onScreen(t),
  );
  if (!grid) return [];
  if (row === undefined || col === undefined) return [grid];
  const r = rowsOf(grid).findIndex((cells) => cells[0] === row);
  const c = [...grid.querySelectorAll('thead th')].findIndex((h) => says(h) === _(col));
  const cell = grid.querySelectorAll('tbody tr')[r]?.querySelectorAll<HTMLElement>('td, th')[c];
  return cell ? [cell] : [];
}

/** `dialog:`, `button:`, `field:`, `page:`, `grid:`, `cell:`, `layer:`, `menu:` and
 * `item:` names; null for any other. */
function findNamed(id: string): HTMLElement[] | null {
  const [, kind, rest] =
    id.match(/^(dialog|button|field|page|grid|cell|layer|menu|item):(.+)$/) ?? [];
  if (!kind || !rest) return null;
  if (kind === 'menu')
    return [...document.querySelectorAll<HTMLElement>('.ze-menubar > .ze-menu')].filter(
      (m) => m.firstChild?.textContent === _(rest) && onScreen(m),
    );
  if (kind === 'item')
    return [...document.querySelectorAll<HTMLElement>('.ze-menu.open .ze-mitem')].filter((m) => {
      const label = m.querySelector('.lbl');
      return !!label && says(label) === _(rest) && onScreen(m);
    });
  if (kind === 'layer')
    return [...document.querySelectorAll<HTMLElement>('.ze-layer-row')].filter(
      (r) => says(r) === rest && onScreen(r),
    );
  const [title, label, row, col] = rest.split('|') as [string, ...(string | undefined)[]];
  const dialog = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find(
    (d) => d.getAttribute('aria-label') === _(title) && onScreen(d),
  );
  if (!dialog) return [];
  if (kind === 'dialog') return [dialog];
  const text = _(label ?? '');
  if (kind === 'field') return labelled(dialog, text);
  if (kind === 'page')
    return [...dialog.querySelectorAll<HTMLElement>('.ze-tree-item')].filter(
      (p) => says(p) === text && onScreen(p),
    );
  if (kind === 'grid' || kind === 'cell') return inGrid(dialog, text, row, col);
  // A button that is only a picture says its name to a screen reader.
  return [...dialog.querySelectorAll<HTMLElement>('button:not([role="tab"])')].filter(
    (b) => (says(b) || b.getAttribute('aria-label')) === text && onScreen(b),
  );
}

/** The controls on screen with this name; none when it is not showing. */
export function findTarget(id: string): HTMLElement[] {
  const named = findNamed(id);
  if (named) return named;
  const selector = Object.hasOwn(TARGETS, id)
    ? TARGETS[id]!
    : `#root [data-tool-id="${CSS.escape(id)}"]`;
  return [...document.querySelectorAll<HTMLElement>(selector)].filter(onScreen);
}

/** A box that takes typed text. */
export const isTextBox = (el: unknown): boolean =>
  el instanceof HTMLTextAreaElement ||
  (el instanceof HTMLInputElement && !/^(checkbox|radio|button|range|color)$/.test(el.type)) ||
  (el instanceof HTMLElement && el.isContentEditable);

/**
 * Press a control as the mouse would: over it (a menu line opens its submenu then), down (which
 * closes an open menu elsewhere), up and click. A disabled one is left alone.
 */
export function pressFor(id: string): void {
  const el = findTarget(id)[0];
  if (!el || (el as HTMLButtonElement).disabled) return;
  for (const type of ['mouseover', 'mousedown', 'mouseup'])
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
  el.click();
}

const isChecked = (el: HTMLElement): boolean =>
  el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio') && el.checked;

/** Every control in the table that is on screen, and those \a watch names: chosen or not, and what it says. */
/** The last tooltip of each button. */
const seenTitles = new WeakMap<HTMLElement, string>();

/**
 * The shortcut a control gives: a menu line's own column, or the end of the first line of a toolbar
 * button's tooltip, `Place Symbols (A)`.
 */
export function keyOf(el: HTMLElement): string | null {
  if (el.classList.contains('ze-mitem')) return el.querySelector('.sc')?.textContent || null;
  if (!el.hasAttribute('data-tool-id')) return null;
  // The app's own tooltip takes the title away while it shows it (tooltip.tsx).
  if (el.title) seenTitles.set(el, el.title);
  const line = (seenTitles.get(el) ?? '').split('\n')[0]!;
  return (
    line.match(
      /\(((?:(?:Ctrl|Shift|Alt)\+)*(?:\S|F\d{1,2}|Home|End|Ins|Del|Esc|Tab|Space))\)$/,
    )?.[1] ?? null
  );
}

export function readTargets(watch: readonly string[] = []): Record<string, LearnTarget> {
  const out: Record<string, LearnTarget> = {};
  for (const id of new Set([...Object.keys(TARGETS), ...watch])) {
    const el = findTarget(id)[0];
    if (!el) continue;
    const key = keyOf(el);
    out[id] = {
      on: el.classList.contains('active') || el.classList.contains('open') || isChecked(el),
      ...(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
        ? { value: el.value }
        : watch.includes(id)
          ? {
              value: (el instanceof HTMLTableElement
                ? rowsOf(el)
                    .map((r) => r.join('\t'))
                    .join('\n')
                : el.getAttribute('role') === 'dialog'
                  ? // What it shows, not what it keeps on a hidden page (a check's progress log).
                    el.innerText.replace(/\s+/g, ' ')
                  : // A list box also holds all its other choices, hidden, to stay as wide as the widest.
                    says(el.querySelector('.ze-combo-shown') ?? el)
              ).slice(0, 1000),
            }
          : {}),
      ...((el as HTMLButtonElement).disabled ? { disabled: true } : {}),
      ...(key ? { key } : {}),
    };
  }
  return out;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type Side = 'right' | 'left' | 'below' | 'above';

export interface CardSpot {
  left: number;
  top: number;
  /** Which side of the target the card is on; null when it stands alone. */
  side: Side | null;
  /** The pointer's place along the card's edge, from its top or left. */
  pointer: number;
}

/** [ours] The gap the card's pointer fills, and the card's margin to the window's edge. */
const GAP = 14;
const MARGIN = 12;

/**
 * Beside the target, on the first side with room, trying \a prefer first. With no target, or no
 * side with room, the window's bottom right corner.
 */
export function placeCard(
  target: Box | null,
  card: { width: number; height: number },
  view: { width: number; height: number; bottom: number },
  prefer: Side | null = null,
): CardSpot {
  const maxLeft = Math.max(MARGIN, view.width - card.width - MARGIN);
  const maxTop = Math.max(MARGIN, view.height - view.bottom - card.height - MARGIN);
  const clamp = (v: number, max: number) => Math.min(Math.max(v, MARGIN), max);
  if (target) {
    const midX = target.left + target.width / 2;
    // A pane taller than the card (the project files) is read from its top, so the card is there.
    const midY = target.top + Math.min(target.height, card.height) / 2;
    const spots: Record<Side, { left: number; top: number }> = {
      right: { left: target.left + target.width + GAP, top: midY - card.height / 2 },
      left: { left: target.left - GAP - card.width, top: midY - card.height / 2 },
      below: { left: midX - card.width / 2, top: target.top + target.height + GAP },
      above: { left: midX - card.width / 2, top: target.top - GAP - card.height },
    };
    const order: Side[] = ['right', 'left', 'below', 'above'];
    for (const side of prefer ? [prefer, ...order.filter((s) => s !== prefer)] : order) {
      const s = spots[side];
      const across = side === 'right' || side === 'left';
      const fits = across
        ? s.left >= MARGIN && s.left <= maxLeft
        : s.top >= MARGIN && s.top <= maxTop;
      if (!fits) continue;
      const left = across ? s.left : clamp(s.left, maxLeft);
      const top = across ? clamp(s.top, maxTop) : s.top;
      const along = across ? midY - top : midX - left;
      const edge = across ? card.height : card.width;
      return { left, top, side, pointer: Math.min(Math.max(along, GAP), edge - GAP) };
    }
  }
  return { left: maxLeft, top: maxTop, side: null, pointer: 0 };
}
