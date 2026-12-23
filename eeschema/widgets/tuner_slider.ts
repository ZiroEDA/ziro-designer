// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/widgets/tuner_slider.{h,cpp}`: `TUNER_SLIDER`, the simulator's control for one tuned
 * value: its range, its value held to an E series if asked, and how many runs to sweep it in.
 * The controls are `tuner_slider_base.tsx`.
 */
import { KI_PARAM_ERROR } from '@ziroeda/common/exceptions.js';
import type { KIID } from '@ziroeda/common/kiid.js';
import { wxTextCtrl } from '@ziroeda/wx/textctrl.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxQueueEvent } from '@ziroeda/wx/wx_event.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import type { SCH_SHEET_PATH } from '../sch_sheet_path.js';
import type { SCH_SYMBOL } from '../sch_symbol.js';
import { TYPE } from '../sim/sim_model_types.js';
import { simUpdateEvent } from '../sim/sim_types.js';
import type { SIMULATOR_FRAME_UI } from '../sim/simulator_frame_ui.js';
import { SPICE_VALUE } from '../sim/spice_value.js';

export enum RUN_MODE {
  SINGLE,
  MULTI,
}

export type E_SERIES = 24 | 48 | 96 | 192;

const E24 = [
  1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6,
  6.2, 6.8, 7.5, 8.2, 9.1,
];

const E192 = [
  1.0, 1.01, 1.02, 1.04, 1.05, 1.06, 1.07, 1.09, 1.1, 1.11, 1.13, 1.14, 1.15, 1.17, 1.18, 1.2, 1.21,
  1.23, 1.24, 1.26, 1.27, 1.29, 1.3, 1.32, 1.33, 1.35, 1.37, 1.38, 1.4, 1.42, 1.43, 1.45, 1.47,
  1.49, 1.5, 1.52, 1.54, 1.56, 1.58, 1.6, 1.62, 1.64, 1.65, 1.67, 1.69, 1.72, 1.74, 1.76, 1.78, 1.8,
  1.82, 1.84, 1.87, 1.89, 1.91, 1.93, 1.96, 1.98, 2.0, 2.03, 2.05, 2.08, 2.1, 2.13, 2.15, 2.18,
  2.21, 2.23, 2.26, 2.29, 2.32, 2.34, 2.37, 2.4, 2.43, 2.46, 2.49, 2.52, 2.55, 2.58, 2.61, 2.64,
  2.67, 2.71, 2.74, 2.77, 2.8, 2.84, 2.87, 2.91, 2.94, 2.98, 3.01, 3.05, 3.09, 3.12, 3.16, 3.2,
  3.24, 3.28, 3.32, 3.36, 3.4, 3.44, 3.48, 3.52, 3.57, 3.61, 3.65, 3.7, 3.74, 3.79, 3.83, 3.88,
  3.92, 3.97, 4.02, 4.07, 4.12, 4.17, 4.22, 4.27, 4.32, 4.37, 4.42, 4.48, 4.53, 4.59, 4.64, 4.7,
  4.75, 4.81, 4.87, 4.93, 4.99, 5.05, 5.11, 5.17, 5.23, 5.3, 5.36, 5.42, 5.49, 5.56, 5.62, 5.69,
  5.76, 5.83, 5.9, 5.97, 6.04, 6.12, 6.19, 6.26, 6.34, 6.42, 6.49, 6.57, 6.65, 6.73, 6.81, 6.9,
  6.98, 7.06, 7.15, 7.23, 7.32, 7.41, 7.5, 7.59, 7.68, 7.77, 7.87, 7.96, 8.06, 8.16, 8.25, 8.35,
  8.45, 8.56, 8.66, 8.76, 8.87, 8.98, 9.09, 9.2, 9.31, 9.42, 9.53, 9.65, 9.76, 9.88,
];

export class TUNER_SLIDER {
  readonly m_minText = new wxTextCtrl();
  readonly m_maxText = new wxTextCtrl();
  readonly m_valueText = new wxTextCtrl();
  private readonly m_symbol: KIID;
  private readonly m_ref: string;
  private m_min: SPICE_VALUE;
  private m_max: SPICE_VALUE;
  private m_value: SPICE_VALUE;
  private m_runMode = RUN_MODE.SINGLE;
  /** `m_e24` … `m_e192`: the checked series; the extended ones exclude each other, and E24. */
  private m_eSeries: E_SERIES | null = null;
  /** `m_slider`, 0 to 100 */
  private m_slider = 50;
  private m_stepCount = 5;
  private m_onChange: (() => void) | null = null;

