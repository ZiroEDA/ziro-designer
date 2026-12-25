// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * Team libraries in the editors (fs/team_libraries_mount.ts): each team's library mounted at
 * `/Teams/<team>`, three nested tables naming its libraries as `<team>/<library>`, and one `Teams`
 * row in the user's own global tables reaching them, added once and never over a table the
 * account sent.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LIBRARY_TABLE,
  LIBRARY_TABLE_ROW,
  LIBRARY_TABLE_SCOPE,
  LIBRARY_TABLE_TYPE,
} from '@ziroeda/common/libraries/library_table.js';
import { setCloudBackend } from '@ziroeda/designer/src/cloud/cloudStore.js';
import {
  mountTeamLibraries,
  type MountedTeam,
  teamDirName,
  teamsTableText,
  withTeamsRow,
} from '@ziroeda/designer/src/fs/team_libraries_mount.js';
import {
  deleteProject,
  listSyncMeta,
  readProjectFile,
  saveProject,
  teamLibraryDir,
} from '@ziroeda/designer/src/home/projectStore.js';
import { wxReadFileSync, wxWriteFileSync } from '@ziroeda/wx/filefn.js';

const push = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock('@ziroeda/designer/src/cloud/sync.js', async (orig) => ({
  ...(await orig<object>()),
  pushProject: async (_user: string, id: string) => {
    push.ids.push(id);
  },
}));

const { SYMBOL, FOOTPRINT, DESIGN_BLOCK } = LIBRARY_TABLE_TYPE;
const enc = new TextEncoder();
const dec = new TextDecoder();
const ME = 'user-1';
const TEAM = '7e000000-0000-4000-8000-000000000001';

const rowsOf = (type: LIBRARY_TABLE_TYPE, text: string) =>
  LIBRARY_TABLE.FromFile('/t', text, LIBRARY_TABLE_SCOPE.GLOBAL)
    .Rows()
    .map((r) => ({ name: r.Nickname(), type: r.Type(), uri: r.URI(), off: r.Disabled() }));

/** A user table of \a type with the stock row, and \a extra rows. */
function userTable(type: LIBRARY_TABLE_TYPE, extra?: (r: LIBRARY_TABLE_ROW) => void) {
  const t = LIBRARY_TABLE.Empty(LIBRARY_TABLE_SCOPE.GLOBAL, type);
  const kicad = t.InsertRow();
  kicad.SetType(LIBRARY_TABLE_ROW.TABLE_TYPE_NAME);
  kicad.SetNickname('KiCad');
  kicad.SetURI('/stock/sym-lib-table');
  if (extra) extra(t.InsertRow());
  return t.FormatForSave();
}

describe('the names', () => {
  it('keeps what a path and a library nickname cannot hold out of a team’s folder', () => {
    const taken = new Set<string>();
    expect(teamDirName('R&D/Power: west\\2', taken)).toBe('R&D-Power- west-2');
    expect(teamDirName('Lab', taken)).toBe('Lab');
    expect(teamDirName('Lab', taken)).toBe('Lab (2)');
  });
});

describe('the nested tables', () => {
  const lab: MountedTeam = {
    dir: 'Lab',
    name: 'Lab',
    paths: [
      'Symbols/Power.kicad_sym',
      'Symbols/Big.kicad_symdir/R.kicad_sym',
      'Symbols/notes.txt',
      'Footprints/Power.pretty/R_0603.kicad_mod',
      'Footprints/loose.kicad_mod',
      'Design Blocks/Blocks.kicad_blocks/ldo.kicad_block/ldo.json',
      '3D Models/R.step',
    ],
  };

  it('names each symbol library of each team as <team>/<library>, at its path in the mount', () => {
    expect(rowsOf(SYMBOL, teamsTableText(SYMBOL, [lab]))).toEqual([
      { name: 'Lab/Big', type: 'KiCad', uri: '/Teams/Lab/Symbols/Big.kicad_symdir', off: false },
      { name: 'Lab/Power', type: 'KiCad', uri: '/Teams/Lab/Symbols/Power.kicad_sym', off: false },
    ]);
  });

  it('names footprint libraries, the .pretty folders, and design block libraries', () => {
    expect(rowsOf(FOOTPRINT, teamsTableText(FOOTPRINT, [lab]))).toEqual([
      { name: 'Lab/Power', type: 'KiCad', uri: '/Teams/Lab/Footprints/Power.pretty', off: false },
    ]);
    expect(rowsOf(DESIGN_BLOCK, teamsTableText(DESIGN_BLOCK, [lab]))).toEqual([
      {
        name: 'Lab/Blocks',
        type: 'KiCad',
        uri: '/Teams/Lab/Design Blocks/Blocks.kicad_blocks',
        off: false,
      },
    ]);
  });

  it('is a table with no rows when there are no teams', () => {
    expect(rowsOf(SYMBOL, teamsTableText(SYMBOL, []))).toEqual([]);
  });
});

