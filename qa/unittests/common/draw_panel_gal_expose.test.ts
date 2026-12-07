// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `EDA_DRAW_PANEL_GAL::onSize` and the expose that follows it.
 *
 * Upstream (`common/draw_panel_gal.cpp:437-472`) onSize only resizes the GAL
 * and marks the targets dirty; the repaint is GTK's, which exposes a resized
 * wxGLCanvas with a native wxEVT_PAINT. The browser erases a canvas whose
 * `width` or `height` is assigned and sends nothing, so the panel raises that
 * paint itself - only when the backing store really changed, since assigning
 * the same size is what `resizeBackingStore` avoids.
 *
 * The panel's constructor needs WebGL2, so the methods run on an object built
 * from its prototype holding the members they read.
 */
import { describe, expect, it } from 'vitest';
import { EDA_DRAW_PANEL_GAL } from '@ziroeda/common/draw_panel_gal.js';
import { GAL_DISPLAY_OPTIONS } from '@ziroeda/common/gal/gal_display_options.js';
import { GAL } from '@ziroeda/common/gal/graphics_abstraction_layer.js';
import {
  wxEVT_CHAR,
  wxEVT_PAINT,
  type wxEvent,
  wxShowEvent,
  wxSizeEvent,
} from '@ziroeda/wx/wx_event.js';

/** A GAL whose ResizeScreen records the size, as OPENGL_GAL's does. */
class SIZED_GAL extends GAL {
  override ResizeScreen(aWidth: number, aHeight: number): void {
    (this as unknown as { m_screenSize: { x: number; y: number } }).m_screenSize = {
      x: aWidth,
      y: aHeight,
    };
  }
}

interface PANEL_PEEK {
  onSize(aEvent: wxSizeEvent): void;
}

/** A panel on a parent of `aSize`, its canvas already `aBacking`, counting paints. */
function panelOn(
  aSize: { x: number; y: number },
  aBacking: { x: number; y: number },
): { panel: PANEL_PEEK; paints: () => number; canvas: { width: number; height: number } } {
  const canvas = {
    width: aBacking.x,
    height: aBacking.y,
    style: {} as Record<string, string>,
    parentElement: { clientWidth: aSize.x, clientHeight: aSize.y },
  };
  const gal = new SIZED_GAL(new GAL_DISPLAY_OPTIONS());
  gal.ResizeScreen(aBacking.x, aBacking.y);

  let paints = 0;
  const panel = Object.create(EDA_DRAW_PANEL_GAL.prototype) as PANEL_PEEK & Record<string, unknown>;
  Object.assign(panel, {
    window: { canvas },
    m_gal: gal,
    m_view: null,
    m_edaFrame: null,
    m_parent: null,
    GetScaleFactor: () => 1,
    ProcessEvent: (aEvent: wxEvent): boolean => {
      if (aEvent.GetEventType() === wxEVT_PAINT) paints++;
      return true;
    },
  });

  return { panel, paints: () => paints, canvas };
}

describe('EDA_DRAW_PANEL_GAL::onSize', () => {
  it('repaints after a resize erased the backing store', () => {
    // Parent 800x600: the backing store goes to 801x601 (the +1 of :456).
    const { panel, paints, canvas } = panelOn({ x: 800, y: 600 }, { x: 1000, y: 600 });

    panel.onSize(new wxSizeEvent({ x: 800, y: 600 }));

    expect([canvas.width, canvas.height]).toEqual([801, 601]);
    expect(paints()).toBe(1);
  });

  it('does not paint when the backing store was left alone', () => {
    // The GAL already believes 801x601 while the parent is 800x600: onSize
    // resizes, but the canvas is already 801x601, so nothing was erased.
    const { panel, paints, canvas } = panelOn({ x: 800, y: 600 }, { x: 801, y: 601 });

    panel.onSize(new wxSizeEvent({ x: 800, y: 600 }));

    expect([canvas.width, canvas.height]).toEqual([801, 601]);
    expect(paints()).toBe(0);
  });

  it('does nothing at all when the client size is the screen size (:448)', () => {
    const { panel, paints, canvas } = panelOn({ x: 800, y: 600 }, { x: 800, y: 600 });

    panel.onSize(new wxSizeEvent({ x: 800, y: 600 }));

    expect([canvas.width, canvas.height]).toEqual([800, 600]);
    expect(paints()).toBe(0);
  });

  /** A ResizeObserver fires on sub-pixel changes; the GAL already holds client + 1. */
  it('does nothing when the GAL already has the size the +1 would give it', () => {
    const { panel, paints, canvas } = panelOn({ x: 800, y: 600 }, { x: 801, y: 601 });
    const gal = (panel as unknown as { m_gal: GAL }).m_gal;
    const resized: number[][] = [];
    gal.ResizeScreen = (w: number, h: number) => void resized.push([w, h]);
    const view = { MarkTargetDirty: (t: number) => void resized.push([-1, t]) };
    (panel as unknown as { m_view: unknown }).m_view = view;

    panel.onSize(new wxSizeEvent({ x: 800, y: 600 }));

    expect(resized).toEqual([]);
    expect([canvas.width, canvas.height]).toEqual([801, 601]);
    expect(paints()).toBe(0);
  });
});

