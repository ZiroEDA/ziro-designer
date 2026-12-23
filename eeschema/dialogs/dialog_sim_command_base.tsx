// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `DIALOG_SIM_COMMAND_BASE` (eeschema/dialogs/dialog_sim_command_base.cpp): the sizer tree, Add()
 * for Add(). The members and their behaviour are DIALOG_SIM_COMMAND's (dialog_sim_command.tsx).
 */
import { type JSX, useState } from 'react';
import { DialogShim } from '@ziroeda/common/dialog_shim.js';
import { Button, CheckBox, StaticText } from '@ziroeda/wx/controls.js';
import {
  CheckBoxView,
  CheckListBoxView,
  ChoiceView,
  TextCtrlView,
  useControl,
} from '@ziroeda/wx/controls_ui.js';
import {
  wxALIGN_BOTTOM,
  wxALIGN_CENTER_VERTICAL,
  wxALIGN_RIGHT,
  wxALL,
  wxBOTTOM,
  wxEXPAND,
  wxHORIZONTAL,
  wxLEFT,
  wxRIGHT,
  wxTOP,
  wxVERTICAL,
} from '@ziroeda/wx/defs.js';
import { Notebook } from '@ziroeda/wx/notebook_ui.js';
import { Simplebook } from '@ziroeda/wx/simplebook.js';
import {
  BoxSizer,
  FlexGridSizer,
  GridBagSizer,
  SizerItem,
  Spacer,
  StdDialogButtonSizer,
  StretchSpacer,
} from '@ziroeda/wx/sizer.js';
import type { wxTextCtrl } from '@ziroeda/wx/textctrl.js';
import { _ } from '@ziroeda/wx/translation.js';
import { WxSearchCtrl } from '@ziroeda/wx/wx_search_ctrl.js';
import type { DIALOG_SIM_COMMAND, Y_SCALE_CTRLS } from './dialog_sim_command.js';

const CENTER = wxALIGN_CENTER_VERTICAL;
const SIDES = wxRIGHT | wxLEFT;

/** The points per decade and frequency range of the AC and SP pages. */
function FrequencyRange({
  points,
  start,
  stop,
  textFlag,
  hgap,
  vgap,
}: {
  points: wxTextCtrl;
  start: wxTextCtrl;
  stop: wxTextCtrl;
  textFlag: number;
  hgap: number;
  vgap: number;
}): JSX.Element {
  return (
    <FlexGridSizer cols={3} vgap={vgap} hgap={hgap}>
      <SizerItem flag={CENTER | wxLEFT} border={5}>
        <StaticText label={_('Number of points per decade:')} />
      </SizerItem>
      <SizerItem flag={textFlag} border={5} minSize={[100, -1]}>
        <TextCtrlView ctrl={points} ariaLabel={_('Number of points per decade:')} />
      </SizerItem>
      <StretchSpacer />
      <SizerItem flag={CENTER | wxLEFT} border={5}>
        <StaticText label={_('Start frequency:')} />
      </SizerItem>
      <SizerItem flag={textFlag} border={5} minSize={[100, -1]}>
        <TextCtrlView ctrl={start} ariaLabel={_('Start frequency:')} />
      </SizerItem>
      <SizerItem flag={CENTER}>
        <StaticText label={_('Hz')} />
      </SizerItem>
      <SizerItem flag={CENTER | wxLEFT} border={5}>
        <StaticText label={_('Stop frequency:')} />
      </SizerItem>
      <SizerItem flag={textFlag} border={5} minSize={[100, -1]}>
        <TextCtrlView ctrl={stop} ariaLabel={_('Stop frequency:')} />
      </SizerItem>
      <SizerItem flag={CENTER}>
        <StaticText label={_('Hz')} />
      </SizerItem>
    </FlexGridSizer>
  );
}

function PageAC({ dlg }: { dlg: DIALOG_SIM_COMMAND }): JSX.Element {
  return (
    <BoxSizer orient={wxVERTICAL}>
      <SizerItem flag={wxEXPAND | wxALL} border={5}>
        <FrequencyRange
          points={dlg.m_acPointsNumber}
          start={dlg.m_acFreqStart}
          stop={dlg.m_acFreqStop}
          textFlag={wxEXPAND | SIDES}
          vgap={5}
          hgap={0}
        />
      </SizerItem>
    </BoxSizer>
  );
}

