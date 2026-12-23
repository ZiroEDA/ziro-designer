// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from wxWidgets (wxWindows Library Licence).
/**
 * `wxTextCtrl` (wx/textctrl.h), the model half: the text, whether it can be typed in, and where
 * the insertion point was put. A view draws it, and redraws when the listener fires.
 */
export class wxTextCtrl {
  private m_value = '';
  private m_enabled = true;
  private m_atEnd = false;
  private m_onChange: (() => void) | null = null;

  SetChangeListener(aListener: (() => void) | null): void {
    this.m_onChange = aListener;
  }

  GetValue(): string {
    return this.m_value;
  }

  SetValue(aValue: string): void {
    this.m_value = aValue;
    this.m_atEnd = false;
    this.m_onChange?.();
  }

  AppendText(aText: string): void {
    this.m_value += aText;
    this.m_onChange?.();
  }

  Clear(): void {
    this.SetValue('');
  }

  /** The end of the text is scrolled into view. */
  SetInsertionPointEnd(): void {
    this.m_atEnd = true;
    this.m_onChange?.();
  }

  IsInsertionPointAtEnd(): boolean {
    return this.m_atEnd;
  }

  Enable(aEnable = true): void {
    this.m_enabled = aEnable;
    this.m_onChange?.();
  }

  IsEnabled(): boolean {
    return this.m_enabled;
  }
}
