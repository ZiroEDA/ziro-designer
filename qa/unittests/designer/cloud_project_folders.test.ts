// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * Folders in the Workspace's project list (20261223180000_project_folders.sql): each project says
 * the folder it is in and the team it is in apart - a personal project may be in a folder, a team's
 * in a team folder or none - and the folder list says which ones this user may rename or delete:
 * their own, and any of a team they own.
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { setCloudBackend } from '@ziroeda/designer/src/cloud/cloudStore.js';
import { listSyncMeta, saveProject } from '@ziroeda/designer/src/home/projectStore.js';
import {
  handleRequest,
  listWorkspaceProjects,
} from '@ziroeda/designer/src/workspace_bridge/handlers.js';

const ME = 'user-1';
const UID = (n: number): string => `00000000-0000-4000-8000-00000000000${n}`;
const row = (n: number, name: string) => ({
  id: `p${n}`,
  uid: UID(n),
  user_id: ME,
  version: 1,
  name,
  updated_at: null,
});

function fake() {
  return {
    async listCatalog() {
      return [row(1, 'Amp'), row(2, 'Bench'), row(3, 'Clock'), row(4, 'Dial')];
    },
    async listMemberships() {
      return [];
    },
    async projectTeams() {
      return [
        { uid: UID(1), team_id: null, folder_id: 'f-mine' },
        { uid: UID(2), team_id: 't-1', folder_id: 'f-team' },
        { uid: UID(3), team_id: 't-1', folder_id: null },
      ];
    },
    async listFolders() {
      const at = '2026-12-23T10:00:00Z';
      return [
        {
          id: 'f-mine',
          owner_id: ME,
          team_id: null,
          name: 'Mine',
          description: '',
          created_at: at,
          updated_at: at,
        },
        {
          id: 'f-team',
          owner_id: 'user-2',
          team_id: 't-1',
          name: 'Owned',
          description: 'd',
          created_at: at,
          updated_at: at,
        },
        {
          id: 'f-other',
          owner_id: 'user-2',
          team_id: 't-2',
          name: 'Theirs',
          description: '',
          created_at: at,
          updated_at: at,
        },
      ];
    },
    async listTeams() {
      return [
        {
          id: 't-1',
          name: 'T1',
          intro: '',
          owner_id: ME,
          created_at: '2026-12-23T10:00:00Z',
          avatar: 'data:image/png;base64,AAAA',
          people: [],
        },
        {
          id: 't-2',
          name: 'T2',
          intro: '',
          owner_id: 'user-2',
          created_at: '2026-12-23T10:00:00Z',
          people: [],
        },
      ];
    },
  };
}

const ctx = { session: () => ({ signedIn: true, user: { id: ME } }) } as never;

afterEach(() => setCloudBackend(null));

describe('folders in the project list', () => {
  it('each project names its folder and its team apart', async () => {
    setCloudBackend(fake() as never);
    const list = await listWorkspaceProjects(ME);
    const by = Object.fromEntries(list.map((p) => [p.name, [p.folder ?? null, p.team ?? null]]));
    expect(by).toEqual({
      Amp: ['f-mine', null],
      Bench: ['f-team', 't-1'],
      Clock: [null, 't-1'],
      Dial: [null, null],
    });
  });

  it('a project on this device names its folder and team as one only in the account does', async () => {
    // The first list reads the account's rows alone; a project made here is listed from this
    // device, and its folder must come from the same rows - or it shows at the top, in none.
    const id = await saveProject('Here', [
      { name: 'here.kicad_sch', bytes: new TextEncoder().encode('(kicad_sch)') },
    ]);
    const uid = (await listSyncMeta()).find((m) => m.id === id)!.cloudUid!;
    const f = fake();
    setCloudBackend({
      ...f,
      async projectTeams() {
        return [{ uid, team_id: 't-1', folder_id: 'f-team' }];
      },
    } as never);
    const here = (await listWorkspaceProjects(ME)).find((p) => p.uid === uid);
    expect(here).toMatchObject({ name: 'Here', folder: 'f-team', team: 't-1' });
  });

  it("lists folders with who may change them: one's own, and any of a team one owns", async () => {
    setCloudBackend(fake() as never);
    const folders = (await handleRequest(ctx, { op: 'folders' })) as {
      id: string;
      team: string | null;
      canEdit: boolean;
      createdAt: number;
    }[];
    expect(folders.map((f) => [f.id, f.team, f.canEdit])).toEqual([
      ['f-mine', null, true],
      ['f-team', 't-1', true],
      ['f-other', 't-2', false],
    ]);
    expect(folders[0]!.createdAt).toBe(Date.parse('2026-12-23T10:00:00Z'));
  });

  it("hands each team's picture to the workspace, and null for a team without one", async () => {
    setCloudBackend(fake() as never);
    const { teams } = (await handleRequest(ctx, { op: 'teams' })) as {
      teams: { id: string; avatar: string | null }[];
    };
    expect(teams.map((t) => [t.id, t.avatar])).toEqual([
      ['t-1', 'data:image/png;base64,AAAA'],
      ['t-2', null],
    ]);
  });
});
