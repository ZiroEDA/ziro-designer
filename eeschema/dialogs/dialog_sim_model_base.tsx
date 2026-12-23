// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `DIALOG_SIM_MODEL_BASE` (eeschema/dialogs/dialog_sim_model_base.cpp): the sizer tree, Add() for
 * Add(). The members and their behaviour are DIALOG_SIM_MODEL's (dialog_sim_model.tsx).
 */
import { type JSX, useState } from 'react';
import { DialogShim } from '@ziroeda/common/dialog_shim.js';
import { StdBitmapButton } from '@ziroeda/common/widgets/std_bitmap_button.js';
import { Infobar } from '@ziroeda/common/widgets/wx_infobar.js';
import { WxListBox } from '@ziroeda/common/widgets/wx_listbox.js';
import { CheckBox, StaticText } from '@ziroeda/wx/controls.js';
import {
  CheckBoxView,
  ChoiceView,
  ComboBoxView,
  RadioButtonView,
  TextCtrlView,
  useControl,
} from '@ziroeda/wx/controls_ui.js';
import {
  wxALIGN_CENTER_VERTICAL,
  wxALL,
  wxBOTTOM,
  wxEXPAND,
  wxHORIZONTAL,
  wxLEFT,
  wxRESERVE_SPACE_EVEN_IF_HIDDEN,
  wxRIGHT,
  wxTOP,
  wxVERTICAL,
} from '@ziroeda/wx/defs.js';
import { type ChooserFilter, WxFileDialog, wxFileDialogGetPath } from '@ziroeda/wx/filedlg.js';
import { WxGridView } from '@ziroeda/wx/grid_ui.js';
import { Notebook } from '@ziroeda/wx/notebook_ui.js';
import type { wxPropertyGridManager } from '@ziroeda/wx/propgrid.js';
import { PropertyGridFitWidth, PropertyGridView } from '@ziroeda/wx/propgrid_ui.js';
import {
  BoxSizer,
  FlexGridSizer,
  GridBagSizer,
  SizerItem,
  Spacer,
  StdDialogButtonSizer,
  StretchSpacer,
} from '@ziroeda/wx/sizer.js';
import { STC_BEST_SIZE, StyledTextCtrl } from '@ziroeda/wx/stc.js';
import type { wxTextCtrl } from '@ziroeda/wx/textctrl.js';
import { _ } from '@ziroeda/wx/translation.js';
import { WxSearchCtrl } from '@ziroeda/wx/wx_search_ctrl.js';
import type { DIALOG_SIM_MODEL } from './dialog_sim_model.js';

const CENTER = wxALIGN_CENTER_VERTICAL;
const SIDES = wxRIGHT | wxLEFT;

/** [px] The dialog opens 814 high (10.0.6), under a title bar of 38. */
const OPENING_SIZE = { height: 814 + 38, maxHeight: 'calc(100vh / var(--ui-zoom, 1))' };

/**
 * [px] The model list's least height, and the one 10.0.6 squeezes it to, in a window that stays 814
 * high, when the IBIS rows are shown.
 */
const LIST_HEIGHT = 100;
const IBIS_LIST_HEIGHT = 90;

/** `wxFileDialog( this, _( "Browse Models" ), path )`: no wildcard. */
const ALL_FILES: readonly ChooserFilter[] = [];

/** The "Embed file" choice, remembered as FILEDLG_HOOK_EMBED_FILE does, here for this session. */
let s_embed = false;

/** `adjustParamGridColumns`: the column widths, which the grid's own share out. */
function paramColumnProportions(aGrid: wxPropertyGridManager): number[] {
  const margin = 15;
  const indent = 20;

  return Array.from({ length: aGrid.GetColumnCount() }, (_x, ii) => {
    if (ii === 0) return PropertyGridFitWidth(aGrid, ii) + margin + indent;
    if (ii === 1) return Math.max(72, PropertyGridFitWidth(aGrid, ii)) + margin;

    return 60 + margin;
  });
}

function ParamGrid({ grid }: { grid: wxPropertyGridManager }): JSX.Element {
  // The columns are fitted when the model changes, which makes new properties, not as they are typed
  const first = grid.Properties()[0];
  const [fitted, setFitted] = useState(() => ({
    first,
    proportions: paramColumnProportions(grid),
  }));

  if (fitted.first !== first) setFitted({ first, proportions: paramColumnProportions(grid) });

  return (
    <PropertyGridView grid={grid} proportions={fitted.proportions} ariaLabel={_('Parameters')} />
  );
}

