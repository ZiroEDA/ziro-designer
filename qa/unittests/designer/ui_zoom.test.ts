// @vitest-environment happy-dom
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * A small screen opens zoomed out (designer/src/ui/ui_zoom.ts): which screens get which zoom, the
 * coordinates the page reads under it, and the tree's viewport units.
 *
 * The coordinate half stands in for Chrome with stubs shaped like Chrome's: getters on
 * MouseEvent.prototype, a rect the root zoom has already shrunk. The real thing was checked in
 * headless Chrome 153 (a 1280 x 600 window on a 1280 x 720 screen against a 1600 x 750 one on a
 * large screen: the same innerWidth, the same canvas sizes, and a click on the board selecting the
 * same item). The prototype patches stay for the rest of this file, which is why it is its own.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  GetUiZoom,
  installUiZoom,
  SetUiZoom,
  UiZoomForScreen,
} from '@ziroeda/designer/src/ui/ui_zoom.js';

// happy-dom's import.meta.url is not a file: URL; qa's tests run from qa/.
const ROOT = resolve(process.cwd(), '..');

describe('UiZoomForScreen', () => {
  // [screen as the browser reports it at 100 %, the zoom, what it is]
  const TABLE: [number, number, number, string][] = [
    [1920, 1080, 1, '1920 x 1080 at 100 %'],
    [1680, 1050, 1, '1680 x 1050'],
    [1600, 900, 1, '1600 x 900'],
    [1440, 900, 1, '1440 x 900 (MacBook Air)'],
    [1536, 864, 0.9, '1920 x 1080 at 125 %'],
    [1280, 800, 0.8, '1280 x 800'],
    [1366, 768, 0.8, '1366 x 768'],
    [1280, 720, 0.8, '1920 x 1080 at 150 %'],
    [1093, 614, 0.67, '1366 x 768 at 125 %: 900 high would need 68 %'],
    [1024, 768, 0.8, '1024 x 768: 1280 wide needs 80 %'],
    [800, 600, 0.67, 'too small for any step: the last one'],
  ];

  for (const [w, h, zoom, what] of TABLE) {
    it(`${what} opens at ${zoom * 100} %`, () => {
      expect(UiZoomForScreen(w, h, false)).toBe(zoom);
    });
  }

  it('a step holds at exactly its size and not a pixel under it', () => {
    // 720 high at 80 % is 900 page pixels, the fit; 719 is not, and falls to 75 %.
    expect(UiZoomForScreen(1280, 720, false)).toBe(0.8);
    expect(UiZoomForScreen(1280, 719, false)).toBe(0.75);
    // 1152 wide at 90 % is 1280.
    expect(UiZoomForScreen(1152, 1080, false)).toBe(0.9);
    expect(UiZoomForScreen(1151, 1080, false)).toBe(0.8);
  });

  it('never zooms a device whose primary pointer is a finger', () => {
    expect(UiZoomForScreen(1280, 720, true)).toBe(1);
    expect(UiZoomForScreen(390, 844, true)).toBe(1);
  });

  it('never zooms when there is no screen to read', () => {
    expect(UiZoomForScreen(0, 0, false)).toBe(1);
    expect(UiZoomForScreen(Number.NaN, 720, false)).toBe(1);
  });
});

/** A MouseEvent shaped like Chrome's: its coordinates and isTrusted are getters on the prototype. */
const inits = new WeakMap<object, { init: Record<string, number>; trusted: boolean }>();
class ChromeMouseEvent extends Event {}
Object.defineProperty(ChromeMouseEvent.prototype, 'isTrusted', {
  configurable: true,
  get(this: object) {
    return inits.get(this)?.trusted ?? false;
  },
});
for (const name of ['clientX', 'clientY', 'x', 'y', 'pageX', 'pageY', 'offsetX', 'offsetY']) {
  Object.defineProperty(ChromeMouseEvent.prototype, name, {
    configurable: true,
    get(this: object) {
      return inits.get(this)?.init[name] ?? 0;
    },
  });
}
function chromeEvent(aInit: Record<string, number>, aTrusted: boolean): MouseEvent {
  const ev = new ChromeMouseEvent('mousemove');
  inits.set(ev, { init: aInit, trusted: aTrusted });
  return ev as unknown as MouseEvent;
}

