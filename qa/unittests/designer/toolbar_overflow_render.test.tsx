// @vitest-environment happy-dom
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * Where a toolbar that does not fit is cut (`SetOverflowVisible( !GetToolBarFits() )`), on a
 * rendered bar. `toolbar_overflow.test.ts` pins the arithmetic (`visibleCount`); this pins what it
 * is fed. The overflow pass measures the bar's items (`[data-tbi]`) and the cut is a count of
 * ENTRIES, so every entry must be an item: plain buttons were not, the measurement saw only the
 * separators, and the schematic's top toolbar kept 6 of its 33 buttons below ~1150px - in every
 * tile of the window dock's side by side, where no bar is wide.
 *
 * happy-dom lays nothing out, so the geometry is stated: every button 26px, every separator 8px,
 * left to right in the bar.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { Toolbar } from '@ziroeda/common/tool/action_toolbar.js';
import type { ToolEntry } from '@ziroeda/common/tool/action_toolbar_types.js';

const BUTTON = 26;
const SEP = 8;

const btn = (i: number): ToolEntry => ({ id: `tool${i}`, icon: 'zoom_in', title: `Tool ${i}` });
// 10 buttons, a separator after the 2nd and the 4th: 12 entries, 276px.
const ENTRIES: ToolEntry[] = [
  btn(0),
  btn(1),
  'sep',
  btn(2),
  btn(3),
  'sep',
  ...[4, 5, 6, 7, 8, 9].map(btn),
];

let barWidth = 0;
const realRect = HTMLElement.prototype.getBoundingClientRect;
const realClient = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');

/** The box of a bar child: laid out after its preceding siblings. */
function childRect(el: HTMLElement): DOMRect {
  let left = 0;
  for (let c = el.parentElement!.firstElementChild; c && c !== el; c = c.nextElementSibling)
    left += c.classList.contains('ze-sep') ? SEP : BUTTON;
  const width = el.classList.contains('ze-sep') ? SEP : BUTTON;
  return {
    left,
    right: left + width,
    top: 0,
    bottom: 26,
    width,
    height: 26,
    x: left,
    y: 0,
  } as DOMRect;
}

beforeEach(() => {
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement): DOMRect {
    if (this.classList.contains('ze-toolbar'))
      return {
        left: 0,
        right: barWidth,
        top: 0,
        bottom: 26,
        width: barWidth,
        height: 26,
        x: 0,
        y: 0,
      } as DOMRect;
    if (this.parentElement?.classList.contains('ze-toolbar')) return childRect(this);
    return realRect.call(this);
  };
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('ze-toolbar') ? barWidth : 0;
    },
  });
});

afterEach(() => {
  cleanup();
  HTMLElement.prototype.getBoundingClientRect = realRect;
  if (realClient) Object.defineProperty(HTMLElement.prototype, 'clientWidth', realClient);
  else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
});

const shownTools = (c: HTMLElement): string[] =>
  [...c.querySelectorAll('.ze-toolbar > button:not(.ze-tb-overflow)')].map(
    (b) => b.getAttribute('aria-label') ?? '',
  );

describe('a toolbar too narrow for its tools', () => {
  it('keeps every tool that fits before the chevron, buttons counted, not only separators', () => {
    // 200px, less the 16px chevron: room for 184. Tools end at 26 52 60| 86 112 120| 146 172 198:
    // the eight entries up to 172 fit - six buttons.
    barWidth = 200;
    const { container } = render(
      <Toolbar entries={ENTRIES} app="eeschema" orientation="horizontal" />,
    );

    expect(shownTools(container)).toHaveLength(6);
    expect(container.querySelector('.ze-tb-overflow')).not.toBeNull();
  });

  it('shows every tool, and no chevron, when they all fit', () => {
    barWidth = 400;
    const { container } = render(
      <Toolbar entries={ENTRIES} app="eeschema" orientation="horizontal" />,
    );

    expect(shownTools(container)).toHaveLength(10);
    expect(container.querySelector('.ze-tb-overflow')).toBeNull();
  });
});
