// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/dialogs/dialog_user_defined_signals.{h,cpp}`: `DIALOG_USER_DEFINED_SIGNALS`, the
 * expressions the user adds to the simulator's signals list.
 *
 * Not here yet: the Scintilla autocomplete list (onScintillaCharAdded), as for every other cell
 * upstream edits with GRID_CELL_STC_EDITOR.
 */
import { type JSX, useState } from 'react';
import { HtmlMessageBox } from '@ziroeda/common/dialogs/html_message_box.js';
import { GRID_TRICKS } from '@ziroeda/common/grid_tricks.js';
import { WX_GRID } from '@ziroeda/common/widgets/wx_grid.js';
import { wxGridCellAttr } from '@ziroeda/wx/grid.js';
import { _ } from '@ziroeda/wx/translation.js';
import { USER_DEFINED_SIGNALS_HELP } from '../sim/user_defined_signals_help_md.js';
import type { USER_DEFINED_SIGNALS_ARG } from '../tools/simulator_control.js';
import { DialogUserDefinedSignalsBase } from './dialog_user_defined_signals_base.js';

export class DIALOG_USER_DEFINED_SIGNALS {
  readonly m_grid = new WX_GRID();
  readonly m_gridTricks: GRID_TRICKS;

  constructor(private readonly m_arg: USER_DEFINED_SIGNALS_ARG) {
    this.m_grid.CreateGrid(0, 2);
    this.m_gridTricks = new GRID_TRICKS(this.m_grid);

    const attr = new wxGridCellAttr();
    attr.SetReadOnly();
    this.m_grid.SetColAttr(1, attr);
    this.m_grid.SetColSize(0, 400);
    this.m_grid.SetColSize(1, 0);

    for (const [id, signal] of m_arg.signals) this.addGridRow(signal, id);
  }

  private addGridRow(aText: string, aId: number): void {
    const row = this.m_grid.GetNumberRows();

    this.m_grid.AppendRows(1);
    this.m_grid.SetCellValue(row, 0, aText);
    this.m_grid.SetCellValue(row, 1, String(aId));
  }

  onAddSignal(): void {
    this.m_grid.OnAddRow(() => {
      let newId = 0;

      for (let ii = 0; ii < this.m_grid.GetNumberRows(); ++ii)
        newId = Math.max(newId, Number(this.m_grid.GetCellValue(ii, 1)) + 1);

      this.addGridRow('', newId);
      return [this.m_grid.GetNumberRows() - 1, 0];
    });
  }

  onDeleteSignal(): void {
    this.m_grid.OnDeleteRows((row) => {
      this.m_grid.DeleteRows(row, 1);
    });
  }

  TransferDataFromWindow(): boolean {
    if (!this.m_grid.CommitPendingChanges()) return false;

    const signals = new Map<number, string>();

    for (let ii = 0; ii < this.m_grid.GetNumberRows(); ++ii) {
      const signal = this.m_grid.GetCellValue(ii, 0);

      if (signal !== '') signals.set(Number(this.m_grid.GetCellValue(ii, 1)), signal);
    }

    this.m_arg.signals = signals;
    return true;
  }
}

export function DialogUserDefinedSignals({
  arg,
  onOk,
  onCancel,
}: {
  arg: USER_DEFINED_SIGNALS_ARG;
  onOk: () => void;
  onCancel: () => void;
}): JSX.Element {
  const [dlg] = useState(() => new DIALOG_USER_DEFINED_SIGNALS(arg));
  const [help, setHelp] = useState(false);

  return (
    <>
      <DialogUserDefinedSignalsBase
        dlg={dlg}
        onFormattingHelp={() => setHelp(true)}
        onOk={() => {
          if (dlg.TransferDataFromWindow()) onOk();
        }}
        onCancel={onCancel}
      />
      {help && (
        <HtmlMessageBox
          caption={_('Syntax Help')}
          html={USER_DEFINED_SIGNALS_HELP}
          onClose={() => setHelp(false)}
        />
      )}
    </>
  );
}