describe('the readings under a zoom', () => {
  const realMouseEvent = globalThis.MouseEvent;
  const realRect = Element.prototype.getBoundingClientRect;
  const realRects = Element.prototype.getClientRects;
  const realFromPoint = Document.prototype.elementFromPoint;
  const realAllFromPoint = Document.prototype.elementsFromPoint;
  const realRangeRect = Range.prototype.getBoundingClientRect;
  const htmlProto = Object.getPrototypeOf(document.documentElement) as object;
  const asked: [number, number][] = [];

  beforeAll(() => {
    // What Chrome answers under `zoom: 0.8` on the root (measured on Chrome 153): a 200 x 100 box
    // at page (100, 50) comes back as the 160 x 80 it covers on screen at (80, 40).
    Element.prototype.getBoundingClientRect = () => new DOMRect(80, 40, 160, 80);
    Element.prototype.getClientRects = () =>
      [new DOMRect(80, 40, 160, 80)] as unknown as DOMRectList;
    Document.prototype.elementFromPoint = function elementFromPoint(x: number, y: number) {
      asked.push([x, y]);
      return null;
    };
    Document.prototype.elementsFromPoint = function elementsFromPoint(x: number, y: number) {
      asked.push([x, y]);
      return [];
    };
    Range.prototype.getBoundingClientRect = () => new DOMRect(80, 40, 160, 80);
    // The root's client box is the viewport, which Chrome reports in screen pixels under a root
    // zoom (measured: 1000 x 700 for a 1000 x 700 window at 0.8, where every other element's
    // client size is in page pixels).
    Object.defineProperty(htmlProto, 'clientWidth', { configurable: true, get: () => 1000 });
    Object.defineProperty(htmlProto, 'clientHeight', { configurable: true, get: () => 700 });
    (globalThis as { MouseEvent: unknown }).MouseEvent = ChromeMouseEvent;
    SetUiZoom(0.8);
  });

  afterAll(() => {
    SetUiZoom(1);
    (globalThis as { MouseEvent: unknown }).MouseEvent = realMouseEvent;
    Element.prototype.getBoundingClientRect = realRect;
    Element.prototype.getClientRects = realRects;
    Document.prototype.elementFromPoint = realFromPoint;
    Document.prototype.elementsFromPoint = realAllFromPoint;
    Range.prototype.getBoundingClientRect = realRangeRect;
    delete (htmlProto as { clientWidth?: number }).clientWidth;
    delete (htmlProto as { clientHeight?: number }).clientHeight;
  });

  it('puts the zoom on the root, and --ui-zoom beside it for the viewport units', () => {
    expect(document.documentElement.style.getPropertyValue('zoom')).toBe('0.8');
    expect(document.documentElement.style.getPropertyValue('--ui-zoom')).toBe('0.8');
    expect(GetUiZoom()).toBe(0.8);
  });

  it('reads an element rect in page pixels, as the browser zoom reports it', () => {
    const r = document.createElement('div').getBoundingClientRect();
    expect([r.x, r.y, r.width, r.height]).toStrictEqual([100, 50, 200, 100]);
  });

  it('reads each client rect in page pixels, and the list still answers item()', () => {
    const l = document.createElement('div').getClientRects();
    expect(l.length).toBe(1);
    expect(l.item(0)?.width).toBe(200);
    expect(l[0]?.x).toBe(100);
  });

  it('reads a text range in page pixels too', () => {
    const r = Range.prototype.getBoundingClientRect.call(document.createRange());
    expect([r.x, r.y, r.width, r.height]).toStrictEqual([100, 50, 200, 100]);
  });

  it("reads the root's client box, which is the window, in page pixels", () => {
    expect(document.documentElement.clientWidth).toBe(1250);
    expect(document.documentElement.clientHeight).toBe(875);
  });

  it('reads a mouse position from the browser in page pixels', () => {
    const ev = chromeEvent({ clientX: 120, clientY: 60, offsetX: 40, pageX: 120, x: 120 }, true);
    expect([ev.clientX, ev.clientY, ev.offsetX, ev.pageX, ev.x]).toStrictEqual([
      150, 75, 50, 150, 150,
    ]);
  });

  it('leaves an event a script built alone: its numbers were page pixels already', () => {
    const ev = chromeEvent({ clientX: 120, clientY: 60 }, false);
    expect([ev.clientX, ev.clientY]).toStrictEqual([120, 60]);
  });

  it('reports the window in page pixels and the pixel ratio times the zoom', () => {
    // happy-dom's window is 1024 x 768 at a ratio of 1.
    expect(window.innerWidth).toBe(1280);
    expect(window.innerHeight).toBe(960);
    expect(window.devicePixelRatio).toBeCloseTo(0.8, 12);
  });

  it('hands a hit test the screen point for a page point', () => {
    // Called through Document.prototype, where Chrome keeps it: happy-dom's document inherits
    // it from another copy of the class.
    // Each wrapper once called itself until the stack ran out: see ui_zoom.ts.
    Document.prototype.elementFromPoint.call(document, 150, 75);
    expect(asked.at(-1)).toStrictEqual([120, 60]);
    Document.prototype.elementsFromPoint.call(document, 50, 25);
    expect(asked.at(-1)).toStrictEqual([40, 20]);
  });

  it('is a pass-through again at 1, and takes the zoom off the root', () => {
    SetUiZoom(1);
    try {
      const r = document.createElement('div').getBoundingClientRect();
      expect(r.width).toBe(160);
      expect(window.innerWidth).toBe(1024);
      expect(window.devicePixelRatio).toBe(1);
      expect(chromeEvent({ clientX: 120 }, true).clientX).toBe(120);
      expect(document.documentElement.style.getPropertyValue('zoom')).toBe('');
      expect(document.documentElement.style.getPropertyValue('--ui-zoom')).toBe('');
    } finally {
      SetUiZoom(0.8);
    }
  });

  it('follows the window to another screen', () => {
    const realScreen = Object.getOwnPropertyDescriptor(window, 'screen');
    const setScreen = (w: number, h: number) =>
      Object.defineProperty(window, 'screen', {
        configurable: true,
        value: { width: w, height: h },
      });
    const resizes: number[] = [];
    const onResize = () => resizes.push(window.innerWidth);
    try {
      setScreen(1280, 720);
      installUiZoom();
      expect(GetUiZoom()).toBe(0.8);

      window.addEventListener('resize', onResize);
      setScreen(1920, 1080);
      window.dispatchEvent(new Event('resize'));
      expect(GetUiZoom()).toBe(1);
      // The page's own listeners hear it twice, both times reading the new window: once from
      // the resize this sent after changing the readings, once from the resize that moved it.
      expect(resizes).toStrictEqual([1024, 1024]);
    } finally {
      window.removeEventListener('resize', onResize);
      if (realScreen) Object.defineProperty(window, 'screen', realScreen);
      else delete (window as { screen?: unknown }).screen;
      SetUiZoom(0.8);
    }
  });
});