function PageSP({ dlg }: { dlg: DIALOG_SIM_COMMAND }): JSX.Element {
  return (
    <BoxSizer orient={wxVERTICAL}>
      <SizerItem flag={wxEXPAND | wxALL} border={5}>
        <FrequencyRange
          points={dlg.m_spPointsNumber}
          start={dlg.m_spFreqStart}
          stop={dlg.m_spFreqStop}
          textFlag={CENTER}
          vgap={4}
          hgap={5}
        />
      </SizerItem>
      <SizerItem flag={SIDES | wxTOP} border={5}>
        <CheckBoxView ctrl={dlg.m_spDoNoise} />
      </SizerItem>
    </BoxSizer>
  );
}

function PageDC({ dlg, onChange }: { dlg: DIALOG_SIM_COMMAND; onChange: () => void }): JSX.Element {
  const source = (index: 0 | 1): JSX.Element[] => {
    const ctrls = dlg.m_dc[index];
    const col = index === 0 ? 1 : 3;
    const values = [
      [ctrls.start, _('Starting value:')],
      [ctrls.stop, _('Final value:')],
      [ctrls.incr, _('Increment step:')],
    ] as const;

    return [
      <SizerItem key={`type${index}`} pos={[1, col]} flag={CENTER | wxEXPAND | SIDES} border={5}>
        <ChoiceView
          ctrl={ctrls.type}
          ariaLabel={_('Sweep type:')}
          onSelect={() => {
            dlg.OnDCSourceSelected(index);
            onChange();
          }}
        />
      </SizerItem>,
      <SizerItem key={`source${index}`} pos={[2, col]} flag={CENTER | wxEXPAND | SIDES} border={5}>
        <ChoiceView ctrl={ctrls.source} ariaLabel={_('Source:')} />
      </SizerItem>,
      ...values.flatMap(([ctrl, label], i) => [
        <SizerItem
          key={`value${index}${label}`}
          pos={[3 + i, col]}
          flag={CENTER | wxEXPAND | SIDES}
          border={5}
          minSize={[100, -1]}
        >
          <TextCtrlView ctrl={ctrl} ariaLabel={label} />
        </SizerItem>,
        <SizerItem
          key={`unit${index}${label}`}
          pos={[3 + i, col + 1]}
          flag={CENTER | wxRIGHT}
          border={5}
          minSize={index === 0 ? [80, -1] : undefined}
        >
          <StaticText label={ctrls.unit} />
        </SizerItem>,
      ]),
    ];
  };

  return (
    <BoxSizer orient={wxVERTICAL}>
      <SizerItem flag={wxBOTTOM | SIDES} border={5}>
        <GridBagSizer vgap={4} hgap={0}>
          <SizerItem pos={[0, 1]} flag={wxBOTTOM | SIDES} border={5}>
            <StaticText label={_('Source 1')} font="bold" />
          </SizerItem>
          <SizerItem
            pos={[0, 3]}
            span={[1, 2]}
            flag={CENTER | wxEXPAND | wxBOTTOM | SIDES}
            border={5}
          >
            <CheckBoxView
              ctrl={dlg.m_dcEnable2}
              font="bold"
              onClick={() => dlg.OnDCEnableSecondSource()}
            />
          </SizerItem>
          <SizerItem pos={[1, 0]} flag={SIDES} border={5}>
            <StaticText label={_('Sweep type:')} />
          </SizerItem>
          <SizerItem pos={[2, 0]} flag={CENTER | SIDES} border={5}>
            <StaticText label={_('Source:')} />
          </SizerItem>
          <SizerItem pos={[3, 0]} flag={CENTER | SIDES} border={5}>
            <StaticText label={_('Starting value:')} />
          </SizerItem>
          <SizerItem pos={[4, 0]} flag={CENTER | SIDES} border={5}>
            <StaticText label={_('Final value:')} />
          </SizerItem>
          <SizerItem pos={[5, 0]} flag={CENTER | SIDES} border={5}>
            <StaticText label={_('Increment step:')} />
          </SizerItem>
          {source(0)}
          {source(1)}
        </GridBagSizer>
      </SizerItem>
      <Spacer height={10} />
      <SizerItem flag={wxALL} border={10} minSize={[132, -1]}>
        <Button
          label={_('Swap sources')}
          onClick={() => {
            dlg.OnSwapDCSources();
            onChange();
          }}
        />
      </SizerItem>
    </BoxSizer>
  );
}

