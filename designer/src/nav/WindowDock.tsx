// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * [ours] The dock along the bottom of the tab: the desktop taskbar a KiCad user has beside their
 * KiCad windows, for a tab that holds all of them (see window_layout.ts).
 *
 * One button per open frame, with the frame's own window icon (the one each KiCad frame sets with
 * SetIcon, which is what a taskbar shows), the project manager's first. A click brings a frame to
 * the front; Ctrl+click picks it for arranging; its x closes it. The project manager has no x:
 * closing KiCad's manager closes KiCad. The layout button at the end puts the picked frames (or
 * the one in front and the last ones used) side by side, stacked, or in a grid.
 */
import { svgUrl } from '@ziroeda/bitmaps_png';
import { useDismissOnOutside } from '@ziroeda/common/widgets/use_dismiss_on_outside.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import { type CSSProperties, type JSX, useCallback, useRef, useState } from 'react';
import { TILES } from '../home/launcher_tiles.js';
import { ZiroLogo } from '../ui/ZiroLogo.js';
import {
  dividers,
  type LayoutMode,
  MAX_TILES,
  type TileRect,
  type WindowKind,
  type WindowLayout,
} from './window_layout.js';
import './window_dock.css';

/**
 * Each frame's window icon: the BITMAPS its constructor hands SetIcon. The project manager is
 * ZiroEDA's own mark rather than KiCad's (icon_kicad): it is the app's window, and the mark is
 * what the title bar's home link shows.
 */
const ICON: Record<WindowKind, string> = {
  schematic: 'icon_eeschema',
  pcb: 'icon_pcbnew',
  symbols: 'icon_libedit',
  footprints: 'icon_modedit',
  gerber: 'icon_gerbview',
  image: 'icon_bitmap2component',
  calculator: 'icon_pcbcalculator',
  drawingsheet: 'icon_pagelayout_editor',
  fpviewer: 'icon_footprint_browser',
  symviewer: 'library_browser',
};

/** The frame's name: the launcher's for the eight it launches, the frame title for the browsers. */
export function windowName(aKind: WindowKind | 'home'): string {
  if (aKind === 'home') return _('Project Manager');
  if (aKind === 'fpviewer') return _('Footprint Library Browser');
  if (aKind === 'symviewer') return _('Symbol Library Browser');
  const tile = TILES.find((t) => t.id === aKind);
  return tile ? _(tile.name) : aKind;
}

const LAYOUTS: { mode: LayoutMode; label: string; glyph: JSX.Element }[] = [
  {
    mode: 'single',
    label: 'One at a time',
    glyph: <rect x="1.5" y="1.5" width="21" height="15" rx="1.5" />,
  },
  {
    mode: 'columns',
    label: 'Side by side',
    glyph: (
      <>
        <rect x="1.5" y="1.5" width="21" height="15" rx="1.5" />
        <path d="M12 1.5v15" />
      </>
    ),
  },
  {
    mode: 'rows',
    label: 'Top and bottom',
    glyph: (
      <>
        <rect x="1.5" y="1.5" width="21" height="15" rx="1.5" />
        <path d="M1.5 9h21" />
      </>
    ),
  },
  {
    mode: 'grid',
    label: 'Grid',
    glyph: (
      <>
        <rect x="1.5" y="1.5" width="21" height="15" rx="1.5" />
        <path d="M12 1.5v15M1.5 9h21" />
      </>
    ),
  },
];

function Glyph({ children }: { children: JSX.Element }): JSX.Element {
  return (
    <svg className="ze-windock-glyph" viewBox="0 0 24 18" aria-hidden="true">
      {children}
    </svg>
  );
}

export interface WindowDockProps {
  /** The open frames, in the order they were opened. */
  open: readonly WindowKind[];
  /** The frame in front, or the project manager. */
  view: WindowKind | 'home';
  layout: WindowLayout;
  /** The frames Ctrl+clicked for arranging. */
  picked: readonly WindowKind[];
  onShow(aKind: WindowKind | 'home'): void;
  onClose(aKind: WindowKind): void;
  onPick(aKind: WindowKind): void;
  onArrange(aMode: LayoutMode): void;
}

