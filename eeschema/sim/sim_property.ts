// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/sim_property.{h,cpp}`: the wxPropertyGrid properties of a simulation model. Each
 * holds one parameter of the model, and writes it there as it is edited.
 */
import { NUMERIC_EVALUATOR_COMPAT } from '@ziroeda/common/text_eval/text_eval_wrapper.js';
import { wxBoolProperty, wxEnumProperty, wxStringProperty } from '@ziroeda/wx/propgrid.js';
import type { PARAM, SIM_MODEL } from './sim_model.js';
import { SIM_VALUE, SIM_VALUE_TYPE } from './sim_value.js';

/** `SIM_PROPERTY`: the parameter a property stands for. */
export interface SIM_PROPERTY {
  GetParam(): PARAM;
}

export class SIM_BOOL_PROPERTY extends wxBoolProperty implements SIM_PROPERTY {
  constructor(
    aLabel: string,
    aName: string,
    private readonly m_model: SIM_MODEL,
    private readonly m_paramIndex: number,
  ) {
    super(aLabel, aName);
    this.SetValue(this.GetParam().value === '1');
  }

  GetParam(): PARAM {
    return this.m_model.GetParam(this.m_paramIndex);
  }

  protected override OnSetValue(): void {
    this.m_model.SetParamValue(this.m_paramIndex, this.GetBool() ? '1' : '0');
  }
}

export class SIM_STRING_PROPERTY extends wxStringProperty implements SIM_PROPERTY {
  private m_needsEval = false;
  private readonly m_eval = new NUMERIC_EVALUATOR_COMPAT('unscaled');

  constructor(
    aLabel: string,
    aName: string,
    private readonly m_model: SIM_MODEL,
    private readonly m_paramIndex: number,
    private readonly m_valueType: SIM_VALUE_TYPE = SIM_VALUE_TYPE.TYPE_FLOAT,
  ) {
    super(aLabel, aName);
    this.SetValueFromString(this.GetParam().value);
  }

  GetParam(): PARAM {
    return this.m_model.GetParam(this.m_paramIndex);
  }

  /** The expression the value came from is there to edit again. */
  override OnEditorFocus(): string {
    if (!this.allowEval()) return this.m_value;

    this.m_needsEval = true;
    return this.m_eval.OriginalText() || this.m_value;
  }

  override OnEditorKillFocus(): void {
    this.m_needsEval = false;
  }

  /** `StringToValue( … )`: an expression becomes what it comes to. */
  override SetValueFromString(aText: string): void {
    let text = aText;

    if (this.allowEval() && this.m_needsEval && this.m_eval.Process(aText) && aText !== '') {
      const value = SIM_VALUE.ToDouble(this.m_eval.Result());

      // Don't mess up user formatting if eval'ing didn't actually change the value.
      if (!Number.isNaN(value) && !SIM_VALUE.Equal(value, aText)) text = SIM_VALUE.Normalize(value);
    }

    this.m_model.SetParamValue(this.m_paramIndex, text);
    this.m_value = text;
  }

  private allowEval(): boolean {
    return (
      this.m_valueType === SIM_VALUE_TYPE.TYPE_INT || this.m_valueType === SIM_VALUE_TYPE.TYPE_FLOAT
    );
  }
}

/**
 * The choice shown at first is found among the parameter's own values: one that has none, as a
 * mutual inductance's l1 and l2, shows nothing until it is picked.
 */
export class SIM_ENUM_PROPERTY extends wxEnumProperty implements SIM_PROPERTY {
  constructor(
    aLabel: string,
    aName: string,
    private readonly m_model: SIM_MODEL,
    private readonly m_paramIndex: number,
    aValues: readonly string[],
  ) {
    super(aLabel, aName, aValues);

    const param = this.GetParam();

    this.m_selection = param.info.enumValues.indexOf(param.value);
  }

  GetParam(): PARAM {
    return this.m_model.GetParam(this.m_paramIndex);
  }

  override IntToValue(aNumber: number): void {
    this.m_model.SetParamValue(this.m_paramIndex, this.m_choices[aNumber] ?? '');
    super.IntToValue(aNumber);
  }
}
