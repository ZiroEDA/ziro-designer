// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The libraries of the teams the signed-in user is on, where the editors reach them.
 *
 * Each team's library record (cloud/team_libraries.ts) is mounted as the account's own folders
 * are (user_symbols_mount.ts), at `/Teams/<team>`: `/Teams/Lab/Symbols/Power.kicad_sym`,
 * `/Teams/Lab/Footprints/Power.pretty`, `/Teams/Lab/Design Blocks/Power.kicad_blocks`. Beside them
 * sit three nested tables, `/Teams/sym-lib-table` and its footprint and design block siblings,
 * naming every library of every team as `<team>/<library>`. The user's own global table reaches
 * them through one row, `Teams`, of type Table - as it reaches KiCad's stock libraries through its
 * `KiCad` row - added once, the first time the user is on a team that has a library.
 *
 * Nothing else changes in the user's tables, and nothing is made: a table that does not exist yet
 * (the editor's loader makes it, `CreateGlobalTable`) gets the row when it is written. The nested
 * tables are always mounted, empty when signed out, so the row never names a missing file.
 *
 * A viewer of a team gets its library read-only, as KiCad treats a library file it cannot write.
 */
import { LIBRARY_MANAGER } from '@ziroeda/common/libraries/library_manager.js';
import {
  LIBRARY_TABLE,
  LIBRARY_TABLE_ROW,
  LIBRARY_TABLE_SCOPE,
  LIBRARY_TABLE_TYPE,
} from '@ziroeda/common/libraries/library_table.js';
import { PgmOrNull } from '@ziroeda/common/pgm_base.js';
import { MEMORY_FILESYSTEM, wxMountFileSystem } from '@ziroeda/wx/filefn.js';
import { _ } from '@ziroeda/wx/translation.js';
import { cloudBackend } from '../cloud/cloudStore.js';
import { pushProject } from '../cloud/sync.js';
import { type TeamRef, teamLibraryHere } from '../cloud/team_libraries.js';
import {
  exportManifest,
  listProjectFiles,
  listTeamLibraries,
  readProjectFile,
  updateProjectFiles,
} from '../home/projectStore.js';
import type { USER_LIBRARY_TABLE_SETTINGS } from '../prefs/user_library_tables.js';
import { USER_DIRS } from './chooser_places.js';

export const TEAMS_DIR = '/Teams';

type TableType =
  | LIBRARY_TABLE_TYPE.SYMBOL
  | LIBRARY_TABLE_TYPE.FOOTPRINT
  | LIBRARY_TABLE_TYPE.DESIGN_BLOCK;

/** A folder of the account's, as a path inside a team's library: `Symbols`, not `/Symbols`. */
const inLibrary = (aDir: string): string => aDir.replace(/^\/+/, '');

/** The table kinds, the folder of a team's library each one's libraries are in, and what they are. */
const KINDS: { type: TableType; folder: string; lib: RegExp }[] = [
  {
    type: LIBRARY_TABLE_TYPE.SYMBOL,
    folder: inLibrary(USER_DIRS.symbols),
    lib: /\.kicad_sym(dir)?$/i,
  },
  {
    type: LIBRARY_TABLE_TYPE.FOOTPRINT,
    folder: inLibrary(USER_DIRS.footprints),
    lib: /\.pretty$/i,
  },
  {
    type: LIBRARY_TABLE_TYPE.DESIGN_BLOCK,
    folder: inLibrary(USER_DIRS.designBlocks),
    lib: /\.kicad_blocks$/i,
  },
];

/** The nested table of \a aType, as the user's `Teams` row names it. */
export const teamsTableUri = (aType: LIBRARY_TABLE_TYPE): string =>
  `${TEAMS_DIR}/${LIBRARY_MANAGER.TableFileName(aType)}`;

/**
 * A team's folder name: its name, without what a path or a library nickname cannot hold (`/`,
 * and LIB_ID's illegal `:` and `\`), told apart from another team of the same name.
 */
export function teamDirName(aName: string, aTaken: Set<string>): string {
  const base = aName.replace(/[/\\:]/g, '-').trim() || _('Team');
  let name = base;
  for (let n = 2; aTaken.has(name); n++) name = `${base} (${n})`;
  aTaken.add(name);
  return name;
}

/** One mounted team library: where, and the libraries in it by top-level entry. */
export interface MountedTeam {
  dir: string;
  name: string;
  /** Every path in the record, relative to its folder: `Symbols/Power.kicad_sym`, ... */
  paths: string[];
}

/** The text of the nested table of \a aType naming every library of \a aTeams. */
export function teamsTableText(aType: LIBRARY_TABLE_TYPE, aTeams: MountedTeam[]): string {
  const kind = KINDS.find((k) => k.type === aType)!;
  const table = LIBRARY_TABLE.Empty(LIBRARY_TABLE_SCOPE.GLOBAL, aType);

  for (const t of aTeams) {
    const tops = new Set<string>();

    for (const p of t.paths) {
      if (!p.startsWith(`${kind.folder}/`)) continue;
      const top = p.slice(kind.folder.length + 1).split('/')[0]!;
      if (kind.lib.test(top)) tops.add(top);
    }

    for (const top of [...tops].sort()) {
      const row = table.InsertRow();
      row.SetNickname(`${t.dir}/${top.replace(kind.lib, '')}`);
      row.SetType('KiCad');
      row.SetURI(`${TEAMS_DIR}/${t.dir}/${kind.folder}/${top}`);
      row.SetDescription(t.name);
    }
  }

  return table.FormatForSave();
}

/**
 * The user's global table of \a aType, text \a aText, with its `Teams` row: null when it needs
 * none - it has a row naming the nested table already, enabled, disabled or hidden by the user -
 * or when there is no table yet, which the editor's loader makes (`CreateGlobalTable`) and whose
 * text then comes back here.
 */
export function withTeamsRow(aType: LIBRARY_TABLE_TYPE, aText: string): string | null {
  if (aText.trim() === '') return null;

  const table = LIBRARY_TABLE.FromFile(
    LIBRARY_MANAGER.DefaultGlobalTablePath(aType),
    aText,
    LIBRARY_TABLE_SCOPE.GLOBAL,
  );
  const uri = teamsTableUri(aType);

  if (!table.IsOk() || table.Rows().some((r) => r.URI() === uri)) return null;

  const names = new Set(table.Rows().map((r) => r.Nickname()));
  let nickname = 'Teams';
  for (let n = 2; names.has(nickname); n++) nickname = `Teams ${n}`;

  const row = table.InsertRow();
  row.SetType(LIBRARY_TABLE_ROW.TABLE_TYPE_NAME);
  row.SetNickname(nickname);
  row.SetDescription(_('Libraries of your teams'));
  row.SetURI(uri);

  return table.FormatForSave();
}

/**
 * Each table's text in the settings, which the account syncs and `mountUserLibraryTables` mirrors
 * into the file the program reads - synchronously, in the settings' own listener, so the file is
 * current by the time a change to the slice returns.
 */
const SLICES: Record<
  TableType,
  {
    get(s: USER_LIBRARY_TABLE_SETTINGS): string;
    set(s: USER_LIBRARY_TABLE_SETTINGS, t: string): void;
  }
> = {
  [LIBRARY_TABLE_TYPE.SYMBOL]: { get: (s) => s.symLibTable, set: (s, t) => s.setSymLibTable(t) },
  [LIBRARY_TABLE_TYPE.FOOTPRINT]: { get: (s) => s.fpLibTable, set: (s, t) => s.setFpLibTable(t) },
  [LIBRARY_TABLE_TYPE.DESIGN_BLOCK]: {
    get: (s) => s.designBlockLibTable,
    set: (s, t) => s.setDesignBlockLibTable(t),
  },
};

/** The program's tables of \a aType read again, when they have been read at all. */
function reloadGlobal(aType: LIBRARY_TABLE_TYPE): void {
  const manager = PgmOrNull()?.GetLibraryManager();

  // Not read yet: the editor's loader reads them, with the row and the nested table in.
  if (!manager?.Table(aType, LIBRARY_TABLE_SCOPE.GLOBAL)) return;

  manager.LoadGlobalTables([aType]);
  manager.Adapter(aType)?.AsyncLoad();
}

const role = (r: string): TeamRef['role'] =>
  r === 'owner' ? 'owner' : r === 'viewer' ? 'viewer' : 'editor';

/** How long a team library's writes wait for more before they go up together. */
const PUSH_DELAY_MS = 2000;

/**
 * Mount the nested tables, then - signed in - each team's library, and chain the tables into
 * the user's own when there is any.
 *
 * @return the unmount.
 */
export async function mountTeamLibraries(
  aSettings: USER_LIBRARY_TABLE_SETTINGS,
  aUserId: string | null,
): Promise<() => void> {
  const tables = new MEMORY_FILESYSTEM();
  tables.ReadOnly = true;
  const unmounts: (() => void)[] = [];
  const mounted: MountedTeam[] = [];

  const writeTables = (): void => {
    for (const k of KINDS)
      tables.Write(
        LIBRARY_MANAGER.TableFileName(k.type),
        new TextEncoder().encode(teamsTableText(k.type, mounted)),
      );
    for (const t of mounted) tables.Mkdir(t.dir);
  };

  writeTables();
  unmounts.push(wxMountFileSystem(TEAMS_DIR, tables));

  const be = cloudBackend();

  /** The libraries to mount: each team's, from the cloud; offline, the ones on this device. */
  const libraries: { id: string; name: string; role: TeamRef['role'] }[] = [];

  if (aUserId && be?.listTeams && be.teamLibrary) {
    const teams = await be.listTeams().catch((e: unknown) => {
      console.warn('Teams not listed; the team libraries on this device are mounted:', e);
      return null;
    });

    for (const t of teams ?? []) {
      const me = t.people.find((p) => p.user_id === aUserId)?.role ?? 'viewer';
      const ref: TeamRef = { id: t.id, name: t.name, role: role(me) };
      const id = await teamLibraryHere(aUserId, ref, false).catch((e: unknown) => {
        console.warn(`The library of team ${t.id} is not on this device:`, e);
        return null;
      });

      if (id) libraries.push({ id, name: t.name, role: ref.role });
    }

    // Offline, or the server unreachable: what this device has, under the name its record was
    // made with (the team's) and the role it came down with - its owner's own record has none.
    if (!teams)
      for (const l of await listTeamLibraries()) {
        const m = await exportManifest(l.id);
        if (m) libraries.push({ id: l.id, name: m.name, role: m.cloudRole ?? 'owner' });
      }
  }

  if (aUserId) {
    const taken = new Set<string>();

    for (const t of libraries) {
      const { id } = t;
      const dir = teamDirName(t.name, taken);
      const fs = new MEMORY_FILESYSTEM();
      const files = (await listProjectFiles(id)) ?? [];

      for (const f of files) {
        const bytes = await readProjectFile(id, f.name);
        if (bytes) fs.Write(f.name, bytes);
      }

      // Read-only for a viewer, as KiCad treats a library file it cannot write; otherwise every
      // write goes back to the record, and up with the next push - one push for a burst of saves.
      fs.ReadOnly = t.role === 'viewer';

      let timer: ReturnType<typeof setTimeout> | undefined;
      const changed = new Map<string, Uint8Array>();

      fs.SetWriteListener((aRel, aData) => {
        changed.set(aRel, aData);
        clearTimeout(timer);
        timer = setTimeout(() => {
          const out = [...changed].map(([name, bytes]) => ({ name, bytes }));
          changed.clear();
          updateProjectFiles(id, out)
            .then(() => pushProject(aUserId, id, { onlyIfChanged: true }))
            .catch((e: unknown) => console.warn(`Could not save to ${t.name}'s library:`, e));
        }, PUSH_DELAY_MS);
      });

      unmounts.push(wxMountFileSystem(`${TEAMS_DIR}/${dir}`, fs));
      mounted.push({ dir, name: t.name, paths: files.map((f) => f.name) });
    }
  }

  writeTables();

  // The user's own tables reach the nested ones through their `Teams` row: given it now, and
  // again whenever a table is written without it - made by an editor's loader, or brought from
  // another device.
  let unsubscribe = (): void => {};

  if (mounted.length > 0) {
    // Read from the settings, not the file: in the settings' listener the file may not have
    // caught up with a table another device sent, and writing it back would lose that table.
    const seen = new Map<TableType, string>();
    const chain = (): void => {
      for (const k of KINDS) {
        const slice = SLICES[k.type];
        const text = slice.get(aSettings);

        if (seen.get(k.type) === text) continue;
        seen.set(k.type, text);

        const next = withTeamsRow(k.type, text);

        if (next === null) continue;
        seen.set(k.type, next);
        slice.set(aSettings, next);
        reloadGlobal(k.type);
      }
    };

    chain();
    unsubscribe = aSettings.subscribe(chain);
  }

  for (const k of KINDS) reloadGlobal(k.type);

  return () => {
    unsubscribe();
    for (const u of unmounts.reverse()) u();
  };
}