/**
 * A key the panel handles is consumed. In wx an event handler that does not
 * Skip() ends the event there, so the frame's accelerators never see a key the
 * TOOL_DISPATCHER took. On the page the menu accelerators listen on the window,
 * so a handled keydown must not bubble to them - or a combo our browser
 * suppressor already preventDefault()ed (which the menu listener deliberately
 * still honours) runs its action twice.
 */
describe('EDA_DRAW_PANEL_GAL keydown', () => {
  function panelWithCanvas(aHandles: (aEvent: wxEvent) => boolean) {
    const handlers: Record<string, (e: unknown) => void> = {};
    const canvas = {
      addEventListener: (aType: string, aHandler: (e: unknown) => void) => {
        handlers[aType] = aHandler;
      },
      removeEventListener: () => {},
      hasAttribute: () => true,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
      parentElement: null,
    };
    const panel = Object.create(EDA_DRAW_PANEL_GAL.prototype) as Record<string, unknown>;
    Object.assign(panel, {
      window: { canvas },
      m_domListeners: [],
      ProcessEvent: aHandles,
    });
    (panel as unknown as { bindDomEvents(): void }).bindDomEvents();

    return handlers;
  }

  function keydown() {
    const calls = { prevented: 0, stopped: 0 };
    return {
      calls,
      event: {
        key: 'o',
        code: 'KeyO',
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        preventDefault: () => calls.prevented++,
        stopPropagation: () => calls.stopped++,
      },
    };
  }

  it('stops a key the panel handled from reaching the window', () => {
    const { calls, event } = keydown();

    panelWithCanvas(() => true).keydown!(event);

    expect(calls.prevented).toBeGreaterThan(0);
    expect(calls.stopped).toBeGreaterThan(0);
  });

  it('stops it too when only the wxEVT_CHAR that follows the hook was handled', () => {
    const { calls, event } = keydown();

    panelWithCanvas((e) => e.GetEventType() === wxEVT_CHAR).keydown!(event);

    expect(calls.stopped).toBeGreaterThan(0);
  });

  it('lets a key the panel did not handle bubble on to the accelerators', () => {
    const { calls, event } = keydown();

    panelWithCanvas(() => false).keydown!(event);

    expect(calls).toEqual({ prevented: 0, stopped: 0 });
  });
});

/**
 * [ours] A canvas resized while it is not on screen. A frame shown in a tile is resized as it is
 * revealed, and the browser reports the resize before it reports the canvas visible: the expose
 * onSize raises draws nothing, the buffer stays erased, and the frame showed a black canvas until
 * something else painted it. The expose is owed until the canvas is shown.
 */
describe('EDA_DRAW_PANEL_GAL expose owed while hidden', () => {
  class SHOWN_GAL extends SIZED_GAL {
    visible = true;
    override IsVisible(): boolean {
      return this.visible;
    }
    override IsInitialized(): boolean {
      return this.visible;
    }
  }

  function hiddenPanel() {
    const { panel, paints } = panelOn({ x: 800, y: 600 }, { x: 1000, y: 600 });
    const gal = new SHOWN_GAL(new GAL_DISPLAY_OPTIONS());
    gal.ResizeScreen(1000, 600);
    (panel as unknown as { m_gal: GAL }).m_gal = gal;
    const show = (aShown: boolean): void => {
      gal.visible = aShown;
      (panel as unknown as { onShowEvent(e: wxShowEvent): void }).onShowEvent(
        new wxShowEvent(aShown),
      );
    };
    return { panel, paints, gal, show };
  }

  it('paints when a canvas erased while hidden is shown', () => {
    const { panel, paints, gal, show } = hiddenPanel();
    gal.visible = false;

    panel.onSize(new wxSizeEvent({ x: 800, y: 600 }));
    const afterResize = paints();
    show(true);

    expect(paints()).toBe(afterResize + 1);
  });

  it('owes it once: a second showing paints nothing more', () => {
    const { panel, paints, gal, show } = hiddenPanel();
    gal.visible = false;
    panel.onSize(new wxSizeEvent({ x: 800, y: 600 }));
    show(true);
    const afterFirst = paints();

    show(false);
    show(true);

    expect(paints()).toBe(afterFirst);
  });

  it('a reveal with nothing erased paints nothing (the canvas shows as it was)', () => {
    const { paints, show } = hiddenPanel();

    show(false);
    show(true);

    expect(paints()).toBe(0);
  });

  it('a resize on screen owes nothing to the next showing', () => {
    const { panel, paints, show } = hiddenPanel();

    panel.onSize(new wxSizeEvent({ x: 800, y: 600 }));
    const afterResize = paints();
    show(false);
    show(true);

    expect(paints()).toBe(afterResize);
  });
});
