// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from wxWidgets (wxWindows Library Licence).
/**
 * The control models (`wxTextCtrl`, `wxChoice`, `wxCheckBox`, `wxCheckListBox`) drawn with the
 * shared controls: a dialog that keeps its members as models hands them to these, and each redraws
 * itself when its model changes. The events a dialog connects are the `on…` props, called after
 * the model has the new value, as wx sends them.
 */
import { type JSX, useLayoutEffect, useReducer } from 'react';
import type { wxCheckBox } from './checkbox.js';
import { CheckListBox, type wxCheckListBox } from './checklst.js';
import type { wxChoice, wxComboBox } from './choice.js';
import { TextCombo } from './combobox.js';
import { CheckBox, Choice, RadioButton, TextCtrl } from './controls.js';
import type { wxRadioButton } from './radiobut.js';
import type { wxTextCtrl } from './textctrl.js';

/** Redraw the calling component whenever \a aControl changes. */
export function useControl(aControl: {
  SetChangeListener(aListener: (() => void) | null): void;
}): void {
  const [, bump] = useReducer((n: number) => n + 1, 0);

  useLayoutEffect(() => {
    aControl.SetChangeListener(bump);
    bump();
    return () => aControl.SetChangeListener(null);
  }, [aControl]);
}

export function TextCtrlView({
  ctrl,
  disabled,
  onText,
  ...rest
}: {
  ctrl: wxTextCtrl;
  ariaLabel: string;
  /** What an EVT_UPDATE_UI handler answers with Enable( false ). */
  disabled?: boolean;
  multiLine?: boolean;
  className?: string;
  minWidthText?: string;
  /** `wxEVT_TEXT`, for what the user types. */
  onText?: () => void;
  onEnter?: () => void;
  onBlur?: () => void;
  autoFocus?: boolean;
}): JSX.Element {
  useControl(ctrl);
  return (
    <TextCtrl
      {...rest}
      value={ctrl.GetValue()}
      onChange={(text) => {
        ctrl.SetValue(text);
        onText?.();
      }}
      disabled={disabled || !ctrl.IsEnabled()}
    />
  );
}

export function ChoiceView({
  ctrl,
  ariaLabel,
  onSelect,
}: {
  ctrl: wxChoice;
  ariaLabel: string;
  /** `wxEVT_CHOICE`. */
  onSelect?: () => void;
}): JSX.Element {
  useControl(ctrl);
  return (
    <Choice
      choices={ctrl.GetStrings()}
      ariaLabel={ariaLabel}
      choice={{
        value: ctrl.GetSelection(),
        enabled: ctrl.IsEnabled(),
        onChange: (n) => {
          ctrl.SetSelection(n);
          onSelect?.();
        },
      }}
    />
  );
}

export function ComboBoxView({
  ctrl,
  ariaLabel,
  onSelect,
  onEnter,
}: {
  ctrl: wxComboBox;
  ariaLabel: string;
  /** `wxEVT_COMBOBOX`. */
  onSelect?: () => void;
  /** `wxEVT_TEXT_ENTER`. */
  onEnter?: () => void;
}): JSX.Element {
  useControl(ctrl);
  return (
    <TextCombo
      value={ctrl.GetValue()}
      options={ctrl.GetStrings()}
      ariaLabel={ariaLabel}
      disabled={!ctrl.IsEnabled()}
      onChange={(text) => ctrl.SetValue(text)}
      onSelect={() => onSelect?.()}
      onEnter={onEnter}
    />
  );
}

export function CheckBoxView({
  ctrl,
  onClick,
  font,
}: {
  ctrl: wxCheckBox;
  font?: 'info' | 'bold';
  /** `wxEVT_CHECKBOX`. */
  onClick?: () => void;
}): JSX.Element {
  useControl(ctrl);
  return (
    <CheckBox
      label={ctrl.GetLabel()}
      font={font}
      checked={ctrl.GetValue()}
      disabled={!ctrl.IsEnabled()}
      onChange={(on) => {
        ctrl.SetValue(on);
        onClick?.();
      }}
    />
  );
}

export function RadioButtonView({
  ctrl,
  name,
  onSelect,
}: {
  ctrl: wxRadioButton;
  /** The same for every button of the group. */
  name: string;
  /** `wxEVT_RADIOBUTTON`. */
  onSelect?: () => void;
}): JSX.Element {
  useControl(ctrl);
  return (
    <RadioButton
      name={name}
      label={ctrl.GetLabel()}
      checked={ctrl.GetValue()}
      disabled={!ctrl.IsEnabled()}
      onChange={() => {
        ctrl.SetValue(true);
        onSelect?.();
      }}
    />
  );
}

export function CheckListBoxView({
  ctrl,
  ariaLabel,
}: {
  ctrl: wxCheckListBox;
  ariaLabel: string;
}): JSX.Element {
  useControl(ctrl);
  return (
    <CheckListBox
      items={ctrl.GetStrings()}
      checked={ctrl.GetStrings().map((_item, n) => ctrl.IsChecked(n))}
      onCheck={(n, on) => ctrl.Check(n, on)}
      ariaLabel={ariaLabel}
    />
  );
}
