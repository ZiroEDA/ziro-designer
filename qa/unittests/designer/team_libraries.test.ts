// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * Team libraries (20261223200000_team_libraries.sql, cloud/team_libraries.ts): a team's parts live
 * in one record laid out as the account's library folders are, which stays out of every project
 * list; Batch Transfer moves parts from the account's library into it, the team's copy first and
 * checked, so a part never leaves the account unless the team's library has it.
 *
 * The push is replaced by a recorder here (the database's side is the migration's dry run), which
 * is also how a push that met somebody else's change - the sync then takes the cloud's copy,
 * without failing - is staged.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cloudOnlyFrom } from '@ziroeda/designer/src/cloud/catalog.js';
import { setCloudBackend } from '@ziroeda/designer/src/cloud/cloudStore.js';
import {
  ensureUserDir,
  importProject,
  listProjectFiles,
  listProjects,
  listSyncMeta,
  listTeamLibraries,
  markSynced,
  readProjectFile,
  saveProject,
  setTeamLibraryMarker,
  teamLibraryDir,
  updateProjectFiles,
} from '@ziroeda/designer/src/home/projectStore.js';
import { handleRequest } from '@ziroeda/designer/src/workspace_bridge/handlers.js';
import { type PartFolder, partMove } from '@ziroeda/designer/src/workspace_bridge/parts.js';

const push = vi.hoisted(() => ({
  ids: [] as string[],
  /** The records brought down again from the cloud. */
  pulls: [] as string[],
  /** Run for a push, before it is recorded: what somebody else's change would do to the record. */
  meddle: null as null | ((id: string) => Promise<void>),
}));
vi.mock('@ziroeda/designer/src/cloud/sync.js', async (orig) => ({
  ...(await orig<object>()),
  pushProject: async (_user: string, id: string) => {
    if (push.meddle) await push.meddle(id);
    push.ids.push(id);
  },
  pullProjectNow: async (_user: string, p: { localId: string }) => {
    push.pulls.push(p.localId);
  },
}));

const enc = new TextEncoder();
const dec = new TextDecoder();
const ME = 'user-1';
const OWNER = 'user-9';
const TEAM = '7e000000-0000-4000-8000-000000000001';
const ctx = { session: () => ({ signedIn: true, user: { id: ME } }) } as never;

const HEAD = '(kicad_symbol_lib (version 20241209) (generator "kicad_symbol_editor")\n';
const sym = (name: string, extra = ''): string =>
  `(symbol "${name}"${extra} (property "Reference" "U" (at 0 0 0)))`;
const lib = (...symbols: string[]): string =>
  `${HEAD}${symbols.map((s) => `\t${s}\n`).join('')})\n`;

/** A folder as partMove reads it, from names and texts. */
function folder(files: Record<string, string>): PartFolder {
  return {
    files: Object.entries(files).map(([name, t]) => ({ name, size: t.length, modified: 1 })),
    text: async (n) => files[n] ?? null,
    bytes: async (n) => (files[n] === undefined ? null : enc.encode(files[n])),
  };
}
const textOf = (r: { to: { name: string; bytes: Uint8Array }[] }, name: string): string | null => {
  const f = r.to.find((x) => x.name === name);
  return f ? dec.decode(f.bytes) : null;
};

