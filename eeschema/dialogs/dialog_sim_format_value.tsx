// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/dialogs/dialog_sim_format_value.{h,cpp}`: `DIALOG_SIM_FORMAT_VALUE`, how many digits
 * and which SI prefix a simulator value is shown with.
 */
import { type JSX, useState } from 'react';
import { wxChoice } from '@ziroeda/wx/choice.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import { SPICE_VALUE, type SPICE_VALUE_FORMAT, UNIT_PREFIX } from '../sim/spice_value.js';
import { DialogSimFormatValueBase } from './dialog_sim_format_value_base.js';

/** The units a range ends with, and what they measure. */
const QUANTITIES: readonly [string, () => string][] = [
  ['V', () => _('Voltage')],
  ['A', () => _('Current')],
  ['s', () => _('Time')],
  ['Hz', () => _('Frequency')],
  ['dB', () => _('Gain')],
  ['°', () => _('Phase')],
];

export class DIALOG_SIM_FORMAT_VALUE {
  readonly m_rangeCtrl = new wxChoice();
  m_precision: number;
  readonly m_title: string;
  private readonly m_units: string;

  constructor(private readonly m_format: SPICE_VALUE_FORMAT) {
    const range = m_format.Range;
    const quantity = QUANTITIES.find(([units]) => range.endsWith(units));

    // Upstream takes three characters for "dB", which puts the prefix into the units too.
    if (quantity) this.m_units = quantity[0];
    else if (
      range.startsWith('~') ||
      SPICE_VALUE.ParseSIPrefix(range[0] ?? '') !== UNIT_PREFIX.PFX_NONE
    )
      this.m_units = range.slice(1);
    else this.m_units = range;

    this.m_title = wxFormat(_('Format %s'), quantity ? quantity[1]() : _('Value'));
    this.m_precision = m_format.Precision;

    this.m_rangeCtrl.Append(_('Auto'));

    for (const prefix of ['f', 'p', 'n', 'u', 'm', '', 'K', 'M', 'G', 'T', 'P'])
      this.m_rangeCtrl.Append(prefix + this.m_units);

    if (range.startsWith('~')) this.m_rangeCtrl.SetSelection(0);
    else this.m_rangeCtrl.SetStringSelection(range);
  }

  TransferDataFromWindow(): boolean {
    this.m_format.Precision = Math.min(Math.max(this.m_precision, 1), 9);
    this.m_format.Range =
      this.m_rangeCtrl.GetSelection() === 0
        ? `~${this.m_units}`
        : this.m_rangeCtrl.GetStringSelection();
    return true;
  }
}

export function DialogSimFormatValue({
  format,
  onOk,
  onCancel,
}: {
  format: SPICE_VALUE_FORMAT;
  onOk: () => void;
  onCancel: () => void;
}): JSX.Element {
  const [dlg] = useState(() => new DIALOG_SIM_FORMAT_VALUE(format));

  return (
    <DialogSimFormatValueBase
      dlg={dlg}
      onOk={() => {
        if (dlg.TransferDataFromWindow()) onOk();
      }}
      onCancel={onCancel}
    />
  );
}
