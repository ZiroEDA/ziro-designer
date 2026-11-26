// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The transitional record -> live bridge (eeschema/sch_record_bridge.ts, stage S1a):
 * the window's records opened through OpenProjectFiles must be the live model KiCad's own
 * files give, and the mirror rebuilds only when a record changed.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PGM_BASE, SETTINGS_MANAGER, SetPgm } from '@ziroeda/common/pgm_base.js';
import { KICAD_T } from '@ziroeda/core/typeinfo.js';
import type { SCH_ITEM } from '@ziroeda/eeschema/sch_item.js';
import { SCH_SCREENS, type SCH_SCREEN } from '@ziroeda/eeschema/sch_screen.js';
import { SCH_EDIT_FRAME, type SCH_EDIT_FRAME_HOOKS } from '@ziroeda/eeschema/sch_edit_frame.js';
import { SCH_IO_KICAD_SEXPR } from '@ziroeda/eeschema/sch_io/kicad_sexpr/sch_io_kicad_sexpr.js';
import { readSchematic } from '@ziroeda/eeschema/sch_io/sexpr/read-schematic.js';
import {
  LIVE_SCHEMATIC_MIRROR,
  openRecordsLive,
  recordProjectLocation,
  type RecordProject,
} from '@ziroeda/eeschema/sch_record_bridge.js';
import {
  LIBRARY_TABLE,
  LIBRARY_TABLE_SCOPE,
  LIBRARY_TABLE_TYPE,
} from '@ziroeda/common/libraries/library_table.js';
import { Pgm } from '@ziroeda/common/pgm_base.js';
import { ERC_TESTER } from '@ziroeda/eeschema/erc/erc.js';
import { SymbolLibAdapter } from '@ziroeda/eeschema/project_sch.js';
import type { SCH_MARKER } from '@ziroeda/eeschema/sch_marker.js';
import { MEMORY_FILESYSTEM, wxMountFileSystem } from '@ziroeda/wx/filefn.js';
import type { Schematic } from '@ziroeda/eeschema/types.js';
import { getPageSettings, setPageSettingsCommand } from '@ziroeda/eeschema';
import { parse } from '@ziroeda/sexpr/index.js';
import { SCH_ACTIONS } from '@ziroeda/eeschema/tools/sch_actions.js';
import { SCH_NAVIGATE_TOOL } from '@ziroeda/eeschema/tools/sch_navigate_tool.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { schFrame, schToolHarness } from './support/sch_tool_harness.js';

const ORACLE = resolve(
  __dirname,
  '../../data/eeschema/sexpr_oracle/eeschema/netlist_oracle/complex_hierarchy',
);
const SHEETS = ['complex_hierarchy.kicad_sch', 'ampli_ht.kicad_sch'];
const DIR = '/complex_hierarchy';

const hooks: SCH_EDIT_FRAME_HOOKS = {
  crossProbingSettings: () => ({}) as ReturnType<SCH_EDIT_FRAME_HOOKS['crossProbingSettings']>,
  saveProject: () => true,
  getNetlist: () => null,
};

beforeEach(() => SetPgm(new PGM_BASE(null, new SETTINGS_MANAGER())));
afterEach(() => SetPgm(null));

const pass1 = (name: string) => readFileSync(join(ORACLE, `${name}.pass1`), 'utf8');
const records = (): RecordProject => ({
  dir: DIR,
  root: SHEETS[0]!,
  docs: new Map(SHEETS.map((n) => [n, readSchematic(parse(pass1(n)))] as const)),
  files: [],
});
const saved = (frame: SCH_EDIT_FRAME) =>
  new SCH_IO_KICAD_SEXPR('eeschema').SaveSchematicFile(
    frame.Schematic().GetTopLevelSheet()!,
    frame.Schematic(),
  );