describe('moving parts into another library', () => {
  it('makes the library there, under this one’s header, and takes the symbol out here', async () => {
    const r = await partMove(
      'symbols',
      [{ lib: 'Mine.kicad_sym', name: 'R' }],
      folder({ 'Mine.kicad_sym': lib(sym('R'), sym('C')) }),
      folder({}),
    );
    expect(textOf(r, 'Mine.kicad_sym')).toBe(lib(sym('R')));
    expect(dec.decode(r.from.write[0]!.bytes)).toBe(lib(sym('C')));
    expect(r.from.remove).toEqual([]);
  });

  it('adds to the library there after its symbols, keeping every byte it had', async () => {
    const there = lib(sym('X'));
    const r = await partMove(
      'symbols',
      [{ lib: 'Mine.kicad_sym', name: 'R' }],
      folder({ 'Mine.kicad_sym': lib(sym('R'), sym('C')) }),
      folder({ 'Mine.kicad_sym': there }),
    );
    expect(textOf(r, 'Mine.kicad_sym')).toBe(lib(sym('X'), sym('R')));
  });

  it('brings the symbol a part derives from when the library there has not got it', async () => {
    const child = sym('R2', ' (extends "R")');
    const r = await partMove(
      'symbols',
      [{ lib: 'Mine.kicad_sym', name: 'R2' }],
      folder({ 'Mine.kicad_sym': lib(sym('R'), child) }),
      folder({ 'Mine.kicad_sym': lib(sym('X')) }),
    );
    expect(textOf(r, 'Mine.kicad_sym')).toBe(lib(sym('X'), sym('R'), child));
    // The parent stays here too: only what was asked for leaves.
    expect(dec.decode(r.from.write[0]!.bytes)).toBe(lib(sym('R')));
  });

  it('does not bring the parent twice when the library there has it', async () => {
    const child = sym('R2', ' (extends "R")');
    const r = await partMove(
      'symbols',
      [{ lib: 'Mine.kicad_sym', name: 'R2' }],
      folder({ 'Mine.kicad_sym': lib(sym('R'), child) }),
      folder({ 'Mine.kicad_sym': lib(sym('R')) }),
    );
    expect(textOf(r, 'Mine.kicad_sym')).toBe(lib(sym('R'), child));
  });

  it('refuses a symbol the library there already has, and moves nothing', async () => {
    await expect(
      partMove(
        'symbols',
        [
          { lib: 'Mine.kicad_sym', name: 'C' },
          { lib: 'Mine.kicad_sym', name: 'R' },
        ],
        folder({ 'Mine.kicad_sym': lib(sym('R'), sym('C')) }),
        folder({ 'Mine.kicad_sym': lib(sym('R')) }),
      ),
    ).rejects.toThrow(`The team's library already has "R".`);
  });

  it('refuses a parent whose derived symbols stay behind', async () => {
    await expect(
      partMove(
        'symbols',
        [{ lib: 'Mine.kicad_sym', name: 'R' }],
        folder({ 'Mine.kicad_sym': lib(sym('R'), sym('R2', ' (extends "R")')) }),
        folder({}),
      ),
    ).rejects.toThrow('"R2" is derived from "R". Transfer "R2" with it.');
  });

  it('moves a footprint’s file under the same path, and refuses one already there', async () => {
    const r = await partMove(
      'footprints',
      [{ lib: 'Mine.pretty', name: 'R_0603' }],
      folder({ 'Mine.pretty/R_0603.kicad_mod': '(footprint "R_0603")' }),
      folder({}),
    );
    expect(textOf(r, 'Mine.pretty/R_0603.kicad_mod')).toBe('(footprint "R_0603")');
    expect(r.from.remove).toEqual(['Mine.pretty/R_0603.kicad_mod']);
    await expect(
      partMove(
        'footprints',
        [{ lib: 'Mine.pretty', name: 'R_0603' }],
        folder({ 'Mine.pretty/R_0603.kicad_mod': '(footprint "R_0603")' }),
        folder({ 'Mine.pretty/R_0603.kicad_mod': '(footprint "theirs")' }),
      ),
    ).rejects.toThrow(`The team's library already has "R_0603".`);
  });

  it('moves a design block as its whole folder', async () => {
    const r = await partMove(
      'designBlocks',
      [{ lib: 'Mine.kicad_blocks', name: 'ldo' }],
      folder({
        'Mine.kicad_blocks/ldo.kicad_block/ldo.kicad_sch': 's',
        'Mine.kicad_blocks/ldo.kicad_block/ldo.json': 'j',
        'Mine.kicad_blocks/amp.kicad_block/amp.kicad_sch': 'a',
      }),
      folder({}),
    );
    expect(r.to.map((f) => f.name).sort()).toEqual([
      'Mine.kicad_blocks/ldo.kicad_block/ldo.json',
      'Mine.kicad_blocks/ldo.kicad_block/ldo.kicad_sch',
    ]);
    expect(r.from.remove).toEqual(['Mine.kicad_blocks/ldo.kicad_block']);
  });
});

