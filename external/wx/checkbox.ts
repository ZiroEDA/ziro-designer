// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from wxWidgets (wxWindows Library Licence).
/** `wxCheckBox` (wx/checkbox.h), the model half: a view draws it, and redraws on the listener. */
export class wxCheckBox {
  private m_enabled = true;
  private m_onChange: (() => void) | null = null;

  constructor(
    private m_label = '',
    private m_value = false,
  ) {}

  SetChangeListener(aListener: (() => void) | null): void {
    this.m_onChange = aListener;
  }

  GetValue(): boolean {
    return this.m_value;
  }

  IsChecked(): boolean {
    return this.m_value;
  }

  SetValue(aValue: boolean): void {
    this.m_value = aValue;
    this.m_onChange?.();
  }

  GetLabel(): string {
    return this.m_label;
  }

  SetLabel(aLabel: string): void {
    this.m_label = aLabel;
    this.m_onChange?.();
  }

  Enable(aEnable = true): void {
    this.m_enabled = aEnable;
    this.m_onChange?.();
  }

  IsEnabled(): boolean {
    return this.m_enabled;
  }
}