describe('the record -> live bridge', () => {
  it('has the fixture', () => {
    expect(SHEETS.every((n) => existsSync(join(ORACLE, `${n}.pass1`)))).toBe(true);
  });

  it("opens the window's records as the same live model KiCad's files give", () => {
    const direct = new SCH_EDIT_FRAME(hooks);
    direct.OpenProjectFiles([`${DIR}/${SHEETS[0]}`], 0, (p) => {
      const n = SHEETS.find((s) => p === `${DIR}/${s}`);
      return n ? pass1(n) : null;
    });
    const viaRecords = new SCH_EDIT_FRAME(hooks);
    expect(openRecordsLive(viaRecords, records())).not.toBeNull();
    expect(saved(viaRecords)).toBe(saved(direct));
    // ...the whole hierarchy, not only the root sheet.
    expect(viaRecords.Schematic().Hierarchy().length).toBe(direct.Schematic().Hierarchy().length);
  });

  it('rebuilds only when a sheet record changed, and then shows the change', () => {
    const frame = new SCH_EDIT_FRAME(hooks);
    let project = records();
    const mirror = new LIVE_SCHEMATIC_MIRROR(frame, () => project);
    const first = mirror.get();
    expect(first).not.toBeNull();
    // Identity as a boolean: a failing toBe() would print two whole SCHEMATIC graphs.
    expect(mirror.get() === first).toBe(true); // nothing changed: the same build

    // An edit makes a new record for that sheet (records are immutable), through the
    // editor's own command, as Page Settings does it.
    const root = project.docs.get(SHEETS[0]!)!;
    const title = 'Edited by the window';
    const edited: Schematic = setPageSettingsCommand({ ...getPageSettings(root), title }).apply(
      root,
    );
    project = { ...project, docs: new Map(project.docs).set(SHEETS[0]!, edited) };
    const second = mirror.get();
    expect(second === first).toBe(false);
    expect(second!.RootScreen()!.GetTitleBlock().GetTitle()).toBe(title);
  });
});

describe('the screens a live commit touched', () => {
  /** SCH_COMMIT::pushSchEdit ends in SCHEMATIC::OnItemsChanged; the mirror hears it. */
  it('names every sheet a commit reached, once', () => {
    const frame = new SCH_EDIT_FRAME(hooks);
    const mirror = new LIVE_SCHEMATIC_MIRROR(frame, () => records());
    const sch = mirror.get()!;
    const screens = new SCH_SCREENS(sch.Root());
    const all: SCH_SCREEN[] = [];
    for (let s = screens.GetFirst(); s; s = screens.GetNext()) all.push(s);
    // The root sheet holds sheets and labels, ampli_ht symbols: any item on each will do.
    const itemOf = (aScreen: SCH_SCREEN) => [...aScreen.Items()][0] as SCH_ITEM;
    const sub = all.find((s) => s.GetFileName().endsWith('ampli_ht.kicad_sch'))!;
    const root = all.find((s) => s !== sub)!;

    sch.OnItemsChanged([itemOf(sub), itemOf(root)]);
    sch.OnItemsRemoved([itemOf(sub)]);
    expect([...mirror.TakeCommittedScreens()].map((s) => s.GetFileName()).sort()).toStrictEqual(
      [root.GetFileName(), sub.GetFileName()].sort(),
    );
    // Taken: the next read starts empty.
    expect(mirror.TakeCommittedScreens().size).toBe(0);
  });

  it('stops listening to a schematic once a rebuild replaced it', () => {
    const frame = new SCH_EDIT_FRAME(hooks);
    let project = records();
    const mirror = new LIVE_SCHEMATIC_MIRROR(frame, () => project);
    const old = mirror.get()!;
    const docs = new Map(project.docs);
    docs.set(SHEETS[1]!, readSchematic(parse(pass1(SHEETS[1]!))));
    project = { ...project, docs };
    expect(mirror.get() === old).toBe(false);
    const screens = new SCH_SCREENS(old.Root());
    const symbol = [...screens.GetFirst()!.Items().OfType(KICAD_T.SCH_SYMBOL_T)][0] as SCH_ITEM;
    old.OnItemsChanged([symbol]);
    expect(mirror.TakeCommittedScreens().size).toBe(0);
  });
});

