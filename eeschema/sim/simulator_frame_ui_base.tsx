// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * The simulator's window: `SIMULATOR_FRAME_UI_BASE` (eeschema/sim/simulator_frame_ui_base.cpp), the
 * panels, over SIMULATOR_FRAME_UI's models (simulator_frame_ui.ts); and the frame around them, with
 * its menus, toolbar and info bar, over SIMULATOR_FRAME (simulator_frame.ts).
 */
import {
  type JSX,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from 'react';
import { browserSafeKey } from '@ziroeda/common/browser_reserved.js';
import type { UnsavedChangesResult } from '@ziroeda/common/confirm.js';
import { ShowAboutDialog } from '@ziroeda/common/dialog_about/AboutDialog_main.js';
import { UnsavedChangesDialog } from '@ziroeda/common/dialogs/dialog_unsaved_changes.js';
import { standardHelpMenu } from '@ziroeda/common/eda_base_frame_help_menu.js';
import { setLanguageMenuItem } from '@ziroeda/common/eda_base_frame_language_menu.js';
import { FRAME_T } from '@ziroeda/common/frame_type.js';
import { parseColor4d, toCssColor } from '@ziroeda/common/gal/color4d.js';
import { KeyNameFromKeyCode } from '@ziroeda/common/hotkeys_basic.js';
import type { KIWAY } from '@ziroeda/common/kiway.js';
import { addClose } from '@ziroeda/common/tool/action_menu.js';
import { Toolbar } from '@ziroeda/common/tool/action_toolbar.js';
import type { ToolEntry } from '@ziroeda/common/tool/action_toolbar_types.js';
import { ACTIONS } from '@ziroeda/common/tool/actions.js';
import type { TOOL_ACTION } from '@ziroeda/common/tool/tool_action.js';
import { useMenuHotkeys } from '@ziroeda/common/tool/use_menu_hotkeys.js';
import { useDocumentTitle } from '@ziroeda/common/use_document_title.js';
import { ColorSwatch } from '@ziroeda/common/widgets/color_swatch.js';
import { mpWindowScreenshot, MpWindowView } from '@ziroeda/common/widgets/mathplot_ui.js';
import type { WX_GRID } from '@ziroeda/common/widgets/wx_grid.js';
import { useFrameInfobar } from '@ziroeda/common/widgets/wx_infobar.js';
import { AuiNotebookView } from '@ziroeda/wx/aui_notebook_ui.js';
import { StaticText, TextCtrl } from '@ziroeda/wx/controls.js';
import { useControl } from '@ziroeda/wx/controls_ui.js';
import { wxFD_SAVE } from '@ziroeda/wx/defs.js';
import {
  type ChooserFilter,
  WxFileDialog,
  wxFileDialogGetPath,
  WxSaveFileDialog,
} from '@ziroeda/wx/filedlg.js';
import { wxEVT_GRID_CELL_CHANGED, wxGridEvent } from '@ziroeda/wx/grid.js';
import { type GRID_COLUMN_VIEW, WxGridView } from '@ziroeda/wx/grid_ui.js';
import { type Menu, type MenuItem, wxID_CANCEL, wxID_OK } from '@ziroeda/wx/menu.js';
import { MenuBar } from '@ziroeda/wx/menu_ui.js';
import { SplitterWindowView } from '@ziroeda/wx/splitter.js';
import { WxTextEntryDialog } from '@ziroeda/wx/textdlg.js';
import type { wxTextCtrl } from '@ziroeda/wx/textctrl.js';
import { _ } from '@ziroeda/wx/translation.js';
import { WxSearchCtrl } from '@ziroeda/wx/wx_search_ctrl.js';
import { wxUpdateUIEvent } from '@ziroeda/wx/wx_event.js';
import { type DIALOG_SIM_COMMAND, DialogSimCommand } from '../dialogs/dialog_sim_command.js';
import { DialogSimFormatValue } from '../dialogs/dialog_sim_format_value.js';
import { DialogUserDefinedSignals } from '../dialogs/dialog_user_defined_signals.js';
import type { SCH_EDIT_FRAME } from '../sch_edit_frame.js';
import { downloadBlob } from '../sch_plotter.js';
import { SCH_ACTIONS } from '../tools/sch_actions.js';
import type {
  NETLIST_VIEW_DIALOG_ARG,
  USER_DEFINED_SIGNALS_ARG,
} from '../tools/simulator_control.js';
import { NetlistViewDialog } from '../tools/simulator_control_ui.js';
import { TunerSliderBase } from '../widgets/tuner_slider_base.js';
import { SIM_PLOT_TAB } from './sim_plot_tab.js';
import { SIM_NOPLOT_TAB, type SIM_TAB } from './sim_tab.js';
import { type SIMULATOR_DIALOG, SIMULATOR_FRAME } from './simulator_frame.js';
import { SIGNALS_GRID_COLUMNS, type SIMULATOR_FRAME_UI } from './simulator_frame_ui.js';
import type { SPICE_VALUE_FORMAT } from './spice_value.js';
import {
  SIMULATOR_CHECK_ACTIONS,
  SIMULATOR_MENUS,
  SIMULATOR_TOOLBAR,
  type SIMULATOR_BAR_ENTRY,
} from './toolbars_simulator_frame.js';
import '@ziroeda/common/widgets/shell.css';

/** What the window asks of the program; the designer's `simulator_frame_app.tsx` answers it. */
export interface SIMULATOR_FRAME_APP {
  /** The home link in the title bar. */
  HomeLink(props: { onClick?: () => void }): ReactNode;
  PreferencesDialog(props: { onClose: () => void }): ReactNode;
  /** Another number after every change of the settings, for `CommonSettingsChanged`. */
  useSettingsVersion(): number;
  /** `COMMON_SETTINGS::m_System.language`, and `PGM_BASE::SetLanguageIdentifier`. */
  useLanguage(): readonly [string, (aLabel: string) => void];
}

/** The view stamp App writes on `<body>` while this frame is the one in front. */
export const SIMULATOR_VIEW = 'simulator';

// ---- the panels ------------------------------------------------------------------------------

/** `wxTE_DONTWRAP | wxTE_MULTILINE | wxTE_READONLY`, in the teletype font. */
function ConsoleView({ ctrl }: { ctrl: wxTextCtrl }): JSX.Element {
  const ref = useRef<HTMLTextAreaElement>(null);

  useControl(ctrl);

  // `SetInsertionPointEnd()`
  useLayoutEffect(() => {
    if (ref.current && ctrl.IsInsertionPointAtEnd())
      ref.current.scrollTop = ref.current.scrollHeight;
  });

  return (
    <TextCtrl
      multiLine
      readOnly
      className="ze-mono ze-dontwrap"
      textAreaRef={ref}
      value={ctrl.GetValue()}
      ariaLabel={_('Simulation')}
    />
  );
}

function FilterView({ ui }: { ui: SIMULATOR_FRAME_UI }): JSX.Element {
  const filter = ui.m_filter;

  useControl(filter);

  return (
    <WxSearchCtrl
      value={filter.GetValue()}
      onChange={(v) => filter.SetValue(v)}
      onCancel={() => filter.SetValue('')}
      descriptiveText={filter.GetDescriptiveText()}
    />
  );
}

/** The widths `SetColSize` stated. */
const columnsOf = (aGrid: WX_GRID): GRID_COLUMN_VIEW[] =>
  Array.from({ length: aGrid.GetNumberCols() }, (_col, i) => ({ width: aGrid.GetColSize(i) }));

/** `GRID_CELL_COLOR_RENDERER` with its GRID_CELL_COLOR_SELECTOR. */
function traceColor(aGrid: WX_GRID, aRow: number, aCol: number, aValue: string): ReactNode {
  if (aCol !== SIGNALS_GRID_COLUMNS.COL_SIGNAL_COLOR || aValue === '') return null;

  return (
    <ColorSwatch
      size="small"
      label={aGrid.GetColLabelValue(aCol)}
      color={parseColor4d(aValue)}
      onChange={(picked) => {
        aGrid.SetCellValue(aRow, aCol, toCssColor(picked, ', '));
        aGrid.ProcessEvent(new wxGridEvent(wxEVT_GRID_CELL_CHANGED, aGrid, aRow, aCol));
      }}
    />
  );
}

function TunersView({ ui }: { ui: SIMULATOR_FRAME_UI }): JSX.Element {
  const [, bump] = useReducer((n: number) => n + 1, 0);

  useLayoutEffect(() => {
    ui.SetTunersListener(bump);
    return () => ui.SetTunersListener(null);
  }, [ui]);

  return (
    <div className="ze-sim-tuners">
      {ui.GetTuners().map((tuner) => (
        <TunerSliderBase key={tuner.GetSymbolRef()} tuner={tuner} />
      ))}
    </div>
  );
}

function TabView({ tab }: { tab: SIM_TAB | null }): JSX.Element | null {
  if (tab instanceof SIM_PLOT_TAB) return <MpWindowView plot={tab.GetPlotWin()} />;

  if (tab instanceof SIM_NOPLOT_TAB)
    return (
      <div className="ze-sim-noplot">
        <StaticText label={tab.m_textInfo} font="bold" />
      </div>
    );

  return null;
}

function SimulatorFrameUiBase({ ui }: { ui: SIMULATOR_FRAME_UI }): JSX.Element {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const notebook = ui.m_plotNotebook;

  useLayoutEffect(() => notebook.AddRefreshListener(bump), [notebook]);

  return (
    <SplitterWindowView
      splitter={ui.m_splitterLeftRight}
      window1={
        <SplitterWindowView
          splitter={ui.m_splitterPlotAndConsole}
          window1={
            <AuiNotebookView
              notebook={notebook}
              className="ze-aui-notebook"
              ariaLabel={_('Simulation')}
              closable={() => true}
              middleClickClose
              tabMove
              onSelectPage={(n) => ui.SelectTab(n)}
              onPageClose={(n) => ui.CloseTab(n)}
            >
              <TabView tab={ui.GetCurrentSimTab()} />
            </AuiNotebookView>
          }
          window2={<ConsoleView ctrl={ui.m_simConsole} />}
        />
      }
      window2={
        <SplitterWindowView
          splitter={ui.m_splitterSignals}
          window1={
            <>
              <FilterView ui={ui} />
              <WxGridView
                grid={ui.m_signalsGrid}
                tricks={ui.m_signalsGridTricks}
                fixedColumns
                columns={columnsOf(ui.m_signalsGrid)}
                renderCell={(row, col, value) => traceColor(ui.m_signalsGrid, row, col, value)}
                ariaLabel={_('Signal')}
              />
            </>
          }
          window2={
            <SplitterWindowView
              splitter={ui.m_splitterCursors}
              window1={
                <WxGridView
                  grid={ui.m_cursorsGrid}
                  tricks={ui.m_cursorsGridTricks}
                  fixedColumns
                  columns={columnsOf(ui.m_cursorsGrid)}
                  ariaLabel={_('Cursor')}
                />
              }
              window2={
                <SplitterWindowView
                  splitter={ui.m_splitterMeasurements}
                  window1={
                    <WxGridView
                      grid={ui.m_measurementsGrid}
                      tricks={ui.m_measurementsGridTricks}
                      fixedColumns
                      columns={columnsOf(ui.m_measurementsGrid)}
                      ariaLabel={_('Measurement')}
                    />
                  }
                  window2={<TunersView ui={ui} />}
                />
              }
            />
          }
        />
      }
    />
  );
}

// ---- the frame -------------------------------------------------------------------------------

/** A window the frame has up; `render` is handed what closes it. */
interface MODAL {
  key: number;
  render: (aClose: () => void) => ReactNode;
}

/** One of the frame's dialogs over the object it edits. */
function frameDialog(
  aDialog: SIMULATOR_DIALOG,
  aArg: unknown,
  aEnd: (aResult: number) => void,
): ReactNode {
  const ends = { onOk: () => aEnd(wxID_OK), onCancel: () => aEnd(wxID_CANCEL) };

  switch (aDialog) {
    case 'DIALOG_SIM_COMMAND':
      return <DialogSimCommand dlg={aArg as DIALOG_SIM_COMMAND} {...ends} />;
    case 'DIALOG_SIM_FORMAT_VALUE':
      return <DialogSimFormatValue format={aArg as SPICE_VALUE_FORMAT} {...ends} />;
    case 'DIALOG_USER_DEFINED_SIGNALS':
      return <DialogUserDefinedSignals arg={aArg as USER_DEFINED_SIGNALS_ARG} {...ends} />;
    case 'NETLIST_VIEW_DIALOG':
      return <NetlistViewDialog arg={aArg as NETLIST_VIEW_DIALOG_ARG} onClose={ends.onOk} />;
  }
}

/** An action's static name, which is its id on a toolbar and in the bitmap table. */
const ACTION_IDS: ReadonlyMap<TOOL_ACTION, string> = new Map(
  [ACTIONS, SCH_ACTIONS].flatMap((table) =>
    Object.entries(table as unknown as Record<string, TOOL_ACTION>).map(
      ([id, action]) => [action, id] as const,
    ),
  ),
);

const idOf = (aAction: TOOL_ACTION): string => ACTION_IDS.get(aAction) ?? '';

export interface SimulatorFrameProps {
  app: SIMULATOR_FRAME_APP;
  kiway: KIWAY;
  /** `Kiway().Player( FRAME_SCH )`: the schematic it simulates. */
  schematicFrame: SCH_EDIT_FRAME;
  /** The open project's folder, e.g. `/MyBoard`. */
  projectDir: string | null;
  /** The frame, for the window's own close button; null when it is gone. */
  onFrame?: (aFrame: SIMULATOR_FRAME | null) => void;
  /** `Destroy()` */
  onClose: () => void;
  /** The home link: back to the project manager. */
  onExitToHome?: () => void;
}

export function SimulatorFrame({
  app,
  kiway,
  schematicFrame,
  projectDir,
  onFrame,
  onClose,
  onExitToHome,
}: SimulatorFrameProps): JSX.Element {
  const [, repaint] = useReducer((n: number) => n + 1, 0);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [modals, setModals] = useState<readonly MODAL[]>([]);
  const nextKey = useRef(0);
  const closeRef = useRef(onClose);

  closeRef.current = onClose;

  /** `ShowModal()`: \a aRender's window, until it ends with an answer. */
  function showModal<T>(aRender: (aEnd: (aResult: T) => void) => ReactNode): Promise<T> {
    return new Promise((resolve) => {
      const key = nextKey.current++;

      setModals((all) => [
        ...all,
        {
          key,
          render: (close) =>
            aRender((result) => {
              close();
              resolve(result);
            }),
        },
      ]);
    });
  }

  const [frame] = useState(
    () =>
      new SIMULATOR_FRAME(schematicFrame, {
        setTitle,
        destroy: () => closeRef.current(),
        setBusy,
        showModal: (aDialog, aArg) => showModal<number>((end) => frameDialog(aDialog, aArg, end)),
        textEntry: (aMessage, aCaption, aValue) =>
          showModal<string | null>((end) => (
            <WxTextEntryDialog
              caption={aCaption}
              message={aMessage}
              value={aValue}
              onCancel={() => end(null)}
              onConfirm={end}
            />
          )),
        fileDialog: (aTitle, aDefaultDir, aDefaultFile, aWildcard: ChooserFilter, aStyle) =>
          showModal<string | null>((end) =>
            aStyle & wxFD_SAVE ? (
              <WxSaveFileDialog
                title={aTitle}
                initialName={aDefaultFile}
                filters={[aWildcard]}
                initialPath={aDefaultDir}
                projectDir={projectDir}
                onDone={end}
              />
            ) : (
              <WxFileDialog
                title={aTitle}
                filters={[aWildcard]}
                initialPath={aDefaultDir}
                projectDir={projectDir}
                onDone={(file) => end(file ? wxFileDialogGetPath(file) : null)}
              />
            ),
          ),
        unsavedChanges: (aMessage) =>
          showModal<UnsavedChangesResult>((end) => (
            <UnsavedChangesDialog message={aMessage} onResult={end} />
          )),
        screenshot: mpWindowScreenshot,
        download: downloadBlob,
      }),
  );
  const ui = frame.GetUI();
  const infoBar = useFrameInfobar(frame);

  const frameSink = useRef(onFrame);
  frameSink.current = onFrame;

  // The window's life is the frame's: the constructor's second half, and Destroy().
  const started = useRef<Promise<void> | null>(null);
  const closing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    // StrictMode takes every effect back once and runs it again: the frame has not gone
    clearTimeout(closing.current);
    frameSink.current?.(frame);
    started.current ??= frame.Start().finally(repaint);

    return () => {
      frameSink.current?.(null);
      closing.current = setTimeout(() => {
        // Taken off the page with its schematic: there is no window left to ask from, or to close
        closeRef.current = () => {};
        void frame.Close(true);
      });
    };
  }, [frame]);

  // KIWAY::Player() stores the frame. The program may make its KIWAY anew while the frame lives.
  useEffect(() => {
    frame.SetKiway(kiway);
    kiway.SetPlayerFrame(FRAME_T.FRAME_SIMULATOR, frame);

    return () => {
      kiway.PlayerDidClose(FRAME_T.FRAME_SIMULATOR, frame);
      frame.SetKiway(null);
    };
  }, [kiway, frame]);

  useEffect(() => {
    frame.SetPreferencesPresenter(() =>
      setModals((all) => [
        ...all,
        {
          key: nextKey.current++,
          render: (close) => app.PreferencesDialog({ onClose: close }),
        },
      ]),
    );
    frame.SetAboutPresenter((aTitle) =>
      setModals((all) => [
        ...all,
        {
          key: nextKey.current++,
          render: (close) => <ShowAboutDialog title={aTitle} onClose={close} />,
        },
      ]),
    );

    return () => {
      frame.SetPreferencesPresenter(null);
      frame.SetAboutPresenter(null);
    };
  }, [frame, app]);

  // `KIWAY::CommonSettingsChanged`, after a Preferences OK
  const settingsVersion = app.useSettingsVersion();
  // biome-ignore lint/correctness/useExhaustiveDependencies: the version is the trigger; the frame reads the settings
  useEffect(() => {
    frame.CommonSettingsChanged();
  }, [frame, settingsVersion]);

  // `GetWindowSize()` for SaveWindowSettings
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    let size: { x: number; y: number } | null = null;

    frame.SetWindowSizeSource(() => size);
    if (!root || typeof ResizeObserver === 'undefined') return;

    const ro = new ResizeObserver(() => {
      if (root.offsetWidth > 0 && root.offsetHeight > 0)
        size = { x: root.offsetWidth, y: root.offsetHeight };
    });

    ro.observe(root);
    return () => {
      ro.disconnect();
      frame.SetWindowSizeSource(null);
    };
  }, [frame]);

  // wxEVT_UPDATE_UI: asked again at idle, which here is after the events that can change an answer
  useEffect(() => ui.OnUpdateUI());

  // Upstream the constructor is over before a command can reach the frame; here one may come while
  // the simulator still loads, and waits for it.
  const run = (aAction: TOOL_ACTION): void => {
    void started.current?.then(() => {
      frame.GetToolManager()?.RunAction(aAction);
      repaint();
    });
  };
  const update = (aAction: TOOL_ACTION): wxUpdateUIEvent => {
    const event = new wxUpdateUIEvent(aAction.GetUIId());

    frame.ProcessUpdateUI(event);
    return event;
  };

  const [language, setLanguage] = app.useLanguage();

  const menuItem = (aEntry: SIMULATOR_BAR_ENTRY): MenuItem => {
    if (aEntry === 'sep') return { sep: true };

    const state = update(aEntry);
    const key = aEntry.GetHotKey();

    return {
      label: aEntry.GetMenuLabel(),
      icon: idOf(aEntry),
      disabled: !state.GetEnabled(),
      ...(key ? { shortcut: browserSafeKey(KeyNameFromKeyCode(key)) } : {}),
      ...(SIMULATOR_CHECK_ACTIONS.has(aEntry) ? { checked: state.GetChecked() } : {}),
      action: () => run(aEntry),
    };
  };

  const menus: Menu[] = [
    ...SIMULATOR_MENUS.map(({ label, entries }, i) => ({
      label: _(label),
      items: [
        ...entries.map(menuItem),
        ...(i === 0 ? [addClose(_('Simulator'), () => void frame.Close())] : []),
        ...(i === SIMULATOR_MENUS.length - 1
          ? [{ sep: true }, setLanguageMenuItem({ current: language, onSelect: setLanguage })]
          : []),
      ],
    })),
    standardHelpMenu({ RunAction: run }),
  ];

  useMenuHotkeys(menus, SIMULATOR_VIEW);
  useDocumentTitle(SIMULATOR_VIEW, title);

  const toolbar: ToolEntry[] = SIMULATOR_TOOLBAR.map((entry) =>
    entry === 'sep'
      ? 'sep'
      : { id: idOf(entry), icon: idOf(entry), title: entry.GetButtonTooltip() },
  );
  const disabled = new Set(
    SIMULATOR_TOOLBAR.filter(
      (entry): entry is TOOL_ACTION => entry !== 'sep' && !update(entry).GetEnabled(),
    ).map(idOf),
  );

  return (
    <div
      ref={rootRef}
      className={`ze-app${busy ? ' ze-busy' : ''}`}
      data-testid="simulator-frame"
      onPointerUp={repaint}
      onKeyUp={repaint}
    >
      <MenuBar menus={menus} leftSlot={app.HomeLink({ onClick: onExitToHome })} title={title} />
      {infoBar}
      <Toolbar
        entries={toolbar}
        orientation="horizontal"
        disabledIds={disabled}
        onActivate={(id) => {
          const action = SIMULATOR_TOOLBAR.find((entry) => entry !== 'sep' && idOf(entry) === id);

          if (action && action !== 'sep') run(action);
        }}
      />
      <SimulatorFrameUiBase ui={ui} />
      {modals.map((modal) => (
        <div key={modal.key}>
          {modal.render(() => setModals((all) => all.filter((m) => m !== modal)))}
        </div>
      ))}
    </div>
  );
}
