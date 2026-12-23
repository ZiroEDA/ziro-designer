// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
import { type JSX, useEffect, useState } from 'react';
// The desktop theme's own files, vendored — see the note below on why these
// are not KiCad bitmaps.
import informationIcon from '@ziroeda/bitmaps_png/sources/theme/dialog-information.png';
import warningIcon from '@ziroeda/bitmaps_png/sources/theme/dialog-warning.png';
import closeIcon from '@ziroeda/bitmaps_png/sources/theme/window-close.png';
import { _ } from '@ziroeda/wx/translation.js';
import type { MessageDialogIcon } from '../confirm_types.js';
import type { WX_INFOBAR, WX_INFOBAR_HYPERLINK } from '../eda_base_frame.js';

/**
 * `WX_INFOBAR` (common/widgets/wx_infobar.cpp), the strip above the canvas.
 *
 * The read-only case upstream is three calls (eeschema/files-io.cpp:844-847,
 * and pcbnew/pcb_edit_frame.cpp:2016 for the board):
 *
 *     m_infoBar->RemoveAllButtons();
 *     m_infoBar->AddCloseButton();
 *     m_infoBar->ShowMessage( _( "Schematic is read only." ),
 *                             wxICON_WARNING, MESSAGE_TYPE::OUTDATED_SAVE );
 *
 * so: icon, message, then buttons at the far right — the close button last,
 * because `AddButton` adds "in the right-most position" (wx_infobar.h:115).
 *
 * **The two glyphs are the desktop theme's, not KiCad's**, which is the one
 * place in this app where that is true and is worth explaining.
 *
 * `wxICON_WARNING` and `wxBitmapButton::NewCloseButton` do not draw KiCad
 * bitmaps: they ask the ART PROVIDER, so what appears is whatever the GTK icon
 * theme supplies. Vendoring KiCad's own `dialog_warning.svg` therefore looked
 * right by convention and was visibly wrong — an amber triangle where KiCad on
 * this desktop draws a red disc. Proven rather than argued: sampling KiCad's
 * own window gives #e41f3b for the icon and #c7162b x126 with #ffffff x12 for
 * the close button, and Yaru's `16x16/status/dialog-warning.png` and
 * `16x16/actions/window-close.png` have exactly those counts.
 *
 * So these are Yaru's files, byte-identical, at 16x16 because that is the
 * `wxART_BUTTON` size hint GTK reports. They are **CC-BY-SA-4.0**, which is
 * one-way compatible with this project's GPL-3.0-or-later; the attribution is
 * in NOTICE.md. They live under `assets/theme/` rather than `assets/toolbar/`
 * so their provenance is obvious: everything in `toolbar/` is KiCad's.
 *
 * Dismissal is local and re-arms on a new message, which is what upstream does
 * by construction: closing hides the bar, the next `ShowMessage` shows it again.
 */
/**
 * The bar itself, for every caller — `ShowMessage( text, wxICON_WARNING )`.
 *
 * `closable` is `AddCloseButton()`, which not every call site makes: the strip
 * above a canvas has one, and the one inside a dialog
 * (`PANEL_ZONE_PROPERTIES::updateInfoBar`) does not, because that bar is
 * dismissed by fixing what it is complaining about.
 *
 * `className` is for the caller's own layout only. The icon, the ink, the
 * height and the inset belong to `.ze-infobar` and must never be restated at a
 * call site.
 */
export function Infobar({
  message,
  icon = 'warning',
  actionLabel,
  onAction,
  actions = [],
  closable = false,
  onClose,
  className,
}: {
  message: string;
  /** `ShowMessage( aMessage, aFlags )`'s wxICON_WARNING / wxICON_INFORMATION: Yaru's 16x16 status icon. */
  icon?: 'warning' | 'information';
  actionLabel?: string;
  onAction?: () => void;
  /** `AddButton( wxHyperlinkCtrl* )` for each, in the order added, after `actionLabel`'s. */
  actions?: readonly { label: string; onAction: () => void }[];
  closable?: boolean;
  /** The close button was pressed: the bar has hidden itself, and the caller may follow it. */
  onClose?: () => void;
  className?: string;
}): JSX.Element | null {
  // Keyed on the message so a different one re-opens a bar the user closed,
  // rather than staying hidden for the life of the frame.
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);
  if (hiddenFor === message) return null;

  return (
    <div className={`ze-infobar${className ? ` ${className}` : ''}`} role="status">
      <img
        className="ze-infobar-icon"
        src={icon === 'information' ? informationIcon : warningIcon}
        alt=""
        aria-hidden="true"
      />
      {/* `margin-right: auto` lives on this, so everything after it is pushed
          to the right edge the way the sizer's spacer pushes the buttons. */}
      <span className="msg">{message}</span>
      {[...(actionLabel && onAction ? [{ label: actionLabel, onAction }] : []), ...actions].map(
        (a) => (
          <button key={a.label} type="button" onClick={a.onAction}>
            {a.label}
          </button>
        ),
      )}
      {/* `AddCloseButton()` (wx_infobar.cpp:375-382), rightmost, and it only
          hides the bar. The tooltip is upstream's own default string. */}
      {closable && (
        <button
          type="button"
          className="ze-infobar-close"
          title={_('Hide this message.')}
          aria-label={_('Hide this message.')}
          onClick={() => {
            setHiddenFor(message);
            onClose?.();
          }}
        >
          <img src={closeIcon} alt="" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/**
 * The read-only strip above a canvas: the same bar, with the close button the
 * three `files-io.cpp` call sites add.
 */
export function ReadOnlyNotice(props: {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}): JSX.Element | null {
  return <Infobar {...props} closable className="ze-readonly-infobar" />;
}

/**
 * `m_infoBar = new WX_INFOBAR( this )`: \a aFrame's own bar, which it and its tools post into.
 *
 * @return the bar as it stands, for the frame's layout; null while it is hidden.
 */
export function useFrameInfobar(aFrame: {
  SetInfoBar(aInfoBar: WX_INFOBAR | null): void;
}): JSX.Element | null {
  const [shown, setShown] = useState<{
    message: string;
    icon: MessageDialogIcon;
    buttons: WX_INFOBAR_HYPERLINK[];
  } | null>(null);

  useEffect(() => {
    let buttons: WX_INFOBAR_HYPERLINK[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    const clear = (): void => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const show = (aMessage: string, aFlags: MessageDialogIcon = 'information'): void => {
      clear();
      setShown({ message: aMessage, icon: aFlags, buttons: [...buttons] });
    };

    aFrame.SetInfoBar({
      IsLocked: () => false,
      AddButton: (aButton) => {
        buttons.push(aButton);
      },
      RemoveAllButtons: () => {
        buttons = [];
      },
      ShowMessage: show,
      ShowMessageFor: (aMessage, aTime, aFlags) => {
        show(aMessage, aFlags);
        timer = setTimeout(() => setShown(null), aTime);
      },
      Dismiss: () => {
        clear();
        setShown(null);
      },
    });

    return () => {
      clear();
      aFrame.SetInfoBar(null);
    };
  }, [aFrame]);

  return (
    shown && (
      <Infobar
        message={shown.message}
        icon={shown.icon === 'information' ? 'information' : 'warning'}
        actions={shown.buttons.map((b) => ({ label: b.label, onAction: b.onClick }))}
        closable
        onClose={() => setShown(null)}
      />
    )
  );
}
