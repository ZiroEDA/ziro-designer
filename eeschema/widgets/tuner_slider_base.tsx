// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `TUNER_SLIDER_BASE` (eeschema/widgets/tuner_slider_base.cpp): the sizer tree, Add() for Add(),
 * over TUNER_SLIDER's members (tuner_slider.ts).
 */
import type { JSX } from 'react';
import { BitmapButton, BitmapButtonSeparator } from '@ziroeda/common/widgets/bitmap_button.js';
import { Slider } from '@ziroeda/common/widgets/slider.js';
import { StdBitmapButton } from '@ziroeda/common/widgets/std_bitmap_button.js';
import { Button, Choice, Panel, StaticLine, StaticText } from '@ziroeda/wx/controls.js';
import { TextCtrlView, useControl } from '@ziroeda/wx/controls_ui.js';
import {
  wxALIGN_BOTTOM,
  wxALIGN_CENTER_VERTICAL,
  wxALIGN_TOP,
  wxALL,
  wxBOTTOM,
  wxEXPAND,
  wxHORIZONTAL,
  wxLEFT,
  wxRIGHT,
  wxTOP,
  wxVERTICAL,
} from '@ziroeda/wx/defs.js';
import { BoxSizer, FlexGridSizer, SizerItem } from '@ziroeda/wx/sizer.js';
import { SpinCtrl } from '@ziroeda/wx/spin_ctrl.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import type { E_SERIES, TUNER_SLIDER } from './tuner_slider.js';

const CENTER = wxALIGN_CENTER_VERTICAL;
const SIDES = wxRIGHT | wxLEFT;

