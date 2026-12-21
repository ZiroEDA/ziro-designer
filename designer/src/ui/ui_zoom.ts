// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * Not KiCad's: on a small screen the interface opens already zoomed out, the way the user would
 * zoom it with Ctrl -.
 *
 * KiCad's frames assume a desktop screen, and a browser takes another ~100 px off the top for
 * its tabs and address bar. On a 1366 x 768 laptop, or a 1920 x 1080 one at Windows' 150 % (which
 * the browser sees as 1280 x 720), the project manager shows two of its eight launchers above the
 * fold and the PCB editor's Appearance panel shows one layer. People were fixing it by hand with
 * Ctrl -.
 *
 * A page cannot set the browser's zoom. CSS `zoom` on `<html>` draws the same picture, but it does
 * not tell the page's own scripts: under it, getBoundingClientRect and a mouse event's clientX come
 * back in screen pixels while clientWidth, ResizeObserver and every `left:` a script sets stay in
 * the page's unzoomed pixels. A canvas sizes itself from one and reads the mouse from the other
 * (common/draw_panel_gal.ts GetClientSize against the canvas rect), and every popup is placed from
 * a rect. So this also makes those readings what the browser's OWN zoom reports: rects, mouse
 * positions and innerWidth/innerHeight in page pixels, and devicePixelRatio multiplied by the
 * zoom, so a canvas sizes its backing store to the device pixels it really covers. The app already
 * runs under browser zoom, so under this one it reads nothing it has not read before.
 *
 * Viewport units are the one thing CSS cannot be told: `100vh` under `zoom: 0.8` is 80 % of the
 * window. Every `vh` and `vw` in the tree is divided by `--ui-zoom`, which this sets, and
 * qa/unittests/designer/ui_zoom.test.ts holds the tree to that.
 *
 * The zoom is chosen from the SCREEN, not the window. Chrome's `screen.width` does not move with its
 * own zoom, so Ctrl + and Ctrl - keep working and multiply with this rather than being undone by
 * it; and a window somebody made small on a large screen is left as they made it.
 */

/**
 * Chrome's own page-zoom steps from 100 % down, in percent - the levels Ctrl - steps through - so
 * the app lands where the user would have put it by hand.
 */
export const UI_ZOOM_STEPS_PERCENT = [100, 90, 80, 75, 67] as const;

/**
 * [ours] The smallest screen, in CSS pixels at 100 %, the frames are left at 100 % on. Chosen, not
 * measured from KiCad: 900 keeps the 1440 x 900 and 1600 x 900 laptops at 100 %, puts 1920 x 1080
 * at 125 % (1536 x 864) on 90 % and 1366 x 768 or 1280 x 720 on 80 %.
 */
export const UI_ZOOM_FIT_WIDTH = 1280;
export const UI_ZOOM_FIT_HEIGHT = 900;

/**
 * The zoom for a screen of `aWidth` x `aHeight` CSS pixels: the largest step at which the screen
 * holds UI_ZOOM_FIT_WIDTH x UI_ZOOM_FIT_HEIGHT page pixels, never below the last step. 1 when the
 * primary pointer is a finger: a phone or a tablet, which the desktop gate turns away or lets
 * through as it is, and whose card must not shrink. (Not `any-pointer: fine`, which plenty of
 * phones claim - designer/src/mobile/useDesktopGate.ts dropped it for that.)
 */
export function UiZoomForScreen(aWidth: number, aHeight: number, aTouchPrimary: boolean): number {
  if (aTouchPrimary || !(aWidth > 0) || !(aHeight > 0)) return 1;

  // In whole percent: exact at every boundary, rather than resting on how a division by 0.67
  // happens to round. (Over every screen side from 300 to 1300 px the two agree.)
  for (const step of UI_ZOOM_STEPS_PERCENT) {
    if (aWidth * 100 >= UI_ZOOM_FIT_WIDTH * step && aHeight * 100 >= UI_ZOOM_FIT_HEIGHT * step)
      return step / 100;
  }

  return (UI_ZOOM_STEPS_PERCENT.at(-1) ?? 100) / 100;
}

let s_zoom = 1;
let s_patched = false;
let s_listening = false;

/** The zoom in force: 1 unless a small screen asked for less. */
export function GetUiZoom(): number {
  return s_zoom;
}

/** A screen-pixel reading in page pixels. */
const toPage = (aValue: number): number => (s_zoom === 1 ? aValue : aValue / s_zoom);

function rectToPage(aRect: DOMRect): DOMRect {
  if (s_zoom === 1) return aRect;
  return new DOMRect(
    aRect.x / s_zoom,
    aRect.y / s_zoom,
    aRect.width / s_zoom,
    aRect.height / s_zoom,
  );
}

function rectListToPage(aList: DOMRectList): DOMRectList {
  if (s_zoom === 1) return aList;
  const rects = Array.from(aList, rectToPage);
  return Object.assign(rects, {
    item: (aIndex: number) => rects[aIndex] ?? null,
  }) as unknown as DOMRectList;
}

/**
 * `aName`'s descriptor on `aTarget` or the nearest prototype that has one. Chrome puts the window's
 * attributes on the window itself (WebIDL [Global]); other implementations on its prototype.
 */