describe("a team's library on a device", () => {
  it('comes down marked as one, out of every project list', async () => {
    await importProject({
      id: '7e000000-0000-4000-8000-0000000000a1',
      name: 'Lab',
      createdAt: 1,
      updatedAt: 2,
      cloudUid: '7e000000-0000-4000-8000-0000000000a1',
      cloudTeamLibrary: TEAM,
      files: [],
    });
    expect((await listProjects()).some((p) => p.name === 'Lab')).toBe(false);
    expect(await listTeamLibraries()).toContainEqual(
      expect.objectContaining({ id: '7e000000-0000-4000-8000-0000000000a1', teamId: TEAM }),
    );
  });

  it('drops the marker when its row says it is no longer one, and keeps it when the row is silent', async () => {
    const id = await saveProject('Was a library', [], undefined, undefined, teamLibraryDir(TEAM));
    const base = { id, name: 'Was a library', createdAt: 1, updatedAt: 3, files: [] };
    await importProject(base);
    expect((await listProjects()).some((p) => p.id === id)).toBe(false);
    await importProject({ ...base, cloudTeamLibrary: null });
    expect((await listProjects()).some((p) => p.id === id)).toBe(true);
  });

  it('is not listed from its row before it is on the device', () => {
    const rows = [
      { id: 'p1', uid: 'u1', ownerId: OWNER, name: 'Board', updatedAt: null },
      { id: 'p2', uid: 'u2', ownerId: OWNER, name: 'Lab', updatedAt: null, teamLibrary: TEAM },
    ];
    expect(cloudOnlyFrom(ME, rows, new Map(), []).map((c) => c.name)).toEqual(['Board']);
  });
});

