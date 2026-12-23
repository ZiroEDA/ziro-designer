// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `DIALOG_USER_DEFINED_SIGNALS_BASE` (eeschema/dialogs/dialog_user_defined_signals_base.cpp): the
 * sizer tree, Add() for Add().
 */
import type { JSX } from 'react';
import { DialogShim } from '@ziroeda/common/dialog_shim.js';
import { StdBitmapButton } from '@ziroeda/common/widgets/std_bitmap_button.js';
import { HyperlinkCtrl } from '@ziroeda/wx/controls.js';
import {
  wxALL,
  wxEXPAND,
  wxHORIZONTAL,
  wxLEFT,
  wxRIGHT,
  wxTOP,
  wxVERTICAL,
} from '@ziroeda/wx/defs.js';
import { WxGridView } from '@ziroeda/wx/grid_ui.js';
import {
  BoxSizer,
  SizerItem,
  Spacer,
  StdDialogButtonSizer,
  StretchSpacer,
} from '@ziroeda/wx/sizer.js';
import { _ } from '@ziroeda/wx/translation.js';
import type { DIALOG_USER_DEFINED_SIGNALS } from './dialog_user_defined_signals.js';

const SIDES = wxRIGHT | wxLEFT;

export function DialogUserDefinedSignalsBase({
  dlg,
  onFormattingHelp,
  onOk,
  onCancel,
}: {
  dlg: DIALOG_USER_DEFINED_SIGNALS;
  onFormattingHelp: () => void;
  onOk: () => void;
  onCancel: () => void;
}): JSX.Element {
  return (
    <DialogShim title={_('User-defined Signals')} onClose={onCancel}>
      <BoxSizer orient={wxVERTICAL}>
        <SizerItem proportion={1} flag={wxEXPAND | wxTOP | SIDES} border={10} minSize={[400, 120]}>
          <div className="ze-grid-pane">
            {/* Column 1, the id, has no width. */}
            <WxGridView
              grid={dlg.m_grid}
              tricks={dlg.m_gridTricks}
              colLabels={false}
              flexCol={0}
              columns={[{ width: 400 }, { width: 0 }]}
              ariaLabel={_('User-defined Signals')}
            />
          </div>
        </SizerItem>
        <SizerItem flag={wxEXPAND | SIDES} border={10}>
          <BoxSizer orient={wxHORIZONTAL}>
            <SizerItem flag={wxTOP | wxRIGHT} border={5}>
              <StdBitmapButton
                bitmap="small_plus"
                title={_('Add field')}
                onClick={() => dlg.onAddSignal()}
              />
            </SizerItem>
            <Spacer width={20} />
            <SizerItem flag={wxTOP | SIDES} border={5}>
              <StdBitmapButton
                bitmap="small_trash"
                title={_('Delete field')}
                onClick={() => dlg.onDeleteSignal()}
              />
            </SizerItem>
            <StretchSpacer />
            <SizerItem flag={wxTOP | wxRIGHT} border={4}>
              <HyperlinkCtrl
                label={_('Syntax help')}
                title={_('Show syntax help window')}
                onClick={onFormattingHelp}
              />
            </SizerItem>
          </BoxSizer>
        </SizerItem>
        <SizerItem flag={wxALL | wxEXPAND} border={5}>
          <StdDialogButtonSizer onOk={onOk} onCancel={onCancel} />
        </SizerItem>
      </BoxSizer>
    </DialogShim>
  );
}