function PageTRAN({ dlg }: { dlg: DIALOG_SIM_COMMAND }): JSX.Element {
  const rows = [
    [_('Time step:'), dlg.m_transStep, ''],
    [_('Final time:'), dlg.m_transFinal, ''],
    [_('Initial time:'), dlg.m_transInitial, _('(optional; default 0)')],
    [
      _('Max time step:'),
      dlg.m_transMaxStep,
      _('(optional; default min{tstep, (tstop-tstart)/50})'),
    ],
  ] as const;

  return (
    <BoxSizer orient={wxVERTICAL}>
      <SizerItem proportion={1} flag={wxEXPAND | wxTOP | SIDES} border={5}>
        <GridBagSizer vgap={4} hgap={0} emptyCellSize={[10, 8]}>
          {rows.flatMap(([label, ctrl, help], row) => [
            <SizerItem key={`l${label}`} pos={[row, 0]} flag={CENTER | SIDES} border={5}>
              <StaticText label={label} />
            </SizerItem>,
            <SizerItem
              key={`t${label}`}
              pos={[row, 1]}
              flag={CENTER | wxEXPAND}
              minSize={[100, -1]}
            >
              <TextCtrlView ctrl={ctrl} ariaLabel={label} />
            </SizerItem>,
            <SizerItem key={`u${label}`} pos={[row, 2]} flag={CENTER | SIDES} border={5}>
              <StaticText label={_('seconds')} />
            </SizerItem>,
            <SizerItem
              key={`h${label}`}
              pos={[row, 3]}
              flag={CENTER | SIDES}
              border={5}
              shown={help !== ''}
            >
              <StaticText label={help} />
            </SizerItem>,
          ])}
          <SizerItem pos={[5, 0]} span={[1, 3]} flag={CENTER | SIDES} border={5}>
            <CheckBoxView ctrl={dlg.m_useInitialConditions} />
          </SizerItem>
        </GridBagSizer>
      </SizerItem>
    </BoxSizer>
  );
}

function PageFFT({ dlg }: { dlg: DIALOG_SIM_COMMAND }): JSX.Element {
  const filter = dlg.m_inputSignalsFilter;

  useControl(filter);

  const setFilter = (aText: string): void => {
    filter.ChangeValue(aText);
    dlg.OnFilterText();
  };

  return (
    <BoxSizer orient={wxVERTICAL}>
      <SizerItem proportion={1} flag={SIDES | wxEXPAND} border={5}>
        <BoxSizer orient={wxVERTICAL}>
          <SizerItem flag={wxBOTTOM | wxLEFT} border={5}>
            <StaticText label={_('Input signals:')} />
          </SizerItem>
          <SizerItem flag={wxEXPAND | SIDES} border={5}>
            <WxSearchCtrl
              value={filter.GetValue()}
              onChange={setFilter}
              onCancel={() => setFilter('')}
              descriptiveText={filter.GetDescriptiveText()}
            />
          </SizerItem>
          <SizerItem proportion={1} flag={wxEXPAND | wxBOTTOM | SIDES} border={5}>
            <CheckListBoxView ctrl={dlg.m_inputSignalsList} ariaLabel={_('Input signals:')} />
          </SizerItem>
          <SizerItem flag={wxALL} border={5}>
            <CheckBoxView ctrl={dlg.m_linearize} />
          </SizerItem>
        </BoxSizer>
      </SizerItem>
    </BoxSizer>
  );
}