export function WindowDock({
  open,
  view,
  layout,
  picked,
  onShow,
  onClose,
  onPick,
  onArrange,
}: WindowDockProps): JSX.Element {
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const closeMenu = useCallback(() => setMenu(false), []);
  useDismissOnOutside(menuRef, closeMenu, menu);

  const onScreen = (k: WindowKind): boolean =>
    view !== 'home' && (layout.mode === 'single' ? view === k : layout.tiles.includes(k));

  const button = (k: WindowKind | 'home'): JSX.Element => {
    const isHome = k === 'home';
    const front = view === k;
    const shown = isHome ? front : onScreen(k);
    const isPicked = !isHome && picked.includes(k);
    const name = windowName(k);
    return (
      <div
        key={k}
        className={`ze-windock-item${front ? ' front' : ''}${isPicked ? ' picked' : ''}`}
      >
        <button
          type="button"
          className="ze-windock-btn"
          data-tip={isHome ? name : `${name}\n${_('Ctrl+click to pick for arranging')}`}
          aria-label={name}
          aria-pressed={front}
          onClick={(e) => {
            if (!isHome && (e.ctrlKey || e.metaKey)) onPick(k);
            else onShow(k);
          }}
        >
          {isHome ? (
            <ZiroLogo size={30} />
          ) : (
            <img src={svgUrl('toolbar', ICON[k])} alt="" draggable={false} />
          )}
        </button>
        {!isHome && (
          <button
            type="button"
            className="ze-windock-close"
            data-tip={_('Close')}
            aria-label={`${_('Close')} ${name}`}
            onClick={() => onClose(k)}
          >
            <svg viewBox="0 0 10 10" aria-hidden="true">
              <path d="M2.5 2.5l5 5M7.5 2.5l-5 5" />
            </svg>
          </button>
        )}
        <span className={`ze-windock-dot${shown ? ' on' : ''}`} />
      </div>
    );
  };

  const arrangeable = open.length >= 2;
  return (
    <div className="ze-app ze-windock" role="toolbar" aria-label={_('Open windows')}>
      <div className="ze-windock-shelf">
        {button('home')}
        <span className="ze-windock-sep" />
        {open.map((k) => button(k))}
        <span className="ze-windock-sep" />
        <div className="ze-windock-item" ref={menuRef}>
          <button
            type="button"
            className={`ze-windock-btn ze-windock-layout${menu ? ' open' : ''}`}
            data-tip={_('Arrange windows')}
            aria-label={_('Arrange windows')}
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={() => setMenu((m) => !m)}
          >
            <Glyph>{LAYOUTS.find((l) => l.mode === layout.mode)!.glyph}</Glyph>
          </button>
          {menu && (
            <div className="ze-windock-menu" role="menu">
              {LAYOUTS.map((l) => {
                const disabled = l.mode !== 'single' && !arrangeable;
                return (
                  <button
                    type="button"
                    key={l.mode}
                    role="menuitemradio"
                    aria-checked={layout.mode === l.mode}
                    className={`ze-windock-choice${layout.mode === l.mode ? ' on' : ''}`}
                    disabled={disabled}
                    onClick={() => {
                      setMenu(false);
                      onArrange(l.mode);
                    }}
                  >
                    <Glyph>{l.glyph}</Glyph>
                    <span>{_(l.label)}</span>
                    {l.mode !== 'single' && (
                      <span className="ze-windock-max">
                        {wxFormat(_('up to %d'), MAX_TILES[l.mode])}
                      </span>
                    )}
                  </button>
                );
              })}
              <div className="ze-windock-note">
                {arrangeable
                  ? picked.length >= 2
                    ? wxFormat(_('%d windows picked'), picked.length)
                    : _('Ctrl+click windows in the dock to choose which ones')
                  : _('Open another editor to arrange windows')}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Fractions within a hair of an edge count as on it: tile maths adds fractions up. */
const EDGE = 1e-6;

/**
 * The box a tiled frame fills: \a aRect of the tab, less half the sash on every side it shares
 * with another frame, so the AUI sash between two frames is theirs to share.
 */
export function tileBox(aRect: TileRect): CSSProperties {
  const half = 'var(--aui-sash-size) / 2';
  const inL = aRect.left > EDGE;
  const inT = aRect.top > EDGE;
  const inR = aRect.left + aRect.width < 1 - EDGE;
  const inB = aRect.top + aRect.height < 1 - EDGE;
  const span = (frac: number, a: boolean, b: boolean): string =>
    `calc(${frac * 100}%${a ? ` - ${half}` : ''}${b ? ` - ${half}` : ''})`;
  return {
    left: `calc(${aRect.left * 100}%${inL ? ` + ${half}` : ''})`,
    top: `calc(${aRect.top * 100}%${inT ? ` + ${half}` : ''})`,
    width: span(aRect.width, inL, inR),
    height: span(aRect.height, inT, inB),
  };
}

/**
 * The sashes between tiled frames. Dragging one moves the boundary (window_layout's moveDivider
 * keeps every frame at least MIN_FRACTION of the tab), measured against #root, which the tiles
 * are laid out in.
 */
export function TileDividers({
  layout,
  onMove,
}: {
  layout: WindowLayout;
  onMove(aIndex: number, aAt: number): void;
}): JSX.Element {
  const [dragging, setDragging] = useState<number | null>(null);
  return (
    <>
      {dividers(layout).map((d) => {
        const style: CSSProperties =
          d.axis === 'x'
            ? {
                left: `calc(${d.at * 100}% - var(--aui-sash-size) / 2)`,
                top: `${d.from * 100}%`,
                height: `${(d.to - d.from) * 100}%`,
              }
            : {
                top: `calc(${d.at * 100}% - var(--aui-sash-size) / 2)`,
                left: `${d.from * 100}%`,
                width: `${(d.to - d.from) * 100}%`,
              };
        return (
          <div
            key={`${d.axis}${d.index}`}
            className={`ze-tile-divider ${d.axis}${dragging === d.index ? ' dragging' : ''}`}
            style={style}
            onPointerDown={(e) => {
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              setDragging(d.index);
            }}
            onPointerMove={(e) => {
              if (dragging !== d.index) return;
              const root = document.getElementById('root')?.getBoundingClientRect();
              if (!root) return;
              onMove(
                d.index,
                d.axis === 'x'
                  ? (e.clientX - root.left) / root.width
                  : (e.clientY - root.top) / root.height,
              );
            }}
            onPointerUp={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId))
                e.currentTarget.releasePointerCapture(e.pointerId);
              setDragging(null);
            }}
          />
        );
      })}
    </>
  );
}