function findDescriptor(aTarget: object, aName: string): PropertyDescriptor | undefined {
  for (let o: object | null = aTarget; o; o = Object.getPrototypeOf(o) as object | null) {
    const d = Object.getOwnPropertyDescriptor(o, aName);
    if (d) return d;
  }
  return undefined;
}

/** Override an accessor on `aTarget` with `aMap` over what the original getter returns. */
function mapGetter(
  aTarget: object,
  aName: string,
  aMap: (aValue: number, aThis: unknown) => number,
): void {
  const d = findDescriptor(aTarget, aName);
  const get = d?.get;
  if (!d || !get || !d.configurable) return;
  Object.defineProperty(aTarget, aName, {
    ...d,
    get(this: unknown) {
      return aMap(get.call(this) as number, this);
    },
  });
}

/**
 * Make the page's coordinate readings agree with the zoom, as the browser's own zoom would have
 * them. Each patch reads s_zoom when called, so it is a pass-through at 1; it is installed only
 * once a screen asks for less than 1, so a large screen runs none of it.
 */
function patchCoordinates(): void {
  if (s_patched) return;
  s_patched = true;

  const elementRect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function getBoundingClientRect(this: Element) {
    const r = elementRect.call(this);
    // Another window's document (a print preview) is not zoomed.
    return this.ownerDocument === document ? rectToPage(r) : r;
  };

  const elementRects = Element.prototype.getClientRects;
  Element.prototype.getClientRects = function getClientRects(this: Element) {
    const l = elementRects.call(this);
    return this.ownerDocument === document ? rectListToPage(l) : l;
  };

  const inThisDocument = (aRange: Range): boolean =>
    (aRange.startContainer.ownerDocument ?? aRange.startContainer) === document;

  const rangeRect = Range.prototype.getBoundingClientRect;
  Range.prototype.getBoundingClientRect = function getBoundingClientRect(this: Range) {
    const r = rangeRect.call(this);
    return inThisDocument(this) ? rectToPage(r) : r;
  };

  const rangeRects = Range.prototype.getClientRects;
  Range.prototype.getClientRects = function getClientRects(this: Range) {
    const l = rangeRects.call(this);
    return inThisDocument(this) ? rectListToPage(l) : l;
  };

  // Only what the browser delivered. An event a script built carries the coordinates the script
  // gave it, already in page pixels.
  for (const name of ['clientX', 'clientY', 'x', 'y', 'pageX', 'pageY', 'offsetX', 'offsetY']) {
    mapGetter(MouseEvent.prototype, name, (v, ev) => ((ev as Event).isTrusted ? toPage(v) : v));
  }

  // Overridden on the window itself, which shadows a getter wherever it lives.
  mapGetter(window, 'innerWidth', (v) => Math.round(toPage(v)));
  mapGetter(window, 'innerHeight', (v) => Math.round(toPage(v)));
  mapGetter(window, 'devicePixelRatio', (v) => v * s_zoom);

  // The root element's client box IS the viewport, reported in screen pixels under a root zoom.
  const html = document.documentElement;
  for (const name of ['clientWidth', 'clientHeight']) {
    const get = findDescriptor(html, name)?.get;
    if (!get) continue;
    Object.defineProperty(html, name, {
      configurable: true,
      get: () => Math.round(toPage(get.call(html) as number)),
    });
  }

  // A hit test takes screen pixels; the point it is given is now in page pixels. (The originals
  // are named apart from the wrappers: a named function expression's own name shadows a `const`
  // of the same name inside it, and the wrapper called itself.)
  const fromPoint = Document.prototype.elementFromPoint;
  Document.prototype.elementFromPoint = function elementFromPoint(this: Document, x, y) {
    return this === document
      ? fromPoint.call(this, x * s_zoom, y * s_zoom)
      : fromPoint.call(this, x, y);
  };

  const allFromPoint = Document.prototype.elementsFromPoint;
  Document.prototype.elementsFromPoint = function elementsFromPoint(this: Document, x, y) {
    return this === document
      ? allFromPoint.call(this, x * s_zoom, y * s_zoom)
      : allFromPoint.call(this, x, y);
  };
}

/** Put `aZoom` in force: the root's CSS zoom, `--ui-zoom` for viewport units, the readings. */
export function SetUiZoom(aZoom: number): void {
  if (aZoom === s_zoom) return;
  if (aZoom !== 1) patchCoordinates();

  s_zoom = aZoom;
  const html = document.documentElement;

  if (aZoom === 1) {
    html.style.removeProperty('zoom');
    html.style.removeProperty('--ui-zoom');
  } else {
    html.style.setProperty('zoom', String(aZoom));
    html.style.setProperty('--ui-zoom', String(aZoom));
  }
}

function zoomForThisScreen(): number {
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  return UiZoomForScreen(screen.width, screen.height, touch);
}

/**
 * At boot, before anything measures: fit the interface to this screen, and again whenever the
 * window lands on another one (that comes with a resize).
 */
export function installUiZoom(): void {
  if (typeof window === 'undefined' || typeof screen === 'undefined') return;
  SetUiZoom(zoomForThisScreen());

  if (s_listening) return;
  s_listening = true;
  window.addEventListener('resize', () => {
    const zoom = zoomForThisScreen();
    if (zoom === s_zoom) return;
    SetUiZoom(zoom);
    // innerWidth, innerHeight and devicePixelRatio have all just changed under the listeners
    // that read them on resize, while the window itself has not.
    window.dispatchEvent(new Event('resize'));
  });
}