function PageNOISE({ dlg }: { dlg: DIALOG_SIM_COMMAND }): JSX.Element {
  return (
    <BoxSizer orient={wxVERTICAL}>
      <SizerItem flag={wxBOTTOM | SIDES} border={5}>
        <FlexGridSizer cols={3} vgap={5} hgap={0}>
          <SizerItem flag={CENTER | SIDES} border={5}>
            <StaticText label={_('Measured node:')} />
          </SizerItem>
          <SizerItem flag={CENTER | SIDES | wxEXPAND} border={5}>
            <ChoiceView ctrl={dlg.m_noiseMeas} ariaLabel={_('Measured node:')} />
          </SizerItem>
          <StretchSpacer />
          <SizerItem flag={CENTER | SIDES} border={5}>
            <StaticText label={_('Reference node:')} />
          </SizerItem>
          <SizerItem flag={CENTER | SIDES | wxEXPAND} border={5}>
            <ChoiceView ctrl={dlg.m_noiseRef} ariaLabel={_('Reference node:')} />
          </SizerItem>
          <SizerItem flag={CENTER | SIDES} border={5}>
            <StaticText label={_('(optional; default GND)')} />
          </SizerItem>
          <SizerItem flag={CENTER | SIDES} border={5}>
            <StaticText label={_('Noise source:')} />
          </SizerItem>
          <SizerItem flag={CENTER | SIDES | wxEXPAND} border={5}>
            <ChoiceView ctrl={dlg.m_noiseSrc} ariaLabel={_('Noise source:')} />
          </SizerItem>
          <StretchSpacer />
        </FlexGridSizer>
      </SizerItem>
      <SizerItem flag={wxEXPAND | wxTOP} border={5}>
        <BoxSizer orient={wxHORIZONTAL}>
          <SizerItem flag={wxALIGN_BOTTOM | wxTOP | wxLEFT} border={5}>
            <FlexGridSizer cols={3} vgap={3} hgap={0}>
              <SizerItem flag={CENTER | wxTOP | SIDES} border={5}>
                <StaticText label={_('Number of points per decade:')} />
              </SizerItem>
              <SizerItem flag={CENTER | wxTOP} border={5} minSize={[80, -1]}>
                <TextCtrlView
                  ctrl={dlg.m_noisePointsNumber}
                  ariaLabel={_('Number of points per decade:')}
                />
              </SizerItem>
              <StretchSpacer />
              <SizerItem flag={CENTER | SIDES} border={5}>
                <StaticText label={_('Start frequency:')} />
              </SizerItem>
              <SizerItem flag={CENTER} minSize={[80, -1]}>
                <TextCtrlView ctrl={dlg.m_noiseFreqStart} ariaLabel={_('Start frequency:')} />
              </SizerItem>
              <SizerItem flag={CENTER | SIDES} border={5}>
                <StaticText label={_('Hz')} />
              </SizerItem>
              <SizerItem flag={CENTER | wxBOTTOM | SIDES} border={5}>
                <StaticText label={_('Stop frequency:')} />
              </SizerItem>
              <SizerItem flag={CENTER | wxBOTTOM} border={5} minSize={[80, -1]}>
                <TextCtrlView ctrl={dlg.m_noiseFreqStop} ariaLabel={_('Stop frequency:')} />
              </SizerItem>
              <SizerItem flag={CENTER | wxBOTTOM | SIDES} border={5}>
                <StaticText label={_('Hz')} />
              </SizerItem>
            </FlexGridSizer>
          </SizerItem>
        </BoxSizer>
      </SizerItem>
      <SizerItem flag={wxALL} border={10}>
        <CheckBoxView ctrl={dlg.m_saveAllNoise} />
      </SizerItem>
    </BoxSizer>
  );
}

function PageCustom({ dlg }: { dlg: DIALOG_SIM_COMMAND }): JSX.Element {
  return (
    <BoxSizer orient={wxVERTICAL}>
      <SizerItem flag={SIDES} border={5}>
        <StaticText label={_('SPICE directives:')} />
      </SizerItem>
      <SizerItem proportion={1} flag={wxALL | wxEXPAND} border={5}>
        {/* wxFONTFAMILY_TELETYPE */}
        <TextCtrlView
          ctrl={dlg.m_customTxt}
          multiLine
          className="ze-mono"
          ariaLabel={_('SPICE directives:')}
        />
      </SizerItem>
      <SizerItem flag={wxALL | wxEXPAND} border={5}>
        <Button label={_('Load Directives from Schematic')} onClick={() => dlg.LoadDirectives()} />
      </SizerItem>
    </BoxSizer>
  );
}

