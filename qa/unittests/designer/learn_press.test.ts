// @vitest-environment happy-dom
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/** The Learn guide pressing a control for the student (designer/src/learn/learn_targets.ts). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isTextBox, keyOf, pressFor } from '@ziroeda/designer/src/learn/learn_targets.js';

let heard: string[] = [];
beforeEach(() => {
  heard = [];
  document.body.innerHTML =
    '<div id="root"><button data-tool-id="erc">a</button><button data-tool-id="undo" disabled>b</button></div>';
  // happy-dom lays nothing out, so everything is on screen.
  HTMLElement.prototype.checkVisibility = () => true;
  for (const type of ['mouseover', 'mousedown', 'mouseup', 'click'])
    document.body.addEventListener(type, (e) => heard.push(e.type));
});
afterEach(() => {
  document.body.replaceWith(document.createElement('body'));
});

describe('pressFor', () => {
  it('goes over the control, down, up and clicks, once each', () => {
    pressFor('erc');
    expect(heard).toEqual(['mouseover', 'mousedown', 'mouseup', 'click']);
  });
  it('leaves a disabled control, and one that is not there, alone', () => {
    pressFor('undo');
    pressFor('nothing');
    expect(heard).toEqual([]);
  });
});

describe('the space bar', () => {
  const box = (html: string): Element | null => {
    const d = document.createElement('div');
    d.innerHTML = html;
    return d.firstElementChild;
  };
  it('belongs to a box that takes text, and to no other control', () => {
    expect(isTextBox(box('<input>'))).toBe(true);
    expect(isTextBox(box('<input type="search">'))).toBe(true);
    expect(isTextBox(box('<textarea></textarea>'))).toBe(true);
    expect(isTextBox(box('<input type="checkbox">'))).toBe(false);
    expect(isTextBox(box('<button>x</button>'))).toBe(false);
    expect(isTextBox(null)).toBe(false);
  });
});

describe('the shortcut a control gives', () => {
  const tool = (title: string): HTMLElement => {
    const b = document.createElement('button');
    b.setAttribute('data-tool-id', 'x');
    b.title = title;
    return b;
  };
  it('is the end of the first line of its tooltip', () => {
    expect(keyOf(tool('Place Symbols\t(A)\nAdd symbols'))).toBe('A');
    expect(keyOf(tool('Draw Filled Zones (Ctrl+Shift+Z)'))).toBe('Ctrl+Shift+Z');
    expect(keyOf(tool('Update PCB from Schematic... (F8)'))).toBe('F8');
    expect(keyOf(tool('Zoom In (Ctrl++)'))).toBe('Ctrl++');
  });
  it('is not a remark in brackets, nor one on the second line', () => {
    expect(keyOf(tool('Page Settings...'))).toBeNull();
    expect(keyOf(tool('Show Grid (dots)'))).toBeNull();
    expect(keyOf(tool('Draw Rectangles\nHold a key (A)'))).toBeNull();
  });
  it('is kept while the tooltip has taken the title away', () => {
    const b = tool('Draw Wires\t(W)');
    expect(keyOf(b)).toBe('W');
    b.removeAttribute('title');
    expect(keyOf(b)).toBe('W');
  });
  it('is the shortcut column of a menu line', () => {
    const line = document.createElement('div');
    line.className = 'ze-mitem';
    line.innerHTML = '<span class="lbl">3D Viewer</span><span class="sc">Alt+3</span>';
    expect(keyOf(line)).toBe('Alt+3');
  });
});

describe('the project the guide is told about', () => {
  it('is the one the project manager shows while that is the view', () => {
    // An editor keeps the project it last held, so the manager's own must come first there.
    const app = readFileSync(join(__dirname, '../../../designer/src/App.tsx'), 'utf8');
    expect(app).toContain(
      "project={(view === 'home' ? homeProject : projectName || homeProject) || null}",
    );
  });
});
