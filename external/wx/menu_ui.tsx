// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * The page's half of `wxMenu` / `wxMenuBar` (menu.ts): GTK's menu bar drop-downs and the
 * cursor-positioned popup (`wxWindow::PopupMenu`), drawn from a menu's rows. Was
 * common/tool/action_menu_bar.tsx until 10-10; KiCad's ACTION_MENU builds on wxMenu and never
 * draws a menu itself.
 */
import { useEffect, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react';

// The data types live with the wxMenu model (menu.ts); re-exported here so
// every existing importer keeps working.
import { type Menu, type MenuItem, type wxMenu, wxMenuItem } from './menu.js';
import { useModalEscape } from './dialog.js';
import { _ } from './translation.js';
import { useTranslations } from './translation_ui.js';
export type { Menu, MenuItem };

// ---- submenu scroll arrows (was common/tool/action_menu_scroll.ts) ----
/**
 * Whether a drop-down shows GTK's scroll arrows, and which.
 *
 * GTK grows arrows on a menu too tall for the monitor and shows one only at an
 * end there is still something beyond: none at the top until you have scrolled,
 * none at the bottom once you have reached the end, and neither on a menu that
 * fits. Split out of `MenuBar.tsx` because it is the only testable part and the
 * test environment has no DOM.
 */

export interface ScrollEnds {
  up: boolean;
  down: boolean;
}

export const NO_ARROWS: ScrollEnds = { up: false, down: false };

/**
 * @param scrollTop    the pane's current scroll offset
 * @param scrollHeight the height of all the rows
 * @param clientHeight the visible height of the pane, 0 before it is laid out
 */
export function submenuEnds(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
): ScrollEnds {
  // `clientHeight` is 0 until the pane has been laid out, and `scrollHeight - 0`
  // then reads as a full menu's worth of "more below" — which is how an arrow
  // appeared on a three-item menu. Because the arrows are rows in the same flex
  // column, a spurious one also made the NEXT open measure arrow height rather
  // than row height and clamp the flyout to it, hiding the items outright.
  if (clientHeight === 0 || scrollHeight <= clientHeight + 1) return NO_ARROWS;
  const max = scrollHeight - clientHeight;
  return { up: scrollTop > 0, down: scrollTop < max - 1 };
}

/** Case-insensitive single-character key match, as wx matches an accelerator. */
const sameKey = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** A label with its mnemonic underlined — wx's rendering of the `&` in an
 *  ACTION_MENU string. The first occurrence wins, matched case-insensitively. */
function withMnemonic(label: string | undefined, mnemonic: string | undefined): ReactNode {
  if (!label || !mnemonic) return label;
  const i = label.toLowerCase().indexOf(mnemonic.toLowerCase());
  if (i < 0) return label;
  return (
    <>
      {label.slice(0, i)}
      <u>{label[i]}</u>
      {label.slice(i + 1)}
    </>
  );
}

/**
 * One dropdown row: separator, plain/CHECK item, or item with a flyout submenu. Exported for a
 * popup that draws its own rows and has one submenu among them (the project tree's Version
 * Control), so the flyout is this one and not a second.
 */
export function MenuEntry({ item, close }: { item: MenuItem; close: () => void }): JSX.Element {
  // The row is translated where it is drawn, not where it was built. KiCad's
  // ACTION_MENU does the same with an action's label - it stores the English
  // friendly name and calls wxGetTranslation when the menu is (re)created -
  // and a menu's rows here are often built once and memoised, so a `_()` at
  // the call site would freeze them in the language they were built in.
  useTranslations();
  const label = item.label !== undefined && !item.noTranslate ? _(item.label) : item.label;
  // The mnemonic is a letter of the English label. A translation marks its
  // own (`&Datei`), which the bare lookup drops, so none is underlined.
  const mnemonic = label === item.label ? item.mnemonic : undefined;
  const [subOpen, setSubOpen] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  /**
   * Where the flyout goes, in viewport coordinates.
   *
   * It is `position: fixed`, not `absolute`. An absolutely-positioned flyout is
   * still part of its ancestor's scrollable area, so the 45-row Set Language
   * menu made the whole *page* scroll — title bar and menu bar slid off the top
   * of the window. A desktop frame never scrolls; only the thing inside it
   * does. Fixed takes it out of flow, and the clamp below keeps it on screen
   * the way a WM keeps a popup on the monitor.
   */
  const [box, setBox] = useState<{ left: number; top: number } | null>(null);
  const [over, setOver] = useState<'up' | 'down' | null>(null);
  /** Which ends can still scroll: an arrow shows only when there is something
   *  that way, which is how GTK draws them — no arrow on a menu that is already
   *  at its top, none at the bottom once you have reached the end. */
  const [ends, setEnds] = useState({ up: false, down: false });

  const syncEnds = (): void => {
    const el = subRef.current?.querySelector('.ze-submenu-scroll');
    if (!el) return;
    // A menu that fits gets NO arrow at either end — GTK grows them only on a
    // menu too tall for the monitor. Two things made one appear on a three-item
    // menu and cover its first row:
    //
    //  - `clientHeight` is 0 until the pane has been laid out, and
    //    `scrollHeight - 0` then reads as a full menu's worth of "more below";
    //  - the arrows are part of this flex column, so once they were mounted the
    //    next open measured THEM instead of the rows and clamped the flyout to
    //    arrow height, which is what hid the items.
    //
    // Requiring real overflow closes both: no overflow, no arrows, and the
    // measurement sees rows again.
    setEnds(submenuEnds(el.scrollTop, el.scrollHeight, el.clientHeight));
  };

  useLayoutEffect(() => {
    if (!subOpen) {
      setBox(null);
      // Arrows must not survive the close: they are rows in this flex column, so
      // leaving them mounted makes the NEXT open measure arrow height and clamp
      // the flyout to it.
      setEnds(NO_ARROWS);
      return;
    }
    const row = rowRef.current;
    const el = subRef.current;
    if (!row || !el) return;
    const r = row.getBoundingClientRect();
    const w = el.offsetWidth;
    // `offsetHeight`, and the cap is CSS's, not ours. This used to set maxHeight
    // from `el.scrollHeight` — the flyout's own height — which is circular: the
    // element being measured already carried the previous render's clamp, so
    // every open re-clamped from the last one until the box collapsed to arrow
    // height. Measured on a ONE-row View > Panels flyout: max-height 34px, a
    // 26px row in an 8px pane, and a down arrow covering it.
    //
    // A menu is limited by the monitor and nothing else, so the cap is a
    // constant in the stylesheet and a short menu simply stays short.
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // Flip to the row's left edge when the flyout would run off the right, as
    // a WM flips a popup that will not fit on the monitor.
    const left = r.right + w <= vw - 4 ? r.right : Math.max(4, r.left - w);
    const top = Math.max(4, Math.min(r.top - 4, vh - 4 - h));
    setBox({ left, top });
    // The rows are laid out by now, so the ends are knowable.
    requestAnimationFrame(syncEnds);
  }, [subOpen]);

  // GTK scrolls a too-tall menu while the pointer rests on its arrow, rather
  // than exposing a scrollbar. One step per frame-ish, stopped on leave.
  useEffect(() => {
    if (!over) return;
    const el = subRef.current?.querySelector('.ze-submenu-scroll');
    if (!el) return;
    const id = setInterval(() => {
      el.scrollTop += over === 'up' ? -12 : 12;
      syncEnds();
    }, 30);
    return () => clearInterval(id);
  }, [over]);

  if (item.sep) return <div className="ze-msep" />;
  const sub = item.submenu ?? item.items;
  const hasSub = !!sub && sub.length > 0;
  return (
    <div
      ref={rowRef}
      className={`ze-mitem${item.disabled ? ' disabled' : ''}${hasSub ? ' has-sub' : ''}`}
      style={hasSub ? { position: 'relative' } : undefined}
      title={item.tooltip !== undefined ? _(item.tooltip) : undefined}
      onMouseEnter={() => {
        if (hasSub) setSubOpen(true);
        item.onHover?.(true);
      }}
      onMouseLeave={() => {
        if (hasSub) setSubOpen(false);
        item.onHover?.(false);
      }}
      onClick={() => {
        if (item.disabled || hasSub) return;
        close();
        item.action?.();
      }}
    >
      {/* No bitmap. `appearance.use_icons_in_menus` defaults TRUE on Linux
          (common_settings.cpp:94-99 — it is off only on __WXMAC__), so KiCad
          does attach a bitmap to the item via KIUI::AddBitmapToMenuItem
          (action_menu.cpp:159). GTK3 then draws nothing: `gtk-menu-images` was
          deprecated and turned off upstream, so menu-item images do not render
          at all. [px] a real Schematic Editor File menu has an empty gutter —
          Save, Print and Plot carry icons in ours and none in KiCad's.

          The check mark stays: that is a wxITEM_CHECK item, not a bitmap, and
          GTK renders it. */}
      <span className="mico">{item.checked ? <span className="mcheck">✓</span> : null}</span>
      <span className="lbl">{withMnemonic(label, mnemonic)}</span>
      {item.shortcut && <span className="sc">{item.shortcut}</span>}
      {/* The same drawn chevron the project tree's twisty uses, rather than a
          glyph: a solid ▸ is a different weight from every other expander in
          the app, and its size is at the mercy of whichever font has it. */}
      {hasSub && <span className="twisty expandable sub-arrow" />}
      {hasSub && subOpen && !item.disabled && (
        <div
          ref={subRef}
          className="ze-dropdown ze-submenu"
          style={{
            position: 'fixed',
            left: box ? box.left : -9999,
            top: box ? box.top : 0,
            visibility: box ? 'visible' : 'hidden',
          }}
        >
          {/* A GTK menu too tall for the monitor scrolls while the pointer
              rests on an end arrow — it shows no scrollbar. The arrow itself is
              the app's own chevron, the same one the tree twisty and the
              submenu marker draw, rotated: a solid triangle would be a
              different weight from every other arrow in the app. */}
          {ends.up && (
            <div
              className="ze-submenu-arrow up"
              onMouseEnter={() => setOver('up')}
              onMouseLeave={() => setOver(null)}
            >
              <span className="twisty expandable" />
            </div>
          )}
          {/* Opted out of the overlay indicator: GTK gives a menu scroll
              arrows and never a scrollbar, so the one scroll container in the
              app that must NOT grow a bar is this one. */}
          <div className="ze-submenu-scroll" data-ze-no-overlay-scroll onScroll={syncEnds}>
            {sub!.map((s, i) => (
              <MenuEntry key={s.label ?? `s${i}`} item={s} close={close} />
            ))}
          </div>
          {ends.down && (
            <div
              className="ze-submenu-arrow down"
              onMouseEnter={() => setOver('down')}
              onMouseLeave={() => setOver(null)}
            >
              <span className="twisty expandable" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** A wxMenu's rows for the shared ContextMenu. */
export function wxMenuContextItems(aMenu: wxMenu, aOnSelect: (aId: number) => void): MenuItem[] {
  return aMenu.GetMenuItems().map((item): MenuItem => {
    if (item.IsSeparator()) return { sep: true };

    const shortcut = item.GetAccelString();

    return {
      label: wxMenuItem.GetLabelText(item.GetItemLabel()),
      ...(shortcut ? { shortcut } : {}),
      ...(item.GetHelp() ? { tooltip: item.GetHelp() } : {}),
      ...(item.IsCheckable() ? { checked: item.IsChecked() } : {}),
      disabled: !item.IsEnabled(),
      action: () => aOnSelect(item.GetId()),
    };
  });
}

/** A cursor-positioned popup (KiCad's TOOL_MENU shown on right-click): the
 *  same rows and styling as the menu-bar dropdowns, kept on-screen near the
 *  viewport edges, closed by an outside click or Escape. */
export function ContextMenu({
  items,
  x,
  y,
  onClose,
}: {
  items: MenuItem[];
  x: number;
  y: number;
  onClose: () => void;
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  // A popped-up wxMenu grabs the keyboard, so Escape dismisses the menu before
  // the dialog under it ever sees the key. That is the modal stack's rule -
  // last mounted wins - so the menu registers there rather than running its own
  // listener beside it, which would have closed both at once. It also keeps
  // Escape off the editor's hotkey handler, which would clear the selection.
  useModalEscape(onClose);

  useEffect(() => {
    /**
     * The click that dismisses a popup menu is EATEN by the menu, and the
     * canvas under it never sees it.
     *
     * That is not a nicety, it is how the toolkit works.
     * `TOOL_MANAGER::DispatchContextMenu` (tool_manager.cpp:978-980) shows the
     * menu with `frame->PopupMenu( menu.get(), ... )` — a blocking call that
     * runs a nested modal loop with a pointer grab. Every button event from
     * the moment the menu is up belongs to the menu shell; the first click
     * outside dismisses it and stops there, and only the NEXT click reaches
     * the canvas, where `PCB_SELECTION_TOOL::Main` (pcb_selection_tool.cpp:326-347)
     * runs `selectPoint()` and clears the selection because nothing was hit.
     *
     * So: right-click a footprint, click empty canvas — the menu goes and the
     * footprint stays selected. Click again and the selection goes. Ours ran
     * the canvas handler and the dismissal off the same click, so opening a
     * menu and clicking away lost the selection in one go.
     *
     * The listener is `pointerdown` in the CAPTURE phase because that is the
     * only place early enough: the canvas is wired with `onPointerDown`, and
     * `pointerdown` precedes `mousedown`, so a bubble-phase `mousedown`
     * listener (what this was) closes the menu strictly AFTER the canvas has
     * already acted on the same gesture. `window` is the first node in the
     * capture path, so stopping here stops it everywhere.
     */
    const grabRestOfGesture = (): void => {
      // The grab is the whole press-release cycle, not just the press: the
      // compatibility mouse events and the click that follow this pointerdown
      // are the menu's too, or a frame listening on `click` rather than
      // `pointerdown` would still act on the dismissal. Released on the next
      // pointerdown — the second click, the one that IS the canvas's.
      const swallowed = [
        'pointerup',
        'pointercancel',
        'mousedown',
        'mouseup',
        'click',
        'auxclick',
        'contextmenu',
      ];
      const swallow = (ev: Event): void => {
        ev.preventDefault();
        ev.stopPropagation();
      };
      const release = (): void => {
        for (const type of swallowed) window.removeEventListener(type, swallow, true);
        window.removeEventListener('pointerdown', release, true);
      };
      for (const type of swallowed) window.addEventListener(type, swallow, true);
      // Added while this pointerdown is still being dispatched, so it cannot
      // fire for this one — only for the next.
      window.addEventListener('pointerdown', release, true);
    };

    const onPointerDown = (e: PointerEvent): void => {
      if (!ref.current || ref.current.contains(e.target as Node)) return;
      e.preventDefault();
      e.stopPropagation();
      grabRestOfGesture();
      onClose();
    };
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      // The `\tA` half of an ACTION_MENU label is a live key while the menu is
      // up, not decoration: KiCad's disambiguation menu is worked by typing the
      // row number. Only single-character hints qualify — "Ctrl+S" is a hint
      // about a global hotkey, and swallowing it here would break it.
      if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
      const hit = items.find(
        (it) => !it.sep && !it.disabled && it.shortcut?.length === 1 && sameKey(it.shortcut, e.key),
      );
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
      hit.action?.();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    // Kept as the fallback for anything that reaches the frame as a plain
    // mouse event with no pointer event ahead of it.
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose, items]);

  // Whether this menu is taller than the screen. It is not styled as scrollable
  // unconditionally: a scroll container clips its overflow on *both* axes, and
  // the flyout submenus hang off the right edge, so a menu that fits must stay
  // unclipped or Grouping and Zoom would lose their submenus.
  const [tooTall, setTooTall] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setTooTall(r.height > window.innerHeight - 8);
    setPos({
      left: Math.min(x, Math.max(4, window.innerWidth - r.width - 4)),
      top: Math.min(y, Math.max(4, window.innerHeight - r.height - 4)),
    });
  }, [x, y]);

  return (
    <div
      ref={ref}
      className="ze-dropdown ze-context"
      style={{
        position: 'fixed',
        left: pos.left,
        top: pos.top,
        zIndex: 1000,
        // A menu taller than the screen used to be clamped to top: 4 and then
        // simply run off the bottom, with everything past the edge unreachable
        // — and the selection menu over a symbol is 28 entries, which is taller
        // than a 1200px screen. wx scrolls a menu that does not fit; so do we.
        ...(tooTall
          ? { maxHeight: 'calc(100vh / var(--ui-zoom, 1) - 8px)', overflowY: 'auto' as const }
          : {}),
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((it, i) => (
        <MenuEntry key={it.label ?? `s${i}`} item={it} close={onClose} />
      ))}
    </div>
  );
}

/** A KiCad-style menu bar with click-to-open dropdowns and hover-to-switch. */
export function MenuBar({
  menus,
  leftSlot,
  titleRight,
  title,
}: {
  menus: Menu[];
  leftSlot?: ReactNode;
  /**
   * The right end of the TITLE bar, not of the menu row.
   *
   * It used to be the menu row, and that was the whole complaint: a row whose
   * every other child is a menu title had an account address and two links
   * jammed on the end of it, reading as three more menus. The title bar is
   * where a window-level control belongs -- the home link already rides there
   * for the same reason -- and the title itself is absolutely centred, so a
   * flex child at the end cannot push it off centre.
   */
  titleRight?: ReactNode;
  /** KiCad-style "<project>, <Editor>" shown in the bar (window-title info). */
  title?: ReactNode;
}): JSX.Element {
  const [open, setOpen] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  // `ReCreateMenuBar()` on a language change: the bar re-renders with the new `_()`.
  useTranslations();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(null);
    };
    // A click into another document (a page in an iframe) never reaches this one, but takes the
    // focus from it; a native menu closes then too.
    const onBlur = () => setOpen(null);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('blur', onBlur);
    };
  }, [open]);

  return (
    <div className="ze-framechrome">
      {/* The WM title bar. Upstream this is not drawn by the application at all:
          `SetTitle()` hands the string to the window manager, which paints it
          above the menu bar in "Cantarell Bold 11". A browser tab has no WM
          title bar — that carrier is browser-forced — but the row it lives in
          is not, and putting it inside the menu bar (a row KiCad has no title
          in) is what forced it down to 8pt. The home link rides here too: it
          has no KiCad counterpart, and the title bar is where a window-level
          control belongs. */}
      {(title || leftSlot || titleRight) && (
        <div className="ze-titlebar">
          {leftSlot}
          {title && <div className="ze-titlebar-title">{title}</div>}
          {titleRight && <div className="ze-titlebar-right">{titleRight}</div>}
        </div>
      )}
      <div className="ze-menubar" ref={ref}>
        {menus.map((menu) => (
          <div
            key={menu.label}
            className={`ze-menu${open === menu.label ? ' open' : ''}`}
            onClick={() => setOpen((o) => (o === menu.label ? null : menu.label))}
            onMouseEnter={() => open && setOpen(menu.label)}
          >
            {_(menu.label)}
            {open === menu.label && (
              <div className="ze-dropdown" onClick={(e) => e.stopPropagation()}>
                {menu.items.map((it, i) => (
                  <MenuEntry key={it.label ?? `s${i}`} item={it} close={() => setOpen(null)} />
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
