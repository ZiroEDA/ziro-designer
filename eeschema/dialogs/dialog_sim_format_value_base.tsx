// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `DIALOG_SIM_FORMAT_VALUE_BASE` (eeschema/dialogs/dialog_sim_format_value_base.cpp): the sizer
 * tree, Add() for Add().
 */
import { type JSX, useState } from 'react';
import { DialogShim } from '@ziroeda/common/dialog_shim.js';
import { StaticText } from '@ziroeda/wx/controls.js';
import { ChoiceView } from '@ziroeda/wx/controls_ui.js';
import {
  wxALIGN_CENTER_VERTICAL,
  wxALL,
  wxEXPAND,
  wxHORIZONTAL,
  wxLEFT,
  wxRIGHT,
  wxTOP,
  wxVERTICAL,
} from '@ziroeda/wx/defs.js';
import {
  BoxSizer,
  FlexGridSizer,
  SizerItem,
  Spacer,
  StdDialogButtonSizer,
} from '@ziroeda/wx/sizer.js';
import { SpinCtrl } from '@ziroeda/wx/spin_ctrl.js';
import { _ } from '@ziroeda/wx/translation.js';
import type { DIALOG_SIM_FORMAT_VALUE } from './dialog_sim_format_value.js';

const CENTER = wxALIGN_CENTER_VERTICAL;
const SIDES = wxRIGHT | wxLEFT;

export function DialogSimFormatValueBase({
  dlg,
  onOk,
  onCancel,
}: {
  dlg: DIALOG_SIM_FORMAT_VALUE;
  onOk: () => void;
  onCancel: () => void;
}): JSX.Element {
  const [precision, setPrecision] = useState(dlg.m_precision);

  return (
    <DialogShim title={dlg.m_title} hashKey="Format %s" onClose={onCancel}>
      <BoxSizer orient={wxVERTICAL}>
        <SizerItem flag={wxEXPAND | wxTOP | SIDES} border={10}>
          <FlexGridSizer cols={2} vgap={8} growableCols={[1]}>
            <SizerItem flag={CENTER | wxLEFT} border={5}>
              <StaticText label={_('Significant digits:')} />
            </SizerItem>
            <SizerItem flag={CENTER | wxEXPAND | SIDES} border={5}>
              <SpinCtrl
                value={precision}
                min={1}
                max={9}
                ariaLabel={_('Significant digits:')}
                onChange={(n) => {
                  dlg.m_precision = n;
                  setPrecision(n);
                }}
              />
            </SizerItem>
            <SizerItem flag={CENTER | wxLEFT} border={5}>
              <StaticText label={_('Range:')} />
            </SizerItem>
            <SizerItem flag={wxEXPAND | SIDES | CENTER} border={5}>
              <ChoiceView ctrl={dlg.m_rangeCtrl} ariaLabel={_('Range:')} />
            </SizerItem>
          </FlexGridSizer>
        </SizerItem>
        <SizerItem flag={wxEXPAND} border={5}>
          <BoxSizer orient={wxHORIZONTAL}>
            <Spacer width={50} proportion={1} flag={wxEXPAND} border={5} />
            <SizerItem flag={wxEXPAND | wxALL} border={5}>
              <StdDialogButtonSizer onOk={onOk} onCancel={onCancel} />
            </SizerItem>
          </BoxSizer>
        </SizerItem>
      </BoxSizer>
    </DialogShim>
  );
}