function PagePZ({ dlg }: { dlg: DIALOG_SIM_COMMAND }): JSX.Element {
  const nodes = [
    [_('Input:'), dlg.m_pzInput, dlg.m_pzInputRef],
    [_('Output:'), dlg.m_pzOutput, dlg.m_pzOutputRef],
  ] as const;

  return (
    <BoxSizer orient={wxVERTICAL}>
      <Spacer height={5} />
      <SizerItem flag={wxBOTTOM | SIDES} border={10}>
        <GridBagSizer vgap={6} hgap={0}>
          <SizerItem pos={[0, 0]} flag={CENTER | wxRIGHT} border={5}>
            <StaticText label={_('Transfer function:')} />
          </SizerItem>
          <SizerItem pos={[0, 1]} span={[1, 3]} flag={CENTER | wxEXPAND | wxRIGHT} border={10}>
            <ChoiceView ctrl={dlg.m_pzFunctionType} ariaLabel={_('Transfer function:')} />
          </SizerItem>
          {nodes.flatMap(([label, node, ref], i) => [
            <SizerItem key={`l${label}`} pos={[1 + i, 0]} flag={CENTER | wxRIGHT} border={5}>
              <StaticText label={label} />
            </SizerItem>,
            <SizerItem
              key={`n${label}`}
              pos={[1 + i, 1]}
              flag={CENTER | wxEXPAND | wxRIGHT}
              border={10}
            >
              <ChoiceView ctrl={node} ariaLabel={label} />
            </SizerItem>,
            <SizerItem key={`r${label}`} pos={[1 + i, 2]} flag={CENTER | SIDES} border={5}>
              <StaticText label={_('Ref:')} />
            </SizerItem>,
            <SizerItem
              key={`c${label}`}
              pos={[1 + i, 3]}
              flag={CENTER | wxEXPAND | wxRIGHT}
              border={10}
            >
              <ChoiceView ctrl={ref} ariaLabel={`${label} ${_('Ref:')}`} />
            </SizerItem>,
          ])}
        </GridBagSizer>
      </SizerItem>
      <SizerItem flag={wxEXPAND | wxLEFT | wxTOP} border={5}>
        <BoxSizer orient={wxHORIZONTAL}>
          <SizerItem flag={CENTER | SIDES} border={5}>
            <StaticText label={_('Find:')} />
          </SizerItem>
          <SizerItem flag={CENTER | wxALL} border={5}>
            <ChoiceView ctrl={dlg.m_pzAnalyses} ariaLabel={_('Find:')} />
          </SizerItem>
        </BoxSizer>
      </SizerItem>
    </BoxSizer>
  );
}

function PanelCommand({
  dlg,
  onChange,
}: {
  dlg: DIALOG_SIM_COMMAND;
  onChange: () => void;
}): JSX.Element {
  return (
    <BoxSizer orient={wxVERTICAL}>
      <SizerItem proportion={1} flag={wxEXPAND | wxALL} border={5}>
        {/* m_simPages, in the order of SIM_PAGE */}
        <Simplebook
          selection={dlg.m_page}
          pages={[
            <PageAC key="ac" dlg={dlg} />,
            <PageDC key="dc" dlg={dlg} onChange={onChange} />,
            null,
            <PageTRAN key="tran" dlg={dlg} />,
            <PageFFT key="fft" dlg={dlg} />,
            <PageNOISE key="noise" dlg={dlg} />,
            <PageSP key="sp" dlg={dlg} />,
            <PageCustom key="custom" dlg={dlg} />,
            <PagePZ key="pz" dlg={dlg} />,
          ]}
        />
      </SizerItem>
      <SizerItem flag={wxEXPAND | wxTOP | wxLEFT} border={10}>
        <BoxSizer orient={wxVERTICAL}>
          {[
            dlg.m_fixIncludePaths,
            dlg.m_saveAllVoltages,
            dlg.m_saveAllCurrents,
            dlg.m_saveAllDissipations,
            dlg.m_saveAllEvents,
          ].map((ctrl) => (
            <SizerItem key={ctrl.GetLabel()} flag={wxBOTTOM | SIDES | wxEXPAND} border={5}>
              <CheckBoxView ctrl={ctrl} />
            </SizerItem>
          ))}
          <SizerItem
            proportion={1}
            flag={wxEXPAND | wxTOP | wxBOTTOM}
            border={5}
            shown={dlg.HasCompatibilityMode()}
          >
            <BoxSizer orient={wxHORIZONTAL}>
              <SizerItem flag={SIDES | CENTER} border={8}>
                <StaticText label={_('Compatibility mode:')} />
              </SizerItem>
              <SizerItem flag={CENTER}>
                <ChoiceView ctrl={dlg.m_compatibilityMode} ariaLabel={_('Compatibility mode:')} />
              </SizerItem>
            </BoxSizer>
          </SizerItem>
        </BoxSizer>
      </SizerItem>
    </BoxSizer>
  );
}