describe('a rebuild and the Back/Forward history', () => {
  /**
   * The window kept a second history of its own because a rebuild reopens the project and
   * OpenProjectFiles' ResetHistory wiped the live one - so Alt+Left (the live tool) and
   * View > Navigate Back (the window's) disagreed. In KiCad an edit never touches the history.
   */
  it('survives a record edit: Back and Forward step through the same sheets after it', () => {
    const h = schToolHarness(schFrame({}));
    let project = records();
    const mirror = new LIVE_SCHEMATIC_MIRROR(h.frame, () => project);
    const first = mirror.get();
    const mgr = h.frame.GetToolManager()!;
    const hierarchy = () => h.frame.Schematic().Hierarchy();
    const [root, a, b] = hierarchy();
    h.frame.SetCurrentSheet(root!);
    mgr.GetTool(SCH_NAVIGATE_TOOL)!.ResetHistory();

    mgr.RunAction(SCH_ACTIONS.changeSheet, a);
    mgr.RunAction(SCH_ACTIONS.changeSheet, b);
    mgr.RunAction(SCH_ACTIONS.navigateBack);
    expect(h.frame.GetCurrentSheet().equals(a!)).toBe(true);

    // A sheet record the window edited: the mirror reopens the project.
    project = {
      ...project,
      docs: new Map(project.docs).set(SHEETS[1]!, readSchematic(parse(pass1(SHEETS[1]!)))),
    };
    expect(mirror.get() !== first).toBe(true);
    // The window shows the instance it was on (showLive), without a step of its own.
    h.frame.SetCurrentSheet(hierarchy().find((p) => p.equals(a!))!);

    const at = () => hierarchy().findIndex((p) => p.equals(h.frame.GetCurrentSheet()));
    mgr.RunAction(SCH_ACTIONS.navigateBack);
    expect(at()).toBe(0);
    // The sheet shown is the new model's, not the one the rebuild threw away.
    expect(h.frame.GetCurrentSheet().Last() === hierarchy()[0]!.Last()).toBe(true);
    mgr.RunAction(SCH_ACTIONS.navigateForward);
    mgr.RunAction(SCH_ACTIONS.navigateForward);
    expect(at()).toBe(2);
  });
});

/**
 * A project whose files sit one folder down on the project's mount - every demo (`ecc83/…`
 * mounted at `/ecc83-pp`), a zip with a top folder, a repository's `hardware/`. KiCad opens a
 * project from its `.kicad_pro`'s folder and `${KIPRJMOD}` names that folder; the window had
 * opened it one folder up, so every project library read as "not found" in ERC.
 */