describe('Batch Transfer into a team', () => {
  let accountId = '';
  let teamLibId = '';
  let made: { uid: string; team: string }[] = [];
  let teamRole: 'owner' | 'editor' | 'viewer' = 'editor';
  let libraryRow: 'ours' | 'none' | 'no-server' = 'ours';
  let libraryVersion: number | undefined;

  const backend = () => ({
    async listTeams() {
      return [
        {
          id: TEAM,
          name: 'Lab',
          intro: '',
          owner_id: teamRole === 'owner' ? ME : OWNER,
          created_at: '2026-12-23T10:00:00Z',
          people: [
            {
              user_id: OWNER,
              email: 'o@x.invalid',
              role: 'owner',
              joined_at: '2026-12-23T10:00:00Z',
            },
            {
              user_id: ME,
              email: 'm@x.invalid',
              role: teamRole,
              joined_at: '2026-12-23T10:00:00Z',
            },
          ],
        },
      ];
    },
    async myTeamInvites() {
      return [];
    },
    async teamLibrary() {
      if (libraryRow === 'no-server') return undefined;
      if (libraryRow === 'none') return null;
      const uid = (await listSyncMeta()).find((m) => m.id === teamLibId)!.cloudUid!;
      return { id: teamLibId, uid, user_id: OWNER, version: libraryVersion };
    },
    async makeTeamLibrary(uid: string, team: string) {
      made.push({ uid, team });
    },
  });

  beforeEach(async () => {
    push.ids = [];
    push.pulls = [];
    push.meddle = null;
    libraryVersion = undefined;
    made = [];
    teamRole = 'editor';
    libraryRow = 'ours';
    accountId = (await ensureUserDir('symbols', 'Symbols')).id;
    await updateProjectFiles(accountId, [
      { name: 'Mine.kicad_sym', bytes: enc.encode(lib(sym('R'), sym('C'))) } as never,
    ]);
    teamLibId = await saveProject('Lab', [], undefined, undefined, teamLibraryDir(TEAM));
    setCloudBackend(backend() as never);
  });
  afterEach(() => setCloudBackend(null));

  const mine = async (): Promise<string> =>
    dec.decode((await readProjectFile(accountId, 'Mine.kicad_sym'))!);
  const theirs = async (): Promise<string | null> => {
    const b = await readProjectFile(teamLibId, 'Symbols/Mine.kicad_sym');
    return b ? dec.decode(b) : null;
  };
  const transfer = (name = 'R') =>
    handleRequest(ctx, {
      op: 'partTransfer',
      kind: 'symbols',
      parts: [{ lib: 'Mine.kicad_sym', name }],
      team: TEAM,
    });

  it('puts the part in the team’s Symbols folder, then takes it out of the account', async () => {
    expect(await transfer()).toEqual({ moved: 1 });
    expect(await theirs()).toBe(lib(sym('R')));
    expect(await mine()).toBe(lib(sym('C')));
    // The team's copy goes up before the account's loses the part.
    expect(push.ids).toEqual([teamLibId, accountId]);
  });

  it('leaves the account as it was when the team’s push took somebody else’s copy instead', async () => {
    push.meddle = async (id) => {
      if (id === teamLibId)
        await updateProjectFiles(teamLibId, [
          { name: 'Symbols/Mine.kicad_sym', bytes: enc.encode(lib(sym('Z'))) } as never,
        ]);
    };
    await expect(transfer()).rejects.toThrow("Somebody changed the team's library");
    expect(await mine()).toBe(lib(sym('R'), sym('C')));
    expect(push.ids).toEqual([teamLibId]);
  });

  it('is refused for a viewer of the team, and changes nothing', async () => {
    teamRole = 'viewer';
    await expect(transfer()).rejects.toThrow("You can view this team's parts, not change them.");
    expect(await theirs()).toBeNull();
    expect(await mine()).toBe(lib(sym('R'), sym('C')));
    expect(push.ids).toEqual([]);
  });

  it('waits for the owner when the team has no library and this user is not its owner', async () => {
    libraryRow = 'none';
    await expect(transfer()).rejects.toThrow("The team's owner sets up its library");
    expect(made).toEqual([]);
  });

  it('makes the library, for the team’s owner, when the team has none', async () => {
    libraryRow = 'none';
    teamRole = 'owner';
    const before = new Set((await listTeamLibraries()).map((l) => l.id));
    await transfer();
    const fresh = (await listTeamLibraries()).find((l) => !before.has(l.id) && l.teamId === TEAM);
    expect(fresh).toBeDefined();
    expect(made).toEqual([{ uid: fresh!.cloudUid, team: TEAM }]);
    expect(dec.decode((await readProjectFile(fresh!.id, 'Symbols/Mine.kicad_sym'))!)).toBe(
      lib(sym('R')),
    );
  });

  it('makes none on a server without team libraries', async () => {
    libraryRow = 'no-server';
    teamRole = 'owner';
    const before = (await listTeamLibraries()).length;
    await handleRequest(ctx, { op: 'teams' });
    await new Promise((r) => setTimeout(r, 50));
    expect(made).toEqual([]);
    expect((await listTeamLibraries()).length).toBe(before);
  });

  it('lists the team’s parts from its Symbols folder, not the account’s', async () => {
    await updateProjectFiles(teamLibId, [
      { name: 'Symbols/Team.kicad_sym', bytes: enc.encode(lib(sym('U1'))) } as never,
      { name: 'Footprints/Team.pretty/F.kicad_mod', bytes: enc.encode('(footprint "F")') } as never,
    ]);
    const parts = (await handleRequest(ctx, {
      op: 'parts',
      kind: 'symbols',
      team: TEAM,
    })) as { lib: string; name: string }[];
    expect(parts.map((p) => `${p.lib}/${p.name}`)).toEqual(['Team.kicad_sym/U1']);
  });

  it('deletes a team part inside the team’s folder, for an editor', async () => {
    await updateProjectFiles(teamLibId, [
      { name: 'Symbols/Team.kicad_sym', bytes: enc.encode(lib(sym('U1'), sym('U2'))) } as never,
    ]);
    await handleRequest(ctx, {
      op: 'partDelete',
      kind: 'symbols',
      parts: [{ lib: 'Team.kicad_sym', name: 'U1' }],
      team: TEAM,
    });
    expect(dec.decode((await readProjectFile(teamLibId, 'Symbols/Team.kicad_sym'))!)).toBe(
      lib(sym('U2')),
    );
    expect(push.ids).toEqual([teamLibId]);
    expect((await listProjectFiles(accountId))!.map((f) => f.name)).toEqual(['Mine.kicad_sym']);
  });

  it('brings the team’s copy down again when somebody on the team has changed it since', async () => {
    libraryVersion = 5;
    await handleRequest(ctx, { op: 'parts', kind: 'symbols', team: TEAM });
    expect(push.pulls).toEqual([teamLibId]);
  });

  it('keeps this copy when it is current, and when it has changes of its own to send', async () => {
    libraryVersion = 5;
    // Pulled at version 5: the files are what the cloud holds (the record has none).
    await markSynced(teamLibId, [], 5);
    await handleRequest(ctx, { op: 'parts', kind: 'symbols', team: TEAM });
    expect(push.pulls).toEqual([]);
    // Older, but changed here since: the next push meets the team's, not a pull over it.
    await markSynced(teamLibId, ['0'.repeat(64)], 3);
    await handleRequest(ctx, { op: 'parts', kind: 'symbols', team: TEAM });
    expect(push.pulls).toEqual([]);
  });

  it('marks a record the team’s row names as its library when the record lost its mark', async () => {
    await setTeamLibraryMarker(teamLibId, null);
    await handleRequest(ctx, { op: 'parts', kind: 'symbols', team: TEAM });
    expect((await listTeamLibraries()).some((l) => l.id === teamLibId)).toBe(true);
  });
});