export function TunerSliderBase({ tuner }: { tuner: TUNER_SLIDER }): JSX.Element {
  useControl(tuner);

  const series = (aSeries: E_SERIES, aTooltip: string): JSX.Element => (
    <BitmapButton
      bitmap={`e_${aSeries}`}
      tooltip={aTooltip}
      checked={tuner.GetESeries() === aSeries}
      onClick={() => tuner.onESeries(aSeries)}
    />
  );

  return (
    <BoxSizer orient={wxVERTICAL}>
      <SizerItem proportion={1} flag={wxEXPAND | wxRIGHT} border={8}>
        <Panel border="simple">
          <BoxSizer orient={wxVERTICAL}>
            <SizerItem flag={wxEXPAND | SIDES} border={5}>
              <BoxSizer orient={wxVERTICAL}>
                <SizerItem flag={wxEXPAND | wxTOP | SIDES} border={5}>
                  <StaticText label={wxFormat(_('Tune %s'), tuner.GetSymbolRef())} font="bold" />
                </SizerItem>
              </BoxSizer>
            </SizerItem>
            <SizerItem flag={wxEXPAND | SIDES} border={5}>
              <BoxSizer orient={wxHORIZONTAL}>
                <SizerItem proportion={1} flag={wxEXPAND | wxRIGHT} border={5}>
                  <Choice
                    choices={[_('Single Run'), _('Multi Run')]}
                    ariaLabel={_('Single Run')}
                    choice={{
                      value: tuner.GetRunMode(),
                      enabled: true,
                      onChange: (n) => tuner.onRunModeChanged(n),
                    }}
                  />
                </SizerItem>
                <SizerItem flag={CENTER | wxRIGHT} border={5}>
                  <StaticText label={_('Steps')} disabled={tuner.IsDirect()} />
                </SizerItem>
                <SizerItem flag={CENTER} border={5}>
                  <SpinCtrl
                    value={tuner.GetStepCount()}
                    min={2}
                    max={100}
                    disabled={tuner.IsDirect()}
                    ariaLabel={_('Steps')}
                    onChange={(n) => tuner.onStepsChanged(n)}
                  />
                </SizerItem>
              </BoxSizer>
            </SizerItem>
            <SizerItem flag={wxEXPAND | wxTOP | wxBOTTOM} border={2}>
              <StaticLine />
            </SizerItem>
            <SizerItem flag={wxEXPAND | wxTOP | wxBOTTOM} border={2}>
              <BoxSizer orient={wxHORIZONTAL}>
                <SizerItem flag={wxLEFT | CENTER} border={5}>
                  {series(24, _('Limit to E24 series values.'))}
                </SizerItem>
                <SizerItem flag={CENTER | wxLEFT} border={5}>
                  <BitmapButtonSeparator />
                </SizerItem>
                <SizerItem flag={CENTER | SIDES} border={5}>
                  {series(48, _('Limit to E48 series values.'))}
                </SizerItem>
                <SizerItem flag={CENTER | SIDES} border={5}>
                  {series(96, _('Limit to E96 series values'))}
                </SizerItem>
                <SizerItem flag={CENTER | SIDES} border={5}>
                  {series(192, _('Limit to E192 series values'))}
                </SizerItem>
              </BoxSizer>
            </SizerItem>
            <SizerItem proportion={1} flag={wxEXPAND | wxTOP | wxBOTTOM} border={5}>
              <BoxSizer orient={wxHORIZONTAL}>
                <SizerItem flag={wxEXPAND} border={5}>
                  <BoxSizer orient={wxVERTICAL}>
                    <SizerItem proportion={1} flag={wxTOP | SIDES} border={5} minSize={[-1, 200]}>
                      <Slider
                        vertical
                        value={tuner.GetSliderValue()}
                        min={0}
                        max={100}
                        ariaLabel={wxFormat(_('Tune %s'), tuner.GetSymbolRef())}
                        disabled={!tuner.IsDirect()}
                        onChange={(n) => tuner.onSliderScroll(n)}
                        onRelease={(n) => tuner.onSliderChanged(n)}
                      />
                    </SizerItem>
                  </BoxSizer>
                </SizerItem>
                <SizerItem proportion={1} flag={wxEXPAND | wxBOTTOM} border={5}>
                  {/* wxGridSizer( 0, 1, 0, 0 ): three rows of one height. */}
                  <FlexGridSizer cols={1} flexibleDirection={0} growableRows={[0, 1, 2]}>
                    <SizerItem flag={wxALIGN_TOP | wxALL} border={5} minSize={[70, -1]}>
                      <TextCtrlView
                        ctrl={tuner.m_maxText}
                        ariaLabel={_('Maximum')}
                        onEnter={() => tuner.updateMax()}
                        onBlur={() => tuner.updateMax()}
                      />
                    </SizerItem>
                    <SizerItem flag={CENTER | wxALL} border={5} minSize={[70, -1]}>
                      <TextCtrlView
                        ctrl={tuner.m_valueText}
                        ariaLabel={_('Value')}
                        onEnter={() => tuner.updateValue()}
                        onBlur={() => tuner.updateValue()}
                      />
                    </SizerItem>
                    <SizerItem flag={wxALIGN_BOTTOM | wxALL} border={5} minSize={[70, -1]}>
                      <TextCtrlView
                        ctrl={tuner.m_minText}
                        ariaLabel={_('Minimum')}
                        onEnter={() => tuner.updateMin()}
                        onBlur={() => tuner.updateMin()}
                      />
                    </SizerItem>
                  </FlexGridSizer>
                </SizerItem>
              </BoxSizer>
            </SizerItem>
            <SizerItem flag={wxEXPAND | wxALL} border={3}>
              <BoxSizer orient={wxHORIZONTAL}>
                <SizerItem proportion={1} flag={wxEXPAND | SIDES} border={3}>
                  <Button
                    label={_('Save')}
                    disabled={!tuner.IsDirect()}
                    onClick={() => tuner.onSave()}
                  />
                </SizerItem>
                <SizerItem flag={CENTER | wxLEFT} border={8}>
                  <StdBitmapButton
                    bitmap="small_trash"
                    title={_('Close')}
                    tooltip={null}
                    onClick={() => tuner.onClose()}
                  />
                </SizerItem>
              </BoxSizer>
            </SizerItem>
          </BoxSizer>
        </Panel>
      </SizerItem>
    </BoxSizer>
  );
}
