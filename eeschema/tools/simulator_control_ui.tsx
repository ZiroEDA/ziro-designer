// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `NETLIST_VIEW_DIALOG` (eeschema/tools/simulator_control.cpp): the SPICE netlist the simulator is
 * given, over what writing it reported.
 */
import { type JSX, useState } from 'react';
import { DialogShim } from '@ziroeda/common/dialog_shim.js';
import { WX_HTML_REPORT_BOX } from '@ziroeda/common/widgets/wx_html_report_box.js';
import { wxALL, wxEXPAND, wxVERTICAL } from '@ziroeda/wx/defs.js';
import { BoxSizer, SizerItem } from '@ziroeda/wx/sizer.js';
import { SplitterWindowView } from '@ziroeda/wx/splitter.js';
import { wxSplitterWindow } from '@ziroeda/wx/splitter_window.js';
import { StyledTextCtrl } from '@ziroeda/wx/stc.js';
import { _ } from '@ziroeda/wx/translation.js';
import type { NETLIST_VIEW_DIALOG_ARG } from './simulator_control.js';

/** `wxSize( 800, 800 )`. */
const SIZE = { width: 800, height: 800 }; // [data]

const escapeHtml = (aText: string): string =>
  aText.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function NetlistViewDialog({
  arg,
  onClose,
}: {
  arg: NETLIST_VIEW_DIALOG_ARG;
  onClose: () => void;
}): JSX.Element {
  const [splitter] = useState(() => {
    const s = new wxSplitterWindow('horizontal', 760);

    s.SetMinimumPaneSize(40);
    s.SetSashGravity(0.9);
    return s;
  });
  const report = arg.reporter.GetMessages();

  return (
    <DialogShim title={_('SPICE Netlist')} onClose={onClose} style={SIZE}>
      <BoxSizer orient={wxVERTICAL}>
        <SizerItem proportion={1} flag={wxEXPAND | wxALL} border={5}>
          <SplitterWindowView
            splitter={splitter}
            window1={
              <StyledTextCtrl
                lineNumbers
                readOnly
                wrap
                value={arg.netlist}
                ariaLabel={_('SPICE Netlist')}
              />
            }
            window2={
              <WX_HTML_REPORT_BOX
                messages={report === '' ? [] : report.trimEnd().split('\n').map(escapeHtml)}
              />
            }
          />
        </SizerItem>
      </BoxSizer>
    </DialogShim>
  );
}
