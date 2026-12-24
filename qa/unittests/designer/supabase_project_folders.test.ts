// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * Folders and team pictures in the Supabase backend (20261223180000_project_folders.sql), and team
 * libraries (20261223200000_team_libraries.sql): what each call asks the database for, the words a
 * refusal comes back in, and that a database without the migration still answers - no folders,
 * teams without pictures, projects in teams as before, and no team library, which none can be.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
interface Call {
  table: string;
  op: 'select' | 'insert' | 'update' | 'delete';
  cols?: string;
  values?: Row;
  filters: string[];
}
const state = {
  calls: [] as Call[],
  /** What a call answers, by `table op`; a function sees the call. */
  answer: {} as Record<string, (c: Call) => { data: unknown; error: unknown }>,
  /** Who the session this client holds is for; null signed out. */
  me: 'me' as string | null,
  /** How many times the auth server was asked who is signed in. */
  askedAuth: 0,
};

function builder(table: string) {
  const call: Call = { table, op: 'select', filters: [] };
  const b = {
    select(cols?: string) {
      if (call.op === 'select') call.cols = cols;
      return b;
    },
    insert(values: Row) {
      call.op = 'insert';
      call.values = values;
      return b;
    },
    update(values: Row) {
      call.op = 'update';
      call.values = values;
      return b;
    },
    delete() {
      call.op = 'delete';
      return b;
    },
    eq(col: string, v: unknown) {
      call.filters.push(`${col}=${String(v)}`);
      return b;
    },
    not(col: string, op: string, v: unknown) {
      call.filters.push(`${col} not ${op} ${String(v)}`);
      return b;
    },
    or(expr: string) {
      call.filters.push(`or(${expr})`);
      return b;
    },
    order() {
      return b;
    },
    single() {
      return b;
    },
    maybeSingle() {
      return b;
    },
    // biome-ignore lint/suspicious/noThenProperty: the query builder is awaited, as supabase-js's is.
    then(ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) {
      state.calls.push(call);
      const f = state.answer[`${table} ${call.op}`];
      return Promise.resolve(f ? f(call) : { data: [], error: null }).then(ok, bad);
    },
  };
  return b;
}

vi.mock('@ziroeda/designer/src/auth/supabaseClient.js', () => ({
  supabase: {
    from: (table: string) => builder(table),
    rpc: () => Promise.resolve({ data: [], error: null }),
    storage: { from: () => ({}) },
    auth: {
      getSession: async () => ({
        data: { session: state.me ? { user: { id: state.me } } : null },
        error: null,
      }),
      getUser: async () => {
        state.askedAuth++;
        return { data: { user: state.me ? { id: state.me } : null }, error: null };
      },
    },
  },
}));

const { supabaseBackend } = await import('@ziroeda/designer/src/cloud/supabaseBackend.js');
const be = () => supabaseBackend();

const missingColumn = (col: string) => ({
  data: null,
  error: { code: '42703', message: `column ${col} does not exist` },
});

beforeEach(() => {
  state.calls = [];
  state.answer = {};
  state.me = 'me';
  state.askedAuth = 0;
});

describe('whose rows a query asks for', () => {
  it("reads the user's own key rows in one request, with the id the session holds", async () => {
    state.answer['project_keys select'] = () => ({
      data: [{ project_uid: 'u1', enc_key: 'k', how: 'master' }],
      error: null,
    });
    expect(await be().listProjectKeys!()).toEqual([
      { project_uid: 'u1', enc_key: 'k', how: 'master' },
    ]);
    expect(state.calls).toEqual([
      {
        table: 'project_keys',
        op: 'select',
        cols: 'project_uid, enc_key, how',
        filters: ['user_id=me'],
      },
    ]);
    expect(state.askedAuth).toBe(0);
  });

  it('asks the auth server nothing before a key or a membership query', async () => {
    await be().getProjectKey!('u1');
    await be().listMemberships!();
    expect(state.calls.map((c) => [c.table, c.filters])).toEqual([
      ['project_keys', ['project_uid=u1', 'user_id=me']],
      ['project_members', ['user_id=me']],
    ]);
    expect(state.askedAuth).toBe(0);
  });

  it('asks for nobody when signed out', async () => {
    state.me = null;
    expect(await be().listProjectKeys!()).toEqual([]);
    expect(await be().listMemberships!()).toEqual([]);
    expect(state.calls).toEqual([]);
  });
});

