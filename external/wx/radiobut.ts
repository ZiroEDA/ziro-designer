// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from wxWidgets (wxWindows Library Licence).
import { wxCheckBox } from './checkbox.js';

/**
 * `wxRadioButton` (wx/radiobut.h), the model half. Turning one on turns the rest of its group off;
 * `wxRB_GROUP` starts a group, here by leaving \a aGroupOf out.
 */
export class wxRadioButton extends wxCheckBox {
  private readonly m_group: wxRadioButton[];

  constructor(aLabel: string, aGroupOf: wxRadioButton | null = null) {
    super(aLabel, aGroupOf === null);
    this.m_group = aGroupOf ? aGroupOf.m_group : [];
    this.m_group.push(this);
  }

  override SetValue(aValue: boolean): void {
    if (aValue) {
      for (const button of this.m_group) if (button !== this) button.SetValue(false);
    }

    super.SetValue(aValue);
  }
}
