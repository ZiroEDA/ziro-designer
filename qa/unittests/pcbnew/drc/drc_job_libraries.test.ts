// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * DRC's library parity through the job the editor's worker runs: the window's
 * store (`FOOTPRINT_LIBRARY_STORE`, the browser's own) is snapshotted, the
 * snapshot crosses with the board text, and the worker's board answers
 * DRC_TEST_PROVIDER_LIBRARY_PARITY from it.
 *
 * What this pins: the worker's board used to have no adapter at all, the
 * provider took its "No project loaded" exit, and a board on which
 * `kicad-cli pcb drc` reports 13 lib_footprint_issues and 1
 * lib_footprint_mismatch showed none of them here.
 *
 * The ecc83 demo carries its own library (fp-lib-table + footprints.pretty),
 * and `kicad-cli pcb drc --severity-all` on it reports neither code - so the
 * clean case is KiCad's answer, and each case below changes one thing.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type DRC_JOB_FOOTPRINT_LIBRARY,
  SnapshotFootprintLibraries,
} from '@ziroeda/pcbnew/browser/drc_job_libraries.js';
import { runDrcJob, type DRC_JOB_VIOLATION } from '@ziroeda/pcbnew/browser/drc_job.js';
import { PCB_DRC_CODE } from '@ziroeda/pcbnew/drc/drc_item.js';
import {
  FOOTPRINT_LIBRARY_STORE,
  type FOOTPRINT_LIBRARY_STORE_IO,
} from '@ziroeda/pcbnew/footprint_library_adapter.js';
import { ParseBoard } from '@ziroeda/pcbnew/pcb_io/kicad_sexpr/pcb_io_kicad_sexpr.js';

const DEMO = new URL('../../../../designer/public/demos/ecc83/', import.meta.url);
const BOARD_TEXT = readFileSync(new URL('ecc83-pp.kicad_pcb', DEMO), 'utf8');
const PRO_TEXT = readFileSync(new URL('ecc83-pp.kicad_pro', DEMO), 'utf8');
const RESISTOR = 'R_Axial_DIN0207_L6.3mm_D2.5mm_P7.62mm_Horizontal';
const LIBRARY_PHASE = 'Checking board footprints against library...';

/** The demo project's library files, as the editor hands them to the store. */
function projectFiles(aEdit?: (aName: string, aText: string) => string) {
  const files = [
    { name: 'fp-lib-table', text: readFileSync(new URL('fp-lib-table', DEMO), 'utf8') },
  ];

  for (const file of readdirSync(new URL('footprints.pretty/', DEMO))) {
    const text = readFileSync(new URL(`footprints.pretty/${file}`, DEMO), 'utf8');
    const name = file.replace(/\.kicad_mod$/, '');

    files.push({ name: `footprints.pretty/${file}`, text: aEdit ? aEdit(name, text) : text });
  }

  return files;
}

/** A store whose hosted files never arrive: a fetch is the network failing. */
function storeOf(aFootprintText?: FOOTPRINT_LIBRARY_STORE_IO['footprintText']) {
  return new FOOTPRINT_LIBRARY_STORE({
    footprintText: aFootprintText ?? (() => Promise.reject(new Error('offline'))),
    flipLeftRight: () => false,
  } as FOOTPRINT_LIBRARY_STORE_IO);
}

async function runJob(aLibraries: DRC_JOB_FOOTPRINT_LIBRARY[] | null) {
  const found: DRC_JOB_VIOLATION[] = [];
  const phases: string[] = [];

  await runDrcJob(
    {
      boardText: BOARD_TEXT,
      boardPath: '/ecc83-pp/ecc83-pp.kicad_pcb',
      boardUuid: '0b0a0d00-0000-4000-8000-000000000002',
      projectText: PRO_TEXT,
      rulesText: null,
      rulesPath: '/ecc83-pp/ecc83-pp.kicad_dru',
      netlistText: null,
      footprintLibraries: aLibraries,
      units: 'mm',
      reportAllTrackErrors: false,
      testFootprints: false,
    },
    {
      onPhase: (aPhase) => phases.push(aPhase),
      onProgress: () => {},
      onViolation: (aViolation) => found.push(aViolation),
    },
  );

  const messages = (aCode: number): string[] =>
    found.filter((v) => v.errorCode === aCode).map((v) => v.errorMessage);

  return {
    ranLibraryTests: phases.includes(LIBRARY_PHASE),
    issues: messages(PCB_DRC_CODE.DRCE_LIB_FOOTPRINT_ISSUES),
    mismatches: messages(PCB_DRC_CODE.DRCE_LIB_FOOTPRINT_MISMATCH),
  };
}