/** One "Fixed … scale" group; its fields are live while the box is checked. */
function YScale({ ctrls }: { ctrls: Y_SCALE_CTRLS }): JSX.Element {
  useControl(ctrls.lock);

  const off = !ctrls.lock.GetValue();

  return (
    <BoxSizer orient={wxVERTICAL}>
      <SizerItem flag={SIDES | wxEXPAND} border={5}>
        <CheckBox
          label={ctrls.lock.GetLabel()}
          checked={ctrls.lock.GetValue()}
          onChange={(on) => ctrls.lock.SetValue(on)}
        />
      </SizerItem>
      <Spacer height={2} proportion={1} />
      <SizerItem flag={wxBOTTOM} border={8}>
        <FlexGridSizer cols={5}>
          <SizerItem flag={CENTER | wxLEFT} border={30}>
            <StaticText label={_('Min:')} disabled={off} />
          </SizerItem>
          <SizerItem flag={CENTER | wxLEFT} border={5}>
            <TextCtrlView
              ctrl={ctrls.min}
              ariaLabel={_('Min:')}
              disabled={off}
              minWidthText="XXX.XXXXXXX"
            />
          </SizerItem>
          <SizerItem flag={CENTER | wxLEFT} border={18}>
            <StaticText label={_('Max:')} disabled={off} />
          </SizerItem>
          <SizerItem flag={CENTER | wxLEFT} border={5}>
            <TextCtrlView
              ctrl={ctrls.max}
              ariaLabel={_('Max:')}
              disabled={off}
              minWidthText="XXX.XXXXXXX"
            />
          </SizerItem>
          <SizerItem flag={CENTER | wxLEFT} border={3} minSize={[40, -1]}>
            <StaticText label={ctrls.units} disabled={off} />
          </SizerItem>
        </FlexGridSizer>
      </SizerItem>
    </BoxSizer>
  );
}