describe('the Teams row in the user’s table', () => {
  it('is added after the user’s rows, as a Table row naming the nested table', () => {
    const next = withTeamsRow(
      SYMBOL,
      userTable(SYMBOL, (r) => {
        r.SetNickname('Mine');
        r.SetType('KiCad');
        r.SetURI('/Symbols/Mine.kicad_sym');
      }),
    );
    expect(rowsOf(SYMBOL, next!).map((r) => [r.name, r.type, r.uri])).toEqual([
      ['KiCad', 'Table', '/stock/sym-lib-table'],
      ['Mine', 'KiCad', '/Symbols/Mine.kicad_sym'],
      ['Teams', 'Table', '/Teams/sym-lib-table'],
    ]);
  });

  it('is added once, and a user’s turning it off stays', () => {
    const once = withTeamsRow(FOOTPRINT, userTable(FOOTPRINT))!;
    expect(withTeamsRow(FOOTPRINT, once)).toBeNull();
    const off = userTable(FOOTPRINT, (r) => {
      r.SetNickname('Our teams');
      r.SetType(LIBRARY_TABLE_ROW.TABLE_TYPE_NAME);
      r.SetURI('/Teams/fp-lib-table');
      r.SetDisabled(true);
    });
    expect(withTeamsRow(FOOTPRINT, off)).toBeNull();
  });

  it('takes another name when the user has a library called Teams', () => {
    const next = withTeamsRow(
      SYMBOL,
      userTable(SYMBOL, (r) => {
        r.SetNickname('Teams');
        r.SetType('KiCad');
        r.SetURI('/Symbols/Teams.kicad_sym');
      }),
    );
    expect(rowsOf(SYMBOL, next!).at(-1)).toMatchObject({ name: 'Teams 2', type: 'Table' });
  });

  it('is not added to a table that is not there yet', () => {
    expect(withTeamsRow(DESIGN_BLOCK, '')).toBeNull();
  });
});