describe('a project one folder down (recordProjectLocation)', () => {
  const BODY = (aName: string) => `(symbol "${aName}" (pin_names (offset 0))
    (exclude_from_sim no) (in_bom yes) (on_board yes)
    (property "Reference" "R" (at 0 0 0) (effects (font (size 1.27 1.27))))
    (property "Value" "R" (at 0 -2.54 0) (effects (font (size 1.27 1.27))))
    (symbol "R_1_1" (pin passive line (at 0 3.81 270) (length 1.27) (name "~" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))))`;
  const LIB = `(kicad_symbol_lib (version 20241209) (generator "kicad_symbol_editor") ${BODY('R')})`;
  const SCH = `(kicad_sch (version 20250114) (generator "eeschema") (generator_version "10.0")
  (uuid "11111111-2222-3333-4444-555555555555") (paper "A4")
  (lib_symbols ${BODY('amp:R')})
  (symbol (lib_id "amp:R") (at 50.8 50.8 0) (unit 1) (exclude_from_sim no) (in_bom yes) (on_board yes) (dnp no)
    (uuid "00000000-0000-0000-0000-000000000010")
    (property "Reference" "R1" (at 50.8 45 0) (effects (font (size 1.27 1.27))))
    (property "Value" "R" (at 50.8 55 0) (effects (font (size 1.27 1.27))))
    (instances (project "amp" (path "/11111111-2222-3333-4444-555555555555" (reference "R1") (unit 1)))))
  (sheet_instances (path "/" (page "1"))))`;
  const TABLE = `(sym_lib_table (version 7)
  (lib (name "amp")(type "KiCad")(uri "\${KIPRJMOD}/amp.kicad_sym")(options "")(descr "")))`;
  // The page's names for the project's files, the folder the demo's bundle unpacks into first.
  const FILES = [
    { name: 'amp/amp.kicad_pro', text: '{}' },
    { name: 'amp/amp.kicad_prl', text: '{}' },
    { name: 'amp/amp_v2.kicad_pro', text: '{}' },
    { name: 'amp/amp.kicad_sch', text: SCH },
    { name: 'amp/amp.kicad_sym', text: LIB },
    { name: 'amp/sym-lib-table', text: TABLE },
    // Another project's in the same mount, not this one's.
    { name: 'other/amp.kicad_pro', text: '{"x":1}' },
  ];

  it("is the .kicad_pro's folder on the mount, with that folder's project files", () => {
    const at = recordProjectLocation('demo', FILES, 'amp');
    expect(at.dir).toBe('/demo/amp');
    expect(at.files.map((f) => f.name)).toEqual([
      'amp/amp.kicad_pro',
      'amp/amp.kicad_prl',
      'amp/amp_v2.kicad_pro',
    ]);
    // The active project picks the folder; a project at the top of its files is the mount.
    expect(recordProjectLocation('demo', FILES, 'amp_v2').dir).toBe('/demo/amp');
    const two = [
      { name: 'a/x.kicad_pro', text: '{}' },
      { name: 'b/y.kicad_pro', text: '{}' },
    ];
    expect(recordProjectLocation('m', two, 'y').dir).toBe('/m/b');
    expect(recordProjectLocation('m', two).dir).toBe('/m/a');
    expect(recordProjectLocation('m', [{ name: 'p.kicad_pro', text: '{}' }]).dir).toBe('/m');
    expect(recordProjectLocation('m', [{ name: 'a\\b\\p.kicad_pro', text: '{}' }]).dir).toBe(
      '/m/a/b',
    );
    expect(recordProjectLocation('m', []).dir).toBe('/m');
  });

  it("opens there, so ERC finds the project's own symbol library at ${KIPRJMOD}", () => {
    const fs = new MEMORY_FILESYSTEM();
    for (const f of FILES) fs.Write(f.name, new TextEncoder().encode(f.text));
    const unmount = wxMountFileSystem('/demo', fs);

    try {
      const frame = new SCH_EDIT_FRAME(hooks);
      const sch = openRecordsLive(frame, {
        ...recordProjectLocation('demo', FILES, 'amp'),
        root: 'amp.kicad_sch',
        docs: new Map([['amp.kicad_sch', readSchematic(parse(SCH))]]),
      });
      expect(sch).not.toBeNull();
      expect(frame.Prj().GetProjectFullName()).toBe('/demo/amp/amp.kicad_pro');

      // What the window's ERC preparation does: the project's table, the placed libraries loaded.
      const manager = Pgm().GetLibraryManager();
      manager.SetTable(
        LIBRARY_TABLE_TYPE.SYMBOL,
        LIBRARY_TABLE_SCOPE.PROJECT,
        LIBRARY_TABLE.FromFile(
          '/demo/amp/sym-lib-table',
          TABLE,
          LIBRARY_TABLE_SCOPE.PROJECT,
          LIBRARY_TABLE_TYPE.SYMBOL,
        ),
      );
      SymbolLibAdapter(frame.Prj()).LoadOne('amp');
      expect(manager.GetFullURI(LIBRARY_TABLE_TYPE.SYMBOL, 'amp', true)).toBe(
        '/demo/amp/amp.kicad_sym',
      );

      new ERC_TESTER(sch!).TestLibSymbolIssues();
      const messages = [...sch!.RootScreen()!.Items().OfType(KICAD_T.SCH_MARKER_T)].map((m) =>
        (m as SCH_MARKER).GetRCItem()!.GetErrorMessage(false),
      );
      expect(messages).toEqual([]);
    } finally {
      unmount();
    }
  });
});