function PanelPlotSetup({ dlg }: { dlg: DIALOG_SIM_COMMAND }): JSX.Element {
  const margin = (aLabel: string, aCtrl: wxTextCtrl): JSX.Element => (
    <TextCtrlView ctrl={aCtrl} ariaLabel={aLabel} />
  );

  return (
    <BoxSizer orient={wxVERTICAL}>
      {dlg.m_y.map((ctrls, i) => (
        <SizerItem
          // biome-ignore lint/suspicious/noArrayIndexKey: the axis IS its index
          key={i}
          flag={wxEXPAND | SIDES | (i === 2 ? wxBOTTOM : 0)}
          border={5}
          shown={ctrls.shown}
        >
          <YScale ctrls={ctrls} />
        </SizerItem>
      ))}
      <SizerItem flag={wxEXPAND | wxLEFT} border={5}>
        <BoxSizer orient={wxVERTICAL}>
          <SizerItem flag={wxALL | wxEXPAND} border={5}>
            <CheckBoxView ctrl={dlg.m_grid} />
          </SizerItem>
          <SizerItem flag={wxBOTTOM | SIDES | wxEXPAND} border={5}>
            <CheckBoxView ctrl={dlg.m_legend} />
          </SizerItem>
          <SizerItem flag={SIDES | wxEXPAND} border={5}>
            <CheckBoxView ctrl={dlg.m_dottedSecondary} />
          </SizerItem>
        </BoxSizer>
      </SizerItem>
      <StretchSpacer />
      <SizerItem flag={wxTOP | SIDES} border={10}>
        <StaticText label={_('Margins:')} />
      </SizerItem>
      <SizerItem flag={wxBOTTOM | SIDES} border={5}>
        <BoxSizer orient={wxHORIZONTAL}>
          <SizerItem flag={wxEXPAND | wxLEFT} border={5}>
            <BoxSizer orient={wxHORIZONTAL}>
              <SizerItem flag={CENTER | wxLEFT} border={20}>
                <StaticText label={_('Left:')} />
              </SizerItem>
              <SizerItem flag={CENTER | SIDES} border={5} minSize={[60, -1]}>
                {margin(_('Left:'), dlg.m_marginLeft)}
              </SizerItem>
            </BoxSizer>
          </SizerItem>
          <SizerItem flag={wxEXPAND | SIDES} border={5}>
            <FlexGridSizer cols={2} vgap={4} hgap={0}>
              <SizerItem flag={CENTER | wxLEFT} border={15}>
                <StaticText label={_('Top:')} />
              </SizerItem>
              <SizerItem flag={CENTER | SIDES | wxEXPAND} border={5} minSize={[60, -1]}>
                {margin(_('Top:'), dlg.m_marginTop)}
              </SizerItem>
              <SizerItem flag={CENTER | wxLEFT} border={15}>
                <StaticText label={_('Bottom:')} />
              </SizerItem>
              <SizerItem flag={CENTER | SIDES | wxEXPAND} border={5} minSize={[60, -1]}>
                {margin(_('Bottom:'), dlg.m_marginBottom)}
              </SizerItem>
            </FlexGridSizer>
          </SizerItem>
          <SizerItem flag={wxEXPAND}>
            <BoxSizer orient={wxHORIZONTAL}>
              <SizerItem flag={CENTER | wxLEFT} border={15}>
                <StaticText label={_('Right:')} />
              </SizerItem>
              <SizerItem flag={CENTER | SIDES} border={5} minSize={[60, -1]}>
                {margin(_('Right:'), dlg.m_marginRight)}
              </SizerItem>
            </BoxSizer>
          </SizerItem>
        </BoxSizer>
      </SizerItem>
    </BoxSizer>
  );
}

export function DIALOG_SIM_COMMAND_BASE({
  dlg,
  onChange,
  onOK,
  onCancel,
}: {
  dlg: DIALOG_SIM_COMMAND;
  /** A page was turned, or a label changed: draw the dialog again. */
  onChange: () => void;
  onOK: () => void;
  onCancel: () => void;
}): JSX.Element {
  const [tab, setTab] = useState(0);

  return (
    <DialogShim title={dlg.m_title} onClose={onCancel}>
      <BoxSizer orient={wxVERTICAL}>
        <SizerItem flag={wxEXPAND | wxTOP | SIDES} border={10} shown={dlg.m_commandTypeShown}>
          <BoxSizer orient={wxHORIZONTAL}>
            <SizerItem flag={wxALL | CENTER} border={5}>
              <StaticText label={_('Analysis type:')} />
            </SizerItem>
            <SizerItem flag={wxALL | CENTER} border={5}>
              <ChoiceView
                ctrl={dlg.m_commandType}
                ariaLabel={_('Analysis type:')}
                onSelect={() => {
                  dlg.OnCommandType();
                  onChange();
                }}
              />
            </SizerItem>
          </BoxSizer>
        </SizerItem>
        <Spacer height={5} />
        <SizerItem proportion={1} flag={wxEXPAND | wxBOTTOM | SIDES} border={10}>
          <Notebook
            selection={tab}
            onPageChanged={setTab}
            pages={[
              {
                text: _('SPICE Command'),
                content: <PanelCommand dlg={dlg} onChange={onChange} />,
              },
              { text: _('Plot Setup'), content: <PanelPlotSetup dlg={dlg} /> },
            ]}
          />
        </SizerItem>
        <SizerItem flag={wxALL | wxALIGN_RIGHT} border={5}>
          <StdDialogButtonSizer onOk={onOK} onCancel={onCancel} />
        </SizerItem>
      </BoxSizer>
    </DialogShim>
  );
}