describe('mounted', () => {
  let role: 'owner' | 'editor' | 'viewer' = 'editor';
  let libId = '';
  let unmount: () => void = () => {};

  /** The settings the user's tables live in, telling listeners at once, as the real ones do. */
  function settings(sym: string) {
    const listeners = new Set<() => void>();
    const s = {
      symLibTable: sym,
      fpLibTable: '',
      designBlockLibTable: '',
      sets: 0,
      setSymLibTable(t: string) {
        s.symLibTable = t;
        s.sets++;
        for (const l of listeners) l();
      },
      setFpLibTable(t: string) {
        s.fpLibTable = t;
        s.sets++;
        for (const l of listeners) l();
      },
      setDesignBlockLibTable(t: string) {
        s.designBlockLibTable = t;
        s.sets++;
        for (const l of listeners) l();
      },
      subscribe(l: () => void) {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    };
    return s;
  }

  beforeEach(async () => {
    push.ids = [];
    role = 'editor';
    libId = await saveProject(
      'Lab',
      [{ name: 'Symbols/Power.kicad_sym', bytes: enc.encode('(kicad_symbol_lib)') }],
      undefined,
      undefined,
      teamLibraryDir(TEAM),
    );
    const uid = (await listSyncMeta()).find((m) => m.id === libId)!.cloudUid!;
    setCloudBackend({
      async listTeams() {
        return [
          {
            id: TEAM,
            name: 'Lab',
            intro: '',
            owner_id: 'user-9',
            created_at: '2026-12-23T10:00:00Z',
            people: [
              { user_id: 'user-9', email: 'o@x.invalid', role: 'owner', joined_at: '' },
              { user_id: ME, email: 'm@x.invalid', role, joined_at: '' },
            ],
          },
        ];
      },
      async teamLibrary() {
        return { id: libId, uid, user_id: 'user-9' };
      },
    } as never);
  });
  afterEach(async () => {
    unmount();
    unmount = () => {};
    setCloudBackend(null);
    vi.useRealTimers();
    // Offline, every team library on the device is mounted, in the order of random ids: one left
    // by an earlier test would take the name `Lab`.
    await deleteProject(libId);
  });

  it('puts the team’s files at /Teams/<team>, and names its libraries in the nested table', async () => {
    unmount = await mountTeamLibraries(settings('') as never, ME);
    expect(dec.decode(wxReadFileSync('/Teams/Lab/Symbols/Power.kicad_sym')!)).toBe(
      '(kicad_symbol_lib)',
    );
    expect(rowsOf(SYMBOL, dec.decode(wxReadFileSync('/Teams/sym-lib-table')!))).toEqual([
      { name: 'Lab/Power', type: 'KiCad', uri: '/Teams/Lab/Symbols/Power.kicad_sym', off: false },
    ]);
  });

  it('gives the user’s table its Teams row, and a table made later gets it too', async () => {
    const s = settings(userTable(SYMBOL));
    unmount = await mountTeamLibraries(s as never, ME);
    expect(rowsOf(SYMBOL, s.symLibTable).map((r) => r.name)).toEqual(['KiCad', 'Teams']);
    expect(s.fpLibTable).toBe('');
    // The footprint editor's loader makes its table: the row follows.
    s.setFpLibTable(userTable(FOOTPRINT));
    expect(rowsOf(FOOTPRINT, s.fpLibTable).map((r) => r.name)).toEqual(['KiCad', 'Teams']);
  });

  it('adds the row to a table another device sends, keeping every row of it', async () => {
    const s = settings(userTable(SYMBOL));
    unmount = await mountTeamLibraries(s as never, ME);
    s.setSymLibTable(
      userTable(SYMBOL, (r) => {
        r.SetNickname('FromLaptop');
        r.SetType('KiCad');
        r.SetURI('/Symbols/FromLaptop.kicad_sym');
      }),
    );
    expect(rowsOf(SYMBOL, s.symLibTable).map((r) => r.name)).toEqual([
      'KiCad',
      'FromLaptop',
      'Teams',
    ]);
  });

  it('touches nobody’s table when they are on no team with a library', async () => {
    const s = settings(userTable(SYMBOL));
    setCloudBackend({ listTeams: async () => [], teamLibrary: async () => null } as never);
    unmount = await mountTeamLibraries(s as never, ME);
    expect(s.sets).toBe(0);
    expect(rowsOf(SYMBOL, dec.decode(wxReadFileSync('/Teams/sym-lib-table')!))).toEqual([]);
  });

  it('mounts the empty tables signed out, so the row never names a missing file', async () => {
    const s = settings(userTable(SYMBOL));
    unmount = await mountTeamLibraries(s as never, null);
    expect(wxReadFileSync('/Teams/fp-lib-table')).not.toBeNull();
    expect(s.sets).toBe(0);
  });

  it('saves an editor’s change back to the team’s record, and pushes it once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    unmount = await mountTeamLibraries(settings('') as never, ME);
    expect(wxWriteFileSync('/Teams/Lab/Symbols/Power.kicad_sym', enc.encode('(a)'))).toBe(true);
    expect(wxWriteFileSync('/Teams/Lab/Symbols/Power.kicad_sym', enc.encode('(b)'))).toBe(true);
    await vi.advanceTimersByTimeAsync(2500);
    await vi.waitFor(async () =>
      expect(dec.decode((await readProjectFile(libId, 'Symbols/Power.kicad_sym'))!)).toBe('(b)'),
    );
    await vi.waitFor(() => expect(push.ids).toEqual([libId]));
  });

  it('mounts the team libraries on this device when the teams cannot be listed', async () => {
    setCloudBackend({
      async listTeams() {
        throw new Error('offline');
      },
      teamLibrary: async () => null,
    } as never);
    const s = settings(userTable(SYMBOL));
    unmount = await mountTeamLibraries(s as never, ME);
    // Under the name its record was made with, the team's, and writable: it is the user's own.
    expect(dec.decode(wxReadFileSync('/Teams/Lab/Symbols/Power.kicad_sym')!)).toBe(
      '(kicad_symbol_lib)',
    );
    expect(wxWriteFileSync('/Teams/Lab/Symbols/Power.kicad_sym', enc.encode('(c)'))).toBe(true);
    expect(rowsOf(SYMBOL, s.symLibTable).map((r) => r.name)).toEqual(['KiCad', 'Teams']);
  });

  it('is read-only for a viewer of the team', async () => {
    role = 'viewer';
    unmount = await mountTeamLibraries(settings('') as never, ME);
    expect(wxWriteFileSync('/Teams/Lab/Symbols/Power.kicad_sym', enc.encode('(x)'))).toBe(false);
    expect(dec.decode(wxReadFileSync('/Teams/Lab/Symbols/Power.kicad_sym')!)).toBe(
      '(kicad_symbol_lib)',
    );
  });
});