function CodeView({
  ctrl,
  readOnly,
  ariaLabel,
}: {
  ctrl: wxTextCtrl;
  readOnly?: boolean;
  ariaLabel: string;
}): JSX.Element {
  useControl(ctrl);
  return (
    <StyledTextCtrl
      lineNumbers
      ariaLabel={ariaLabel}
      readOnly={readOnly}
      value={ctrl.GetValue()}
      onChange={(text) => ctrl.SetValue(text)}
    />
  );
}

export function DIALOG_SIM_MODEL_BASE({
  dlg,
  onChange,
  onOK,
  onCancel,
}: {
  dlg: DIALOG_SIM_MODEL;
  /** An event handler ran: what the dialog shows may have changed. */
  onChange: () => void;
  onOK: () => void;
  onCancel: () => void;
}): JSX.Element {
  const [browsing, setBrowsing] = useState(false);
  const [embed, setEmbed] = useState(s_embed);

  useControl(dlg.m_modelListBox);

  const on = (aHandler: () => void) => () => {
    aHandler();
    onChange();
  };
  const libDisabled = !dlg.LibCtrlsEnabled();
  const builtinDisabled = !dlg.BuiltinCtrlsEnabled();
  const list = dlg.m_modelListBox;
  const ibis = dlg.IsIbisLoaded();
  const modelNameLabel = ibis ? _('Component:') : _('Model:');

  const parametersPanel = (
    <BoxSizer orient={wxVERTICAL}>
      <SizerItem proportion={1} flag={wxALL | wxEXPAND} border={5} minSize={[500, -1]}>
        <ParamGrid grid={dlg.m_paramGridMgr} />
      </SizerItem>
    </BoxSizer>
  );

  const codePanel = (
    <BoxSizer orient={wxVERTICAL}>
      <SizerItem proportion={1} flag={wxEXPAND | wxALL} border={5} minSize={STC_BEST_SIZE}>
        <CodeView ctrl={dlg.m_codePreview} ariaLabel={_('Code')} />
      </SizerItem>
    </BoxSizer>
  );

  const modelPanel = (
    <BoxSizer orient={wxVERTICAL}>
      <SizerItem proportion={1} flag={wxEXPAND} border={5}>
        <BoxSizer orient={wxVERTICAL}>
          <SizerItem flag={wxLEFT} border={5}>
            <RadioButtonView
              ctrl={dlg.m_rbLibraryModel}
              name="sim-model-source"
              onSelect={on(() => dlg.onRadioButton())}
            />
          </SizerItem>
          <Spacer width={0} height={2} />
          <SizerItem proportion={1} flag={wxEXPAND | wxLEFT} border={28}>
            <GridBagSizer vgap={3} hgap={5} growableCols={[1]} growableRows={[1]}>
              <SizerItem pos={[0, 0]} flag={CENTER} border={5}>
                <StaticText label={_('File:')} disabled={libDisabled} />
              </SizerItem>
              <SizerItem pos={[0, 1]} span={[1, 2]} flag={wxEXPAND} border={5}>
                <BoxSizer orient={wxHORIZONTAL}>
                  <SizerItem proportion={1} flag={CENTER} border={3}>
                    <TextCtrlView
                      ctrl={dlg.m_libraryPathText}
                      ariaLabel={_('File:')}
                      onText={on(() => dlg.onLibraryPathText())}
                      onEnter={on(() => dlg.onLibraryPathTextEnter())}
                      onBlur={on(() => dlg.onLibraryPathTextEnter())}
                    />
                  </SizerItem>
                  <SizerItem flag={CENTER | wxRIGHT} border={5}>
                    <StdBitmapButton
                      bitmap="small_folder"
                      title={_('Browse Models')}
                      tooltip={null}
                      onClick={() => setBrowsing(true)}
                    />
                  </SizerItem>
                </BoxSizer>
              </SizerItem>
              <SizerItem pos={[1, 0]} flag={wxTOP} border={4}>
                <StaticText label={modelNameLabel} disabled={libDisabled} />
              </SizerItem>
              <SizerItem pos={[1, 1]} span={[1, 2]} flag={wxEXPAND} border={5}>
                <BoxSizer orient={wxVERTICAL}>
                  <SizerItem flag={wxEXPAND | wxRIGHT} border={5}>
                    <ModelFilter dlg={dlg} onChange={onChange} onOK={onOK} />
                  </SizerItem>
                  <SizerItem
                    proportion={1}
                    flag={wxEXPAND | wxRIGHT}
                    border={5}
                    minSize={[-1, ibis ? IBIS_LIST_HEIGHT : LIST_HEIGHT]}
                  >
                    <WxListBox
                      ariaLabel={modelNameLabel}
                      items={list.GetStrings()}
                      selection={list.GetSelection()}
                      disabled={!list.IsEnabled()}
                      onSelect={(n) => {
                        list.SetSelection(n);
                        dlg.onModelNameChoice();
                        onChange();
                      }}
                    />
                  </SizerItem>
                </BoxSizer>
              </SizerItem>
              <SizerItem pos={[2, 0]} flag={CENTER} border={5} shown={ibis}>
                <StaticText label={_('Pin:')} disabled={libDisabled} />
              </SizerItem>
              <SizerItem pos={[2, 1]} flag={wxEXPAND | wxTOP | wxBOTTOM} border={2} shown={ibis}>
                <ComboBoxView
                  ctrl={dlg.m_pinCombobox}
                  ariaLabel={_('Pin:')}
                  onSelect={on(() => dlg.onPinCombobox())}
                  onEnter={on(() => dlg.onPinComboboxTextEnter())}
                />
              </SizerItem>
              <SizerItem
                pos={[2, 2]}
                flag={CENTER | SIDES}
                border={40}
                shown={dlg.DifferentialShown()}
              >
                <CheckBoxView
                  ctrl={dlg.m_differentialCheckbox}
                  onClick={on(() => dlg.onDifferentialCheckbox())}
                />
              </SizerItem>
              <SizerItem pos={[3, 0]} flag={CENTER} border={5} shown={ibis}>
                <StaticText label={_('Pin model:')} disabled={libDisabled} />
              </SizerItem>
              <SizerItem pos={[3, 1]} flag={wxEXPAND | wxTOP | wxBOTTOM} border={1} shown={ibis}>
                <ComboBoxView
                  ctrl={dlg.m_pinModelCombobox}
                  ariaLabel={_('Pin model:')}
                  onSelect={on(() => dlg.onPinModelCombobox())}
                  onEnter={on(() => dlg.onPinModelComboboxTextEnter())}
                />
              </SizerItem>
              <SizerItem pos={[4, 0]} flag={CENTER} border={5} shown={ibis}>
                <StaticText label={_('Waveform:')} disabled={libDisabled} />
              </SizerItem>
              <SizerItem pos={[4, 1]} flag={wxEXPAND | wxTOP | wxBOTTOM} border={2} shown={ibis}>
                <ChoiceView
                  ctrl={dlg.m_waveformChoice}
                  ariaLabel={_('Waveform:')}
                  onSelect={on(() => dlg.onWaveformChoice())}
                />
              </SizerItem>
            </GridBagSizer>
          </SizerItem>
          <Spacer width={0} height={18} />
          <SizerItem flag={wxBOTTOM | wxLEFT} border={5}>
            <RadioButtonView
              ctrl={dlg.m_rbBuiltinModel}
              name="sim-model-source"
              onSelect={on(() => dlg.onRadioButton())}
            />
          </SizerItem>
          <SizerItem flag={wxEXPAND | wxLEFT | wxRESERVE_SPACE_EVEN_IF_HIDDEN} border={24}>
            <FlexGridSizer cols={2} vgap={8} hgap={0} growableCols={[1]}>
              <SizerItem flag={CENTER | SIDES} border={5}>
                <StaticText label={_('Device:')} disabled={builtinDisabled} />
              </SizerItem>
              <SizerItem flag={CENTER | wxEXPAND | wxRIGHT} border={10}>
                <ChoiceView
                  ctrl={dlg.m_deviceChoice}
                  ariaLabel={_('Device:')}
                  onSelect={on(() => dlg.onDeviceTypeChoice())}
                />
              </SizerItem>
              <SizerItem flag={CENTER | SIDES} border={5} shown={dlg.SubtypeShown()}>
                <StaticText label={_('Device type:')} disabled={builtinDisabled} />
              </SizerItem>
              <SizerItem flag={CENTER | wxEXPAND | wxRIGHT} border={10} shown={dlg.SubtypeShown()}>
                <ChoiceView
                  ctrl={dlg.m_deviceSubtypeChoice}
                  ariaLabel={_('Device type:')}
                  onSelect={on(() => dlg.onTypeChoice())}
                />
              </SizerItem>
            </FlexGridSizer>
          </SizerItem>
          <Spacer width={0} height={10} />
          <SizerItem proportion={1} flag={wxEXPAND | wxALL} border={5}>
            <Notebook
              selection={dlg.m_modelNotebook.GetSelection()}
              onPageChanging={() => {
                dlg.m_paramGridMgr.CommitChangesFromEditor();
                dlg.onPageChanging();
                return true;
              }}
              onPageChanged={(page) => {
                dlg.m_modelNotebook.SetSelection(page);
                onChange();
              }}
              pages={[
                { text: _('Parameters'), content: parametersPanel },
                { text: _('Code'), content: codePanel },
              ]}
            />
          </SizerItem>
          <SizerItem flag={wxALL} border={6}>
            <CheckBoxView ctrl={dlg.m_saveInValueCheckbox} />
          </SizerItem>
          <Spacer width={0} height={2} />
        </BoxSizer>
      </SizerItem>
    </BoxSizer>
  );

  const pinAssignmentsPanel = (
    <BoxSizer orient={wxVERTICAL}>
      <SizerItem proportion={1} flag={wxALL | wxEXPAND} border={5}>
        <WxGridView
          grid={dlg.m_pinAssignmentsGrid}
          tricks={dlg.m_gridTricks}
          fixedColumns
          onSize={(width) => dlg.onPinAssignmentsGridSize(width)}
          ariaLabel={_('Pin Assignments')}
        />
      </SizerItem>
      <SizerItem flag={wxTOP | SIDES} border={8} shown={dlg.m_subcktShown}>
        <StaticText label={_('Reference')} />
      </SizerItem>
      <SizerItem
        proportion={1}
        flag={wxEXPAND | wxALL}
        border={5}
        minSize={STC_BEST_SIZE}
        shown={dlg.m_subcktShown}
      >
        <CodeView ctrl={dlg.m_subckt} readOnly ariaLabel={_('Reference')} />
      </SizerItem>
    </BoxSizer>
  );

  return (
    <DialogShim title={_('Simulation Model Editor')} style={OPENING_SIZE} onClose={onCancel}>
      <BoxSizer orient={wxVERTICAL}>
        <SizerItem flag={wxEXPAND} border={5} shown={dlg.m_infoBar !== null}>
          <Infobar
            message={dlg.m_infoBar ?? ''}
            icon="information"
            closable
            onClose={on(() => {
              dlg.m_infoBar = null;
            })}
          />
        </SizerItem>
        <SizerItem proportion={1} flag={wxEXPAND | wxTOP | SIDES} border={10}>
          <Notebook
            selection={dlg.m_notebook.GetSelection()}
            onPageChanged={(page) => {
              dlg.m_notebook.SetSelection(page);
              onChange();
            }}
            pages={[
              { text: _('Model'), content: modelPanel },
              { text: _('Pin Assignments'), content: pinAssignmentsPanel },
            ]}
          />
        </SizerItem>
        <SizerItem flag={wxEXPAND | wxTOP | wxLEFT} border={5}>
          <BoxSizer orient={wxHORIZONTAL}>
            <StretchSpacer />
            <SizerItem flag={wxEXPAND | wxALL} border={5}>
              <StdDialogButtonSizer onOk={onOK} onCancel={onCancel} />
            </SizerItem>
          </BoxSizer>
        </SizerItem>
      </BoxSizer>
      {browsing && (
        <WxFileDialog
          title={_('Browse Models')}
          filters={ALL_FILES}
          initialPath={dlg.BrowsePath()}
          projectDir={dlg.ProjectDir()}
          extra={<CheckBox label={_('Embed file')} checked={embed} onChange={setEmbed} />}
          onDone={(file) => {
            setBrowsing(false);

            if (file) {
              s_embed = embed;
              dlg.OnLibraryBrowsed(wxFileDialogGetPath(file), embed);
              onChange();
            }
          }}
        />
      )}
    </DialogShim>
  );
}

function ModelFilter({
  dlg,
  onChange,
  onOK,
}: {
  dlg: DIALOG_SIM_MODEL;
  onChange: () => void;
  onOK: () => void;
}): JSX.Element {
  useControl(dlg.m_modelFilter);
  return (
    <WxSearchCtrl
      value={dlg.m_modelFilter.GetValue()}
      disabled={!dlg.m_modelFilter.IsEnabled()}
      ariaLabel={_('Filter')}
      onChange={(text) => {
        dlg.m_modelFilter.SetValue(text);
        dlg.onModelFilter();
        onChange();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && dlg.m_modelListBox.GetCount() > 0) onOK();
        else if (!dlg.onFilterCharHook(e.key)) return;

        e.preventDefault();
        e.stopPropagation();
      }}
    />
  );
}