async function snapshot(aStore: FOOTPRINT_LIBRARY_STORE) {
  return SnapshotFootprintLibraries(ParseBoard(BOARD_TEXT), aStore);
}

describe('DRC job library parity, from the window store to the worker', () => {
  it('runs, and matches kicad-cli: every footprint is its library copy', async () => {
    const store = storeOf();
    store.SetProjectLibraries(projectFiles());

    const result = await runJob(await snapshot(store));

    expect(result.ranLibraryTests).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.mismatches).toEqual([]);
  });

  it('a library edit reaches the worker: a mismatch for every instance', async () => {
    const store = storeOf();
    let edited = false;

    store.SetProjectLibraries(
      projectFiles((name, text) => {
        if (name !== RESISTOR) return text;
        edited = true;
        // Widen the first pad's drill.
        return text.replace(/\(drill ([0-9.]+)\)/, (_m, d: string) => `(drill ${Number(d) + 0.2})`);
      }),
    );
    expect(edited).toBe(true);

    const result = await runJob(await snapshot(store));

    expect(result.issues).toEqual([]);
    // Four resistors on the board share that footprint.
    expect(result.mismatches).toEqual(
      new Array(4).fill(`Footprint '${RESISTOR}' does not match copy in library 'Footprints'`),
    );
  });

  it('a nickname no table lists is an issue for each of its footprints', async () => {
    // The hosted set, without the project's table: the store is not empty, so the tests run.
    const store = storeOf();
    store.AddGlobalLibrary('Resistor_THT', [RESISTOR]);

    const result = await runJob(await snapshot(store));

    expect(result.mismatches).toEqual([]);
    expect(result.issues).toEqual(
      new Array(15).fill(
        `The current configuration does not include the footprint library 'Footprints'`,
      ),
    );
  });

  it('a library file that cannot be read is "not found", as an IO_ERROR is upstream', async () => {
    // Listed (index names it) but every fetch fails.
    const store = storeOf();
    store.AddGlobalLibrary('Footprints', [RESISTOR]);

    const result = await runJob(await snapshot(store));

    expect(result.mismatches).toEqual([]);
    expect(result.issues).toContain(`Footprint '${RESISTOR}' not found in library 'Footprints'`);
    expect(result.issues.length).toBe(15);
  });

  it('a source whose fetch rejects costs that footprint, not the whole run', async () => {
    // The store turns its own fetch errors into null; a source that throws instead must not
    // take the snapshot - and with it the DRC run - down.
    const store = storeOf();
    store.SetProjectLibraries(projectFiles());
    const source = {
      GetRow: (n: string) => store.GetRow(n),
      HasLibrary: (n: string, c?: boolean) => store.HasLibrary(n, c),
      IsLibraryLoaded: (n: string) => store.IsLibraryLoaded(n),
      GetFullURI: (r: Parameters<typeof store.GetFullURI>[0], s?: boolean) =>
        store.GetFullURI(r, s),
      GetLibraryNames: () => store.GetLibraryNames(),
      FootprintText: (n: string, f: string) =>
        f === RESISTOR ? Promise.reject(new Error('reset')) : store.FootprintText(n, f),
    };

    const result = await runJob(await SnapshotFootprintLibraries(ParseBoard(BOARD_TEXT), source));

    expect(result.mismatches).toEqual([]);
    expect(result.issues).toEqual(
      new Array(4).fill(`Footprint '${RESISTOR}' not found in library 'Footprints'`),
    );
  });

  it('a store that lists nothing (its index never arrived) skips the tests', async () => {
    expect(await snapshot(storeOf())).toBeNull();

    const result = await runJob(null);

    expect(result.ranLibraryTests).toBe(false);
    expect(result.issues).toEqual([]);
  });
});