describe('folders', () => {
  it('lists the folders the database lets this user see', async () => {
    const row = {
      id: 'f1',
      owner_id: 'me',
      team_id: null,
      name: 'Boards',
      description: '',
      created_at: '2026-12-23T10:00:00Z',
      updated_at: '2026-12-23T10:00:00Z',
    };
    state.answer['project_folders select'] = () => ({ data: [row], error: null });
    expect(await be().listFolders!()).toEqual([row]);
    expect(state.calls[0]!.cols).toBe(
      'id, owner_id, team_id, name, description, created_at, updated_at',
    );
  });

  it('a database without the folders table has none, and says nothing went wrong', async () => {
    state.answer['project_folders select'] = () => ({
      data: null,
      error: { code: 'PGRST205', message: "Could not find the table 'public.project_folders'" },
    });
    expect(await be().listFolders!()).toEqual([]);
    state.answer['project_folders select'] = () => ({
      data: null,
      error: { code: '42501', message: 'permission denied for table project_folders' },
    });
    await expect(be().listFolders!()).rejects.toThrow(/permission denied/);
  });

  it('makes a personal folder or a team one, the database naming its owner', async () => {
    state.answer['project_folders insert'] = () => ({ data: { id: 'new' }, error: null });
    expect(await be().createFolder!({ name: 'Boards', description: 'd', teamId: null })).toBe(
      'new',
    );
    expect(state.calls[0]!.values).toEqual({ name: 'Boards', description: 'd', team_id: null });
    await be().createFolder!({ name: 'T', description: '', teamId: 't1' });
    expect(state.calls[1]!.values).toEqual({ name: 'T', description: '', team_id: 't1' });
  });

  it("an outsider's team folder is refused in words, not as a policy name", async () => {
    state.answer['project_folders insert'] = () => ({
      data: null,
      error: { message: 'new row violates row-level security policy for table "project_folders"' },
    });
    await expect(be().createFolder!({ name: 'x', description: '', teamId: 't1' })).rejects.toThrow(
      'Only the people who work on a team can make it a folder.',
    );
  });

  it('renames and deletes by id, and says who may when no row changed', async () => {
    state.answer['project_folders update'] = () => ({ data: [{ id: 'f1' }], error: null });
    await be().updateFolder!('f1', { name: 'N', description: 'D' });
    expect(state.calls[0]).toMatchObject({
      values: { name: 'N', description: 'D' },
      filters: ['id=f1'],
    });
    state.answer['project_folders update'] = () => ({ data: [], error: null });
    await expect(be().updateFolder!('f1', { name: 'N', description: '' })).rejects.toThrow(
      "Only the folder's maker, or the team's owner, can change it.",
    );
    state.answer['project_folders delete'] = () => ({ data: [], error: null });
    await expect(be().deleteFolder!('f1')).rejects.toThrow(
      "Only the folder's maker, or the team's owner, can delete it.",
    );
    state.answer['project_folders delete'] = () => ({ data: [{ id: 'f1' }], error: null });
    await be().deleteFolder!('f1');
    expect(state.calls.at(-1)).toMatchObject({ op: 'delete', filters: ['id=f1'] });
  });

  it('moves a project by writing its folder alone, and back to the top with null', async () => {
    state.answer['projects update'] = () => ({ data: [{ uid: 'u1' }], error: null });
    await be().setProjectFolder!('u1', 'f1');
    await be().setProjectFolder!('u1', null);
    expect(state.calls.map((c) => [c.values, c.filters])).toEqual([
      [{ folder_id: 'f1' }, ['uid=u1']],
      [{ folder_id: null }, ['uid=u1']],
    ]);
    state.answer['projects update'] = () => ({
      data: null,
      error: { message: 'Only the owner of a project, or of its team, can move it into a folder.' },
    });
    await expect(be().setProjectFolder!('u1', 'f1')).rejects.toThrow(/or of its team/);
    state.answer['projects update'] = () => ({ data: [], error: null });
    await expect(be().setProjectFolder!('u1', 'f1')).rejects.toThrow(
      'Only the owner of a project can move it into a folder.',
    );
  });
});

