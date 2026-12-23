// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from wxWidgets (wxWindows Library Licence).
/**
 * `wxSplitterWindow` (wx/splitter.h) with wxSP_LIVE_UPDATE: two panes and a draggable sash
 * between them. SplitVertically puts the panes side by side, SplitHorizontally one above the
 * other; Unsplit( window1 ) shows window2 alone. The sash never lets a pane fall below
 * SetMinimumPaneSize.
 */
import { type JSX, type ReactNode, useLayoutEffect, useRef } from 'react';
import { useControl } from './controls_ui.js';
import type { wxSplitterWindow } from './splitter_window.js';

export function SplitterWindow({
  split,
  sashPosition,
  onSashPosition,
  minimumPaneSize,
  window1,
  window2,
  unsplit,
}: {
  /** SplitVertically (side by side) or SplitHorizontally (stacked). */
  split: 'vertical' | 'horizontal';
  /** GetSashPosition(): window1's extent, in px. */
  sashPosition: number;
  /** wxEVT_SPLITTER_SASH_POS_CHANGED, live. */
  onSashPosition: (aPos: number) => void;
  minimumPaneSize: number;
  window1: ReactNode;
  window2: ReactNode;
  /** Unsplit( window1 ): window2 fills the splitter alone. */
  unsplit?: boolean;
}): JSX.Element {
  const vertical = split === 'vertical';

  return (
    <div className={`ze-wxsplitter ${vertical ? 'vertical' : 'horizontal'}`}>
      {!unsplit && (
        <>
          <div
            className="ze-wxsplitter-pane"
            style={vertical ? { width: sashPosition } : { height: sashPosition }}
          >
            {window1}
          </div>
          <div
            className="ze-wxsplitter-sash"
            role="separator"
            aria-orientation={vertical ? 'vertical' : 'horizontal'}
            onMouseDown={(e) => {
              const start = vertical ? e.clientX : e.clientY;
              const startPos = sashPosition;
              const move = (ev: MouseEvent): void =>
                onSashPosition(
                  Math.max(
                    minimumPaneSize,
                    startPos + (vertical ? ev.clientX : ev.clientY) - start,
                  ),
                );
              const up = (): void => {
                window.removeEventListener('mousemove', move);
                window.removeEventListener('mouseup', up);
              };
              window.addEventListener('mousemove', move);
              window.addEventListener('mouseup', up);
            }}
          />
        </>
      )}
      <div className="ze-wxsplitter-pane grow">{window2}</div>
    </div>
  );
}

/**
 * A `wxSplitterWindow` model, drawn: it is told the size it gets (`OnSize`), and the drag moves its
 * sash. A pane whose window is hidden leaves the splitter to the other.
 */
export function SplitterWindowView({
  splitter,
  window1,
  window2,
}: {
  splitter: wxSplitterWindow;
  window1: ReactNode;
  window2: ReactNode;
}): JSX.Element {
  useControl(splitter);

  const ref = useRef<HTMLDivElement>(null);
  const vertical = splitter.m_split === 'vertical';

  useLayoutEffect(() => {
    const el = ref.current;

    if (!el) return;

    const measure = (): void => splitter.OnSize(vertical ? el.clientWidth : el.clientHeight);

    measure();

    if (typeof ResizeObserver === 'undefined') return;

    const ro = new ResizeObserver(measure);

    ro.observe(el);
    return () => ro.disconnect();
  }, [splitter, vertical]);

  const both = splitter.IsWindowShown(1) && splitter.IsWindowShown(2);
  const position = splitter.GetSashPosition();

  // A splitter within a pane is sized after the one around it, as wx lays windows out from the top
  if (!splitter.HasSize()) return <div ref={ref} className={`ze-wxsplitter ${splitter.m_split}`} />;

  return (
    <div ref={ref} className={`ze-wxsplitter ${splitter.m_split}`}>
      {splitter.IsWindowShown(1) && (
        <div
          className={`ze-wxsplitter-pane${both ? '' : ' grow'}`}
          style={both ? { [vertical ? 'width' : 'height']: position } : undefined}
        >
          {window1}
        </div>
      )}
      {both && (
        <div
          className="ze-wxsplitter-sash"
          role="separator"
          aria-orientation={splitter.m_split}
          onPointerDown={(e) => {
            const from = (vertical ? e.clientX : e.clientY) - splitter.GetSashPosition();

            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            e.currentTarget.onpointermove = (ev) =>
              splitter.SetSashPosition(Math.max(1, (vertical ? ev.clientX : ev.clientY) - from));
          }}
          onLostPointerCapture={(e) => {
            e.currentTarget.onpointermove = null;
          }}
        />
      )}
      {splitter.IsWindowShown(2) && <div className="ze-wxsplitter-pane grow">{window2}</div>}
    </div>
  );
}