/*
 * Viewport units. Under `zoom: 0.8` on the root, `100vh` is 80 % of the window: Chrome resolves it
 * against the viewport and then zooms it like any other length (measured: a 100vw x 100vh box drew
 * 800 x 560 in a 1000 x 700 window). Every one is divided by --ui-zoom, inside a math function so
 * the division is legal CSS. The rule is per occurrence, so the check is too.
 */
const UNIT = /(\d*\.?\d+)(vh|vw|dvh|svh|lvh|vmin|vmax)\b/g;
const DIVIDED = ' / var(--ui-zoom, 1)';

/** Comments blanked to spaces, so an offset in the result is the same offset in the source. */
function code(aText: string, aCss: boolean): string {
  const re = aCss ? /\/\*[\s\S]*?\*\//g : /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
  return aText.replace(re, (m) => m.replace(/[^\n]/g, ' '));
}

/** Every viewport unit in `aText` not divided by --ui-zoom inside calc/min/max/clamp. */
function undivided(aText: string, aCss: boolean): string[] {
  const src = code(aText, aCss);
  const out: string[] = [];
  for (const m of src.matchAll(UNIT)) {
    const at = m.index ?? 0;
    if (/[\w$.#-]/.test(src[at - 1] ?? ' ')) continue; // part of a name: `h100vh`, `#5vh`
    const end = at + m[0].length;
    const before = src.slice(0, at);
    const value = before.slice(
      Math.max(
        before.lastIndexOf(':'),
        before.lastIndexOf(';'),
        before.lastIndexOf('{'),
        before.lastIndexOf("'"),
      ) + 1,
    );
    let depth = 0;
    for (const ch of value) depth += ch === '(' ? 1 : ch === ')' ? -1 : 0;
    const inMath = depth > 0 && /(calc|min|max|clamp)\(/.test(value);
    if (!inMath || src.slice(end, end + DIVIDED.length) !== DIVIDED) {
      out.push(`${before.split('\n').length}: ${m[0]}`);
    }
  }
  return out;
}

function sources(): string[] {
  return execFileSync('git', ['ls-files', '*.css', '*.ts', '*.tsx'], {
    cwd: ROOT,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean)
    .filter((f) => !f.startsWith('docs/') && !f.startsWith('qa/'))
    .filter((f) => !/__tests__\/|\.test\.tsx?$/.test(f));
}

describe('viewport units follow the zoom', () => {
  it('every vh and vw in the tree is divided by --ui-zoom', () => {
    const bad: string[] = [];
    for (const f of sources()) {
      const text = readFileSync(join(ROOT, f), 'utf8');
      for (const hit of undivided(text, f.endsWith('.css'))) bad.push(`${f}:${hit}`);
    }
    expect(bad).toStrictEqual([]);
  });

  it('main.tsx puts the zoom in force before the first render', () => {
    // Anything measured before it - a canvas sized, a popup placed - would be in the wrong pixels.
    const main = readFileSync(join(ROOT, 'designer/src/main.tsx'), 'utf8');
    const install = main.indexOf('\ninstallUiZoom();');
    expect(install).toBeGreaterThan(-1);
    expect(install).toBeLessThan(main.indexOf('createRoot(root)'));
  });

  it('the app root that fills the window is one of them', () => {
    // The restore screen's `.ze-app` was `height: 100vh`: under 80 % it filled 80 % of the window.
    const app = readFileSync(join(ROOT, 'designer/src/App.tsx'), 'utf8');
    expect(app).toContain(`style={{ height: 'calc(100vh${DIVIDED})' }}`);
  });

  describe('the scanner itself', () => {
    it('finds a bare unit, in CSS and in a style object', () => {
      expect(undivided('.a { max-height: 90vh; }', true)).toStrictEqual(['1: 90vh']);
      expect(undivided("const s = { maxHeight: '92vh' };", false)).toStrictEqual(['1: 92vh']);
    });

    it('finds a division with nothing around it, which CSS drops', () => {
      expect(undivided('.a { max-height: 90vh / var(--ui-zoom, 1); }', true)).toStrictEqual([
        '1: 90vh',
      ]);
    });

    it('finds an undivided unit inside a calc', () => {
      expect(undivided('.a { max-height: calc(100vh - 8px); }', true)).toStrictEqual(['1: 100vh']);
    });

    it('passes the divided forms, in calc and inside min() and clamp()', () => {
      expect(undivided(`.a { height: calc(100vh${DIVIDED} - 8px); }`, true)).toStrictEqual([]);
      expect(undivided(`.a { width: min(1203px, 92vw${DIVIDED}); }`, true)).toStrictEqual([]);
      expect(undivided(`.a { padding: clamp(48px, 10vh${DIVIDED}, 140px); }`, true)).toStrictEqual(
        [],
      );
    });

    it('skips comments, which is where the tree mentions old values', () => {
      expect(undivided('/* was max-height: 40vh */ .a {}', true)).toStrictEqual([]);
      expect(undivided('// a `60vh` cap\nconst a = 1;', false)).toStrictEqual([]);
    });

    it('reaches the files the units are in', () => {
      // It walked an empty list once, and passed: an empty list has no bad units either.
      const files = sources();
      expect(files).toContain('common/widgets/shell.css');
      expect(files).toContain('designer/src/App.tsx');
      const shell = readFileSync(join(ROOT, 'common/widgets/shell.css'), 'utf8');
      expect(code(shell, true).match(UNIT)?.length ?? 0).toBeGreaterThan(20);
    });
  });
});
