// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `mpWindow` (common/widgets/mathplot.cpp) on the page: a canvas it paints, and the mouse, sizes
 * and popup menu its event table connects.
 */
import { type CSSProperties, type JSX, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { wxClientDC } from '@ziroeda/wx/dc.js';
import { wxMouseEventFromDom, wxWheelEventFromDom } from '@ziroeda/wx/dom_events.js';
import type { MenuItem } from '@ziroeda/wx/menu.js';
import { ContextMenu, wxMenuContextItems } from '@ziroeda/wx/menu_ui.js';
import { wxEVT_LEFT_DCLICK } from '@ziroeda/wx/wx_event.js';
import type { mpCursor, mpWindow } from './mathplot.js';

/** GTK's cursor of each wx name (gtk/cursor.cpp), as CSS names it. */
const CURSORS: Record<mpCursor, CSSProperties['cursor']> = {
  wxCURSOR_MAGNIFIER: 'zoom-in',
  wxCURSOR_ARROW: 'default',
  wxCURSOR_SIZING: 'move',
  wxCURSOR_SIZEWE: 'ew-resize',
};

/** A canvas of \a aSize client pixels, \a aScale device pixels each, for \a aDraw to paint. */
function paintOn(
  aCanvas: HTMLCanvasElement,
  aSize: { x: number; y: number },
  aScale: number,
  aDraw: (aDc: wxClientDC) => void,
): void {
  const width = Math.round(aSize.x * aScale);
  const height = Math.round(aSize.y * aScale);

  if (aCanvas.width !== width) aCanvas.width = width;
  if (aCanvas.height !== height) aCanvas.height = height;

  const ctx = aCanvas.getContext('2d');

  if (!ctx) return;

  ctx.setTransform(aScale, 0, 0, aScale, 0, 0);
  aDraw(new wxClientDC(ctx, aSize));
}

/** `mpWindow::SaveScreenshot`: the plot as it is shown, as a PNG. */
export function mpWindowScreenshot(aPlot: mpWindow): Promise<Blob> {
  const canvas = document.createElement('canvas');

  paintOn(canvas, aPlot.GetClientSize(), 1, (dc) => aPlot.SaveScreenshot(dc));

  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The plot could not be drawn.'))),
      'image/png',
    ),
  );
}

export function MpWindowView({ plot }: { plot: mpWindow }): JSX.Element {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [cursor, setCursor] = useState<mpCursor>('wxCURSOR_MAGNIFIER');
  const [menu, setMenu] = useState<{ items: MenuItem[]; x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const box = boxRef.current;
    const canvas = canvasRef.current;

    if (!box || !canvas) return;

    let frame = 0;

    const draw = (): void => {
      frame = 0;
      // A window that is not on screen has no size, and is not painted.
      if (box.clientWidth > 0 && box.clientHeight > 0)
        paintOn(canvas, plot.GetClientSize(), window.devicePixelRatio || 1, (dc) =>
          plot.OnPaint(dc),
        );
    };
    const refresh = (): void => {
      if (frame === 0) frame = requestAnimationFrame(draw);
    };
    const resize = (): void => {
      if (box.clientWidth > 0 && box.clientHeight > 0)
        plot.SetClientSize(box.clientWidth, box.clientHeight);
      refresh();
    };

    plot.SetView({
      Refresh: refresh,
      SetCursor: setCursor,
      PopupMenu: (aMenu, aX, aY) => {
        const at = canvas.getBoundingClientRect();

        setMenu({
          items: wxMenuContextItems(aMenu, (id) => {
            setMenu(null);
            plot.OnMenu(id);
          }),
          x: at.left + aX,
          y: at.top + aY,
        });
      },
    });
    resize();

    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);

    ro?.observe(box);

    return () => {
      ro?.disconnect();
      cancelAnimationFrame(frame);
      plot.SetView(null);
    };
  }, [plot]);

  // Not React's onWheel, which is passive: the page must not scroll or zoom under the plot.
  useEffect(() => {
    const canvas = canvasRef.current;

    if (!canvas) return;

    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      plot.onMouseWheel(wxWheelEventFromDom(canvas, e));
    };

    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [plot]);

  return (
    <div ref={boxRef} className="ze-mpwindow">
      <canvas
        ref={canvasRef}
        style={{ cursor: CURSORS[cursor] }}
        onPointerDown={(e) => {
          const event = wxMouseEventFromDom(e.currentTarget, e.nativeEvent, 'down');

          e.currentTarget.setPointerCapture(e.pointerId);

          if (e.button === 1) {
            e.preventDefault();
            plot.OnMouseMiddleDown(event);
          } else if (e.button === 0) {
            if (event.GetEventType() === wxEVT_LEFT_DCLICK) plot.onMouseLeftDClick(event);
            else plot.onMouseLeftDown(event);
          }
        }}
        onPointerMove={(e) =>
          plot.onMouseMove(wxMouseEventFromDom(e.currentTarget, e.nativeEvent, 'move'))
        }
        onPointerUp={(e) => {
          const event = wxMouseEventFromDom(e.currentTarget, e.nativeEvent, 'up');

          if (e.button === 0) plot.onMouseLeftRelease(event);
          else if (e.button === 2) plot.OnShowPopupMenu(event);
        }}
        onContextMenu={(e) => e.preventDefault()}
      />
      {menu && (
        <ContextMenu items={menu.items} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />
      )}
    </div>
  );
}