  constructor(
    private readonly m_frame: SIMULATOR_FRAME_UI,
    private readonly m_sheetPath: SCH_SHEET_PATH,
    aSymbol: SCH_SYMBOL,
  ) {
    this.m_symbol = aSymbol.m_Uuid;
    this.m_ref = aSymbol.GetRef(m_sheetPath);

    const model = m_frame.GetExporter().FindItem(this.m_ref)?.model;

    if (!model) throw new KI_PARAM_ERROR(wxFormat(_('%s not found'), this.m_ref));

    const tunerParam = model.GetTunerParam();

    if (!tunerParam) {
      throw new KI_PARAM_ERROR(
        wxFormat(
          _(
            "%s has simulation model of type '%s %s'.\n\nOnly passive R, L, C models and voltage and current sources may be tuned.",
          ),
          this.m_ref,
          model.GetDeviceInfo().fieldValue,
          model.GetTypeInfo().fieldValue,
        ),
      );
    }

    // Special case for potentiometers because we don't have value ranges implemented yet.
    if (model.GetType() === TYPE.R_POT) {
      this.m_value = new SPICE_VALUE(tunerParam.value !== '' ? tunerParam.value : '0.5');
      this.m_min = new SPICE_VALUE(0);
      this.m_max = new SPICE_VALUE(1);
    } else {
      this.m_value = new SPICE_VALUE(tunerParam.value);
      this.m_min = new SPICE_VALUE(0.5).times(this.m_value);
      this.m_max = new SPICE_VALUE(2.0).times(this.m_value);
    }

    this.m_minText.SetValue(this.m_min.ToOrigString());
    this.m_maxText.SetValue(this.m_max.ToOrigString());

    this.updateValueText();
    this.updateSlider();
  }

  SetChangeListener(aListener: (() => void) | null): void {
    this.m_onChange = aListener;

    for (const text of [this.m_minText, this.m_maxText, this.m_valueText])
      text.SetChangeListener(aListener);
  }

  GetSymbolRef(): string {
    return this.m_ref;
  }

  GetSymbol(): { symbol: KIID; sheetPath: SCH_SHEET_PATH } {
    return { symbol: this.m_symbol, sheetPath: this.m_sheetPath };
  }

  GetValue(): SPICE_VALUE {
    return this.m_value;
  }
  GetMin(): SPICE_VALUE {
    return this.m_min;
  }
  GetMax(): SPICE_VALUE {
    return this.m_max;
  }
  GetRunMode(): RUN_MODE {
    return this.m_runMode;
  }
  GetStepCount(): number {
    return Math.max(2, this.m_stepCount);
  }
  GetSliderValue(): number {
    return this.m_slider;
  }
  GetESeries(): E_SERIES | null {
    return this.m_eSeries;
  }

  SetValue(aVal: SPICE_VALUE): boolean {
    // Get the value into the current range boundaries
    if (aVal.ToDouble() > this.m_max.ToDouble()) this.m_value = this.m_max;
    else if (aVal.ToDouble() < this.m_min.ToDouble()) this.m_value = this.m_min;
    else this.m_value = aVal;

    this.updateValueText();
    this.updateSlider();
    this.updateComponentValue();

    return true;
  }

  SetMin(aVal: SPICE_VALUE): boolean {
    if (aVal.ToDouble() >= this.m_max.ToDouble()) return false;

    this.m_min = aVal;

    // Limit the current value
    if (this.m_value.ToDouble() < aVal.ToDouble()) this.SetValue(aVal);

    this.m_minText.SetValue(aVal.ToOrigString());
    this.updateSlider();

    return true;
  }

  SetMax(aVal: SPICE_VALUE): boolean {
    if (aVal.ToDouble() <= this.m_min.ToDouble()) return false;

    this.m_max = aVal;

    // Limit the current value
    if (this.m_value.ToDouble() > aVal.ToDouble()) this.SetValue(aVal);

    this.m_maxText.SetValue(aVal.ToOrigString());
    this.updateSlider();

    return true;
  }

  onESeries(aSeries: E_SERIES): void {
    this.m_eSeries = this.m_eSeries === aSeries ? null : aSeries;

    const oldValue = this.m_valueText.GetValue();

    this.updateValueText();

    if (this.m_valueText.GetValue() !== oldValue) this.updateComponentValue();

    this.m_onChange?.();
  }

  onRunModeChanged(aMode: RUN_MODE): void {
    this.m_runMode = aMode;
    this.updateModeControls();
    this.updateComponentValue();
  }

