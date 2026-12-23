// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * An archived project (workspace.ziroeda.com's Archive, as EasyEDA's: "The project cannot be
 * edited after archiving"). Archived is locked (20261223160000_project_archive.sql), so the
 * designer's hold on a locked project holds an archived one; this pins that archiving tells the
 * editor it is locked and unarchiving that it is not, and that the Workspace's list says which
 * projects are archived - apart from which are only locked.
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { cloudSetArchived, setCloudBackend } from '@ziroeda/designer/src/cloud/cloudStore.js';
import { isProjectLocked } from '@ziroeda/designer/src/cloud/project_lock.js';
import { listWorkspaceProjects } from '@ziroeda/designer/src/workspace_bridge/handlers.js';

const ME = 'user-1';
const UID = (n: number): string => `00000000-0000-4000-8000-00000000000${n}`;

function fake() {
  const f = {
    writes: [] as [string, string | null][],
    async setArchived(uid: string, at: string | null) {
      f.writes.push([uid, at]);
    },
    async listCatalog() {
      return [
        { id: 'a', uid: UID(1), user_id: ME, version: 1, name: 'Amp', updated_at: null },
        {
          id: 'b',
          uid: UID(2),
          user_id: ME,
          version: 1,
          name: 'Bench',
          updated_at: null,
          locked_at: '2026-12-23T09:00:00Z',
          archived_at: '2026-12-23T09:00:00Z',
        },
        {
          id: 'c',
          uid: UID(3),
          user_id: ME,
          version: 1,
          name: 'Clock',
          updated_at: null,
          locked_at: '2026-12-23T08:00:00Z',
        },
      ];
    },
    async listMemberships() {
      return [];
    },
  };
  return f;
}

afterEach(() => setCloudBackend(null));

describe('an archived project', () => {
  it('is locked to the editor once archived, and unlocked once unarchived', async () => {
    const f = fake();
    setCloudBackend(f as never);
    await cloudSetArchived(UID(1), true);
    expect(isProjectLocked(UID(1))).toBe(true);
    expect(f.writes[0]![1]).toMatch(/^\d{4}-\d\d-\d\dT/);
    await cloudSetArchived(UID(1), false);
    expect(isProjectLocked(UID(1))).toBe(false);
    expect(f.writes[1]).toEqual([UID(1), null]);
  });

  it('is listed as archived and locked; a project only locked is not archived', async () => {
    setCloudBackend(fake() as never);
    const list = await listWorkspaceProjects(ME);
    const by = new Map(list.map((p) => [p.name, [p.archived ?? false, p.locked ?? false]]));
    expect(Object.fromEntries(by)).toEqual({
      Amp: [false, false],
      Bench: [true, true],
      Clock: [false, true],
    });
  });
});