describe('teams, with folders and pictures', () => {
  it('a move to a team writes the folder only when one is named', async () => {
    state.answer['projects update'] = () => ({ data: [{ uid: 'u1' }], error: null });
    await be().setProjectTeam!('u1', 't1');
    await be().setProjectTeam!('u1', 't1', 'f9');
    await be().setProjectTeam!('u1', null, null);
    expect(state.calls.map((c) => c.values)).toEqual([
      { team_id: 't1' },
      { team_id: 't1', folder_id: 'f9' },
      { team_id: null, folder_id: null },
    ]);
  });

  it('says which projects are in a team or a folder, and falls back to teams alone', async () => {
    state.answer['projects select'] = (c) =>
      c.cols === 'uid, team_id, folder_id'
        ? { data: [{ uid: 'u1', team_id: null, folder_id: 'f1' }], error: null }
        : { data: [{ uid: 'u2', team_id: 't1' }], error: null };
    expect(await be().projectTeams!()).toEqual([{ uid: 'u1', team_id: null, folder_id: 'f1' }]);
    expect(state.calls[0]!.filters).toEqual(['or(team_id.not.is.null,folder_id.not.is.null)']);

    state.calls = [];
    state.answer['projects select'] = (c) =>
      c.cols === 'uid, team_id, folder_id'
        ? missingColumn('projects.folder_id')
        : { data: [{ uid: 'u2', team_id: 't1' }], error: null };
    expect(await be().projectTeams!()).toEqual([{ uid: 'u2', team_id: 't1' }]);
    expect(state.calls[1]!.filters).toEqual(['team_id not is null']);
  });

  it('reads team pictures, and teams without them from a database that has none', async () => {
    const team = {
      id: 't1',
      name: 'T',
      intro: '',
      owner_id: 'me',
      created_at: '2026-12-23T10:00:00Z',
    };
    state.answer['teams select'] = (c) =>
      c.cols?.includes('avatar')
        ? { data: [{ ...team, avatar: 'data:image/png;base64,AAAA' }], error: null }
        : { data: [team], error: null };
    expect((await be().listTeams!())[0]).toMatchObject({ avatar: 'data:image/png;base64,AAAA' });
    state.answer['teams select'] = (c) =>
      c.cols?.includes('avatar') ? missingColumn('teams.avatar') : { data: [team], error: null };
    const [t] = await be().listTeams!();
    expect(t).toMatchObject({ id: 't1', name: 'T' });
    expect(t!.avatar).toBeUndefined();
  });

  it('a team update carries the picture when given one, and null takes it away', async () => {
    state.answer['teams update'] = () => ({ data: [{ id: 't1' }], error: null });
    await be().updateTeam!('t1', { name: 'T', intro: '' });
    await be().updateTeam!('t1', { name: 'T', intro: '', avatar: 'data:image/jpeg;base64,AAAA' });
    await be().updateTeam!('t1', { name: 'T', intro: '', avatar: null });
    expect(state.calls.map((c) => c.values)).toEqual([
      { name: 'T', intro: '' },
      { name: 'T', intro: '', avatar: 'data:image/jpeg;base64,AAAA' },
      { name: 'T', intro: '', avatar: null },
    ]);
  });
});

describe('team libraries', () => {
  const T = '7e000000-0000-4000-8000-000000000001';

  it('finds a team’s library by the team and the mark, which everyone on it can read', async () => {
    // The version too: a device whose copy is older brings the team's down again.
    const row = { id: 'p1', uid: 'u1', user_id: 'owner', version: 4 };
    state.answer['projects select'] = () => ({ data: row, error: null });
    expect(await be().teamLibrary!(T)).toEqual(row);
    expect(state.calls[0]!.cols).toBe('id, uid, user_id, version');
    expect(state.calls[0]!.filters).toEqual([`team_id=${T}`, 'team_library=true']);
    state.answer['projects select'] = () => ({ data: null, error: null });
    expect(await be().teamLibrary!(T)).toBeNull();
  });

  it('says a database without team libraries has none, and none can be made there', async () => {
    state.answer['projects select'] = () => missingColumn('projects.team_library');
    expect(await be().teamLibrary!(T)).toBeUndefined();
    state.answer['projects select'] = () => ({
      data: null,
      error: { code: '42501', message: 'permission denied for table projects' },
    });
    await expect(be().teamLibrary!(T)).rejects.toThrow(/permission denied/);
  });

  it('makes one by moving the project into the team and marking it, in one update', async () => {
    state.answer['projects update'] = () => ({ data: [{ uid: 'u1' }], error: null });
    await be().makeTeamLibrary!('u1', T);
    expect(state.calls[0]!.values).toEqual({ team_id: T, team_library: true });
    expect(state.calls[0]!.filters).toEqual(['uid=u1']);
  });

  it('says why a library was not made', async () => {
    state.answer['projects update'] = () => ({ data: [], error: null });
    await expect(be().makeTeamLibrary!('u1', T)).rejects.toThrow(
      "Only the team's owner can set up its library.",
    );
    state.answer['projects update'] = () => ({
      data: null,
      error: { code: 'P0001', message: "Only the team's owner can set up its library." },
    });
    await expect(be().makeTeamLibrary!('u1', T)).rejects.toThrow(
      "Only the team's owner can set up its library.",
    );
    state.answer['projects update'] = () => missingColumn('projects.team_library');
    await expect(be().makeTeamLibrary!('u1', T)).rejects.toThrow(
      'Team libraries are not set up on the server yet.',
    );
  });

  it('lists the catalog with each row’s team and mark, and without them before the migration', async () => {
    let asked = 0;
    state.answer['projects select'] = (c) =>
      asked++ === 0 ? missingColumn('projects.team_library') : { data: [], error: null };
    await be().listCatalog!();
    expect(state.calls[0]!.cols).toContain('team_id, team_library');
    expect(state.calls[1]!.cols).toBe(
      'id, uid, user_id, version, name, enc_meta, updated_at, deleted_at, locked_at, archived_at',
    );
  });
});