  /** `onStepsChanged`, `onStepsTextEnter` */
  onStepsChanged(aSteps: number): void {
    this.m_stepCount = Math.min(Math.max(aSteps, 2), 100);
    this.m_onChange?.();

    if (this.m_runMode === RUN_MODE.MULTI) this.updateComponentValue();
  }

  private updateComponentValue(): void {
    wxQueueEvent(this.m_frame, simUpdateEvent());
  }

  /**
   * In Multi Run mode, the middle value text and slider are not directly editable, and save
   * actions are disabled (`IsDirect` is what the view asks for those two).
   */
  private updateModeControls(): void {
    this.m_valueText.Enable(this.IsDirect());
    this.m_onChange?.();
  }

  IsDirect(): boolean {
    return this.m_runMode === RUN_MODE.SINGLE;
  }

  private updateSlider(): void {
    const min = this.m_min.ToDouble();
    const value = (this.m_value.ToDouble() - min) / (this.m_max.ToDouble() - min);

    this.m_slider = Math.round(value * 100.0);
    this.m_onChange?.();
  }

  private updateValueText(): void {
    const { value, prefix } = this.m_value.ToNormalizedDouble();
    const extended = this.m_eSeries !== null && this.m_eSeries !== 24;

    if (this.m_eSeries !== null) {
      const step = this.m_eSeries === 48 ? 4 : this.m_eSeries === 96 ? 2 : 1;
      const table = extended ? E192.filter((_v, ii) => ii % step === 0) : [...E24];

      table.push(10.0);

      for (const decade of [1.0, 10.0, 100.0]) {
        for (let ii = 0; ii < table.length - 1; ++ii) {
          if (value < ((table[ii]! + table[ii + 1]!) * decade) / 2) {
            let precision = 0;

            if (decade === 1.0) precision++;
            if (extended && decade !== 100.0) precision++;

            this.m_valueText.SetValue(wxFormat('%.*f%s', precision, table[ii]! * decade, prefix));
            return;
          }
        }
      }
    }

    this.m_valueText.SetValue(SPICE_VALUE.StripZeros(wxFormat('%.3f', value)) + prefix);
  }

  /** The value a text control holds, or null for one that cannot be read. */
  private static read(aText: wxTextCtrl): SPICE_VALUE | null {
    try {
      return new SPICE_VALUE(aText.GetValue());
    } catch (e) {
      if (e instanceof KI_PARAM_ERROR) return null;
      throw e;
    }
  }

  /** `onMaxKillFocus`, `onMaxTextEnter` */
  updateMax(): void {
    const newMax = TUNER_SLIDER.read(this.m_maxText);

    if (newMax) {
      this.SetMax(newMax);

      // If in Multi Run mode, changing the range should trigger a re-run
      if (this.m_runMode === RUN_MODE.MULTI) this.updateComponentValue();
    } else {
      // Restore the previous value
      this.m_maxText.SetValue(this.m_max.ToOrigString());
    }
  }

  /** `onValueKillFocus`, `onValueTextEnter` */
  updateValue(): void {
    const newCur = TUNER_SLIDER.read(this.m_valueText);

    if (newCur) this.SetValue(newCur);
    else this.m_valueText.SetValue(this.m_value.ToOrigString());
  }

  /** `onMinKillFocus`, `onMinTextEnter` */
  updateMin(): void {
    const newMin = TUNER_SLIDER.read(this.m_minText);

    if (newMin) {
      this.SetMin(newMin);

      // If in Multi Run mode, changing the range should trigger a re-run
      if (this.m_runMode === RUN_MODE.MULTI) this.updateComponentValue();
    } else {
      // Restore the previous value
      this.m_minText.SetValue(this.m_min.ToOrigString());
    }
  }

  onClose(): void {
    this.m_frame.RemoveTuner(this);
  }

  onSave(): void {
    this.m_frame.UpdateTunerValue(
      this.m_sheetPath,
      this.m_symbol,
      this.GetSymbolRef(),
      this.m_valueText.GetValue(),
    );
  }

  /** The slider while it is dragged. */
  onSliderScroll(aPosition: number): void {
    this.m_slider = aPosition;
    this.m_value = this.m_min.plus(
      this.m_max.minus(this.m_min).times(new SPICE_VALUE(aPosition / 100.0)),
    );
    this.updateValueText();
  }

  /** The slider where it is let go. */
  onSliderChanged(aPosition: number): void {
    this.onSliderScroll(aPosition);
    this.updateComponentValue();
  }
}
