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
 *
 * It floats: centred just above the frames' message panel and status bar until the user drags it
 * (by its grip or any empty part of it) somewhere else, and stays where it was left. A
 * double-click on the grip puts it back.
 */
import { svgUrl } from '@ziroeda/bitmaps_png';
import { useDismissOnOutside } from '@ziroeda/common/widgets/use_dismiss_on_outside.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import {
  type CSSProperties,
  type JSX,
  type PointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { TILES } from '../home/launcher_tiles.js';
import { ZiroLogo } from '../ui/ZiroLogo.js';
import {
  dividers,
  isOnScreen,
  isTiled,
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
  '3d': 'icon_3d',
};

/** The frame's name: the launcher's for the eight it launches, the frame title for the browsers. */
export function windowName(aKind: WindowKind | 'home'): string {
  if (aKind === 'home') return _('Project Manager');
  if (aKind === 'fpviewer') return _('Footprint Library Browser');
  if (aKind === 'symviewer') return _('Symbol Library Browser');
  if (aKind === '3d') return _('3D Viewer');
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

/** Where the user left the dock: its top left corner, as fractions of the tab. */
interface DockPos {
  x: number;
  y: number;
}
const POS_KEY = 'ziroeda.windock.pos';
/** A press must travel this far (px) before it moves the dock, so a click is still a click. */
const DRAG_SLOP = 3;
/** A status bar ending within this many px of the bottom of the tab is at its foot. */
const FOOT_SLOP = 4;
/** A dock this near the top opens its menu downward. [ours] the menu's height and a margin. */
const MENU_ROOM = 300;
/** Half the menu's width and a margin: closer than this to a side, it is held in by that side. */
const MENU_HALF = 130;

function loadPos(): DockPos | null {
  try {
    const p = JSON.parse(localStorage.getItem(POS_KEY) ?? 'null') as DockPos | null;
    return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null;
  } catch {
    return null; // a blocked store: the dock starts at home
  }
}

function savePos(aPos: DockPos | null): void {
  try {
    if (aPos) localStorage.setItem(POS_KEY, JSON.stringify(aPos));
    else localStorage.removeItem(POS_KEY);
  } catch {
    // a private window: the place is kept for this visit only
  }
}

/**
 * How high the dock must float to clear what is at the foot of the frames under it: the top of
 * the highest message panel or status bar of a frame at the foot of the tab that spans the dock's
 * width. A hidden frame (content-visibility) does not count.
 */
function measureLift(aDock: HTMLElement): number {
  const d = aDock.getBoundingClientRect();
  let top = window.innerHeight;
  for (const bar of document.querySelectorAll<HTMLElement>('#root .ze-statusbar')) {
    if (!bar.checkVisibility()) continue;
    const r = bar.getBoundingClientRect();
    // Only the frames at the foot of the tab: a frame tiled above another ends mid-screen.
    if (window.innerHeight - r.bottom > FOOT_SLOP || r.right < d.left || r.left > d.right) continue;
    top = Math.min(top, r.top);
    const msg = bar.closest('.ze-app')?.querySelector<HTMLElement>('.ze-msgpanel');
    if (msg?.checkVisibility()) {
      const m = msg.getBoundingClientRect();
      if (m.height > 0 && m.right >= d.left && m.left <= d.right) top = Math.min(top, m.top);
    }
  }
  return Math.max(0, Math.round(window.innerHeight - top));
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
  /** Add the frame in front, shown alone, to the tiling. */
  onAddToLayout(): void;
  /** Bring the tiling forward, with the frame last in front in it: a click on the group itself. */
  onShowGroup(): void;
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
  onAddToLayout,
  onShowGroup,
}: WindowDockProps): JSX.Element {
  const [menu, setMenu] = useState(false);
  const [menuDown, setMenuDown] = useState(false);
  /** Where the menu sits along the dock: centred on its button, or held in by an edge of the tab. */
  const [menuAlign, setMenuAlign] = useState<'' | ' left' | ' right'>('');
  const menuRef = useRef<HTMLDivElement>(null);
  const closeMenu = useCallback(() => setMenu(false), []);
  useDismissOnOutside(menuRef, closeMenu, menu);

  const dockRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<DockPos | null>(loadPos);
  const [dragging, setDragging] = useState(false);
  // A moved dock is clamped into the tab with its own size, which exists only once it is drawn,
  // and again whenever the window changes size.
  const [, setFit] = useState(0);
  useLayoutEffect(() => setFit((n) => n + 1), []);
  useEffect(() => {
    const onResize = (): void => setFit((n) => n + 1);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  // At home it floats clear of the message panel and status bar of the frames under it, which
  // change with every layout, frame and panel: measured, as the AI pane measures its status bar.
  useEffect(() => {
    if (pos) return;
    let last = -1;
    const fit = (): void => {
      const dock = dockRef.current;
      if (!dock) return;
      const lift = measureLift(dock);
      if (lift !== last) {
        last = lift;
        document.documentElement.style.setProperty('--windock-lift', `${lift}px`);
      }
    };
    fit();
    const id = setInterval(fit, 500);
    window.addEventListener('resize', fit);
    return () => {
      clearInterval(id);
      window.removeEventListener('resize', fit);
    };
  }, [pos]);

  const clampTo = (aLeft: number, aTop: number): { left: number; top: number } => {
    const el = dockRef.current;
    const w = el?.offsetWidth ?? 0;
    const h = el?.offsetHeight ?? 0;
    return {
      left: Math.max(0, Math.min(window.innerWidth - w, aLeft)),
      top: Math.max(0, Math.min(window.innerHeight - h, aTop)),
    };
  };
  const style: CSSProperties | undefined = pos
    ? clampTo(pos.x * window.innerWidth, pos.y * window.innerHeight)
    : undefined;

  // The drag follows the pointer anywhere in the window, not only over the dock: a quick drag
  // leaves the dock before it has moved. Nothing is captured, so a click or a double-click on
  // the grip still lands on the grip.
  const endDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => endDrag.current?.(), []);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    // A press on a button, the menu or the group is a click on it, not a hold on the dock.
    if (
      e.button !== 0 ||
      (e.target as Element).closest('button, .ze-windock-menu, .ze-windock-group')
    )
      return;
    const r = e.currentTarget.getBoundingClientRect();
    const g = {
      x0: e.clientX,
      y0: e.clientY,
      dx: e.clientX - r.left,
      dy: e.clientY - r.top,
      moved: false,
      last: null as DockPos | null,
    };
    const move = (ev: globalThis.PointerEvent): void => {
      if (!g.moved) {
        if (Math.hypot(ev.clientX - g.x0, ev.clientY - g.y0) < DRAG_SLOP) return;
        g.moved = true;
        setDragging(true);
        setMenu(false);
      }
      const { left, top } = clampTo(ev.clientX - g.dx, ev.clientY - g.dy);
      g.last = { x: left / window.innerWidth, y: top / window.innerHeight };
      setPos(g.last);
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      endDrag.current = null;
      if (g.moved && g.last) savePos(g.last);
      setDragging(false);
    };
    endDrag.current?.();
    endDrag.current = up;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const putBack = (): void => {
    setPos(null);
    savePos(null);
  };

  const onScreen = (k: WindowKind): boolean => isOnScreen(layout, view, k);
  // What is on screen: the tiling, or one frame (a frame in front of the tiling is shown alone).
  const shownMode: LayoutMode = isTiled(layout, view) ? layout.mode : 'single';
  // A frame in front of the tiling, shown alone, that the tiling has room for.
  const canAdd =
    layout.mode !== 'single' &&
    !isTiled(layout, view) &&
    layout.tiles.length < MAX_TILES[layout.mode];

  const grouped = layout.mode === 'single' ? [] : layout.tiles.filter((k) => open.includes(k));
  const loose = grouped.length >= 2 ? open.filter((k) => !grouped.includes(k)) : open;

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
            <ZiroLogo size={28} />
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
    <div
      ref={dockRef}
      className={`ze-app ze-windock${pos ? ' moved' : ''}${dragging ? ' dragging' : ''}`}
      style={style}
      role="toolbar"
      aria-label={_('Open windows')}
      onPointerDown={onPointerDown}
    >
      <div
        className="ze-windock-grip"
        data-tip={`${_('Drag to move the dock')}\n${_('Double-click to put it back')}`}
        onDoubleClick={putBack}
      >
        <svg viewBox="0 0 6 18" aria-hidden="true">
          <circle cx="1.5" cy="3" r="1.2" />
          <circle cx="4.5" cy="3" r="1.2" />
          <circle cx="1.5" cy="9" r="1.2" />
          <circle cx="4.5" cy="9" r="1.2" />
          <circle cx="1.5" cy="15" r="1.2" />
          <circle cx="4.5" cy="15" r="1.2" />
        </svg>
      </div>
      <div className="ze-windock-shelf">
        {button('home')}
        <span className="ze-windock-sep" />
        {/* The frames tiled together are one group: one pill holding their icons in tile order,
            which grows as one under the pointer; a click on any of them brings the tiling
            forward with that frame in front. The others stand alone beside it. */}
        {grouped.length >= 2 && (
          <div
            className={`ze-windock-group${isTiled(layout, view) ? ' shown' : ''}`}
            role="group"
            aria-label={_('Tiled windows')}
            data-tip={_('Tiled windows')}
            // A click on the pill itself, between and around its icons, is a click on the group;
            // one on an icon is that icon's.
            onClick={(e) => {
              if (!(e.target as Element).closest('button')) onShowGroup();
            }}
          >
            {grouped.map((k) => button(k))}
          </div>
        )}
        {loose.map((k) => button(k))}
        <span className="ze-windock-sep" />
        <div className="ze-windock-item" ref={menuRef}>
          <button
            type="button"
            className={`ze-windock-btn ze-windock-layout${menu ? ' open' : ''}`}
            data-tip={_('Arrange windows')}
            aria-label={_('Arrange windows')}
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={(e) => {
              const b = e.currentTarget.getBoundingClientRect();
              const mid = b.left + b.width / 2;
              setMenuDown((dockRef.current?.getBoundingClientRect().top ?? Infinity) < MENU_ROOM);
              setMenuAlign(
                mid + MENU_HALF > window.innerWidth ? ' right' : mid < MENU_HALF ? ' left' : '',
              );
              setMenu((m) => !m);
            }}
          >
            <Glyph>{LAYOUTS.find((l) => l.mode === shownMode)!.glyph}</Glyph>
          </button>
          {menu && (
            <div className={`ze-windock-menu${menuDown ? ' down' : ''}${menuAlign}`} role="menu">
              {LAYOUTS.map((l) => {
                const disabled = l.mode !== 'single' && !arrangeable;
                return (
                  <button
                    type="button"
                    key={l.mode}
                    role="menuitemradio"
                    aria-checked={shownMode === l.mode}
                    className={`ze-windock-choice${shownMode === l.mode ? ' on' : ''}`}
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
              {canAdd && view !== 'home' && (
                <button
                  type="button"
                  role="menuitem"
                  className="ze-windock-choice ze-windock-add"
                  onClick={() => {
                    setMenu(false);
                    onAddToLayout();
                  }}
                >
                  <Glyph>
                    <>
                      <rect x="1.5" y="1.5" width="21" height="15" rx="1.5" />
                      <path d="M12 5.5v7M8.5 9h7" />
                    </>
                  </Glyph>
                  <span>{wxFormat(_('Add %s to the layout'), windowName(view))}</span>
                </button>
              )}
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
