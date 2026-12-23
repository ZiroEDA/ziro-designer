// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * A locked project (workspace.ziroeda.com's Lock, as EasyEDA's: "The project cannot be edited
 * after locking"). The database refuses every change to it until its owner unlocks it
 * (20261223100000_project_lock.sql); this pins what the designer does about that: it never
 * pushes a locked project, keeps the edits made meanwhile, pushes them once it is unlocked, and
 * tells the editor (project_lock.ts) both ways.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  listSyncMeta,
  saveProject,
  updateProjectFiles,
} from '@ziroeda/designer/src/home/projectStore.js';
import { setCloudBackend } from '@ziroeda/designer/src/cloud/cloudStore.js';
import { pushProject, syncAllProjects } from '@ziroeda/designer/src/cloud/sync.js';
import { isProjectLocked } from '@ziroeda/designer/src/cloud/project_lock.js';
import {
  type CloudBackend,
  LockedProjectError,
  type ProjectRow,
} from '@ziroeda/designer/src/cloud/backend.js';

const USER = 'user-1';
const text = (s: string): Uint8Array => new TextEncoder().encode(s);

/** A backend whose rows can be locked, refusing a changed commit to one as the trigger does. */
function fake() {
  const f = {
    objects: new Map<string, Uint8Array>(),
    rows: new Map<string, ProjectRow>(),
    locked: new Set<string>(),
    commits: 0,
    refused: 0,
    async listProjects() {
      return [...f.rows.values()].map((r) => ({
        id: r.id,
        version: r.version ?? 1,
        ...(r.uid ? { uid: r.uid } : {}),
        user_id: USER,
        ...(f.locked.has(r.id) ? { locked: true } : {}),
      }));
    },
    async getProject(id: string) {
      return f.rows.get(id) ?? null;
    },
    async commitProject(row: ProjectRow & { user_id: string }, base: number) {
      const cur = f.rows.get(row.id);
      if (cur && f.locked.has(row.id) && JSON.stringify(cur.files) !== JSON.stringify(row.files)) {
        f.refused++;
        throw new LockedProjectError();
      }
      if (base <= 0 ? cur !== undefined : cur === undefined || cur.version !== base) return null;
      f.commits++;
      const version = base <= 0 ? 1 : base + 1;
      f.rows.set(row.id, { ...row, version });
      return version;
    },
    async deleteProject(id: string) {
      f.rows.delete(id);
    },
    async putObject(path: string, bytes: Uint8Array) {
      f.objects.set(path, bytes);
    },
    async getObject(path: string) {
      const b = f.objects.get(path);
      if (!b) throw new Error(`no such object ${path}`);
      return b;
    },
    async hasObject(path: string) {
      return f.objects.has(path);
    },
    async removeObjects(paths: string[]) {
      for (const p of paths) f.objects.delete(p);
    },
  };
  return f;
}

let backend: ReturnType<typeof fake>;
beforeEach(() => {
  backend = fake();
  setCloudBackend(backend as unknown as CloudBackend);
});
afterEach(() => setCloudBackend(null));

/** A project made here and synced, edited since, and its `uid`. */
async function editedSince(aName: string): Promise<{ id: string; uid: string }> {
  const id = await saveProject(aName, [{ name: 'amp.kicad_sch', bytes: text('(kicad_sch)') }]);
  expect((await syncAllProjects(USER)).failures).toEqual([]);
  await updateProjectFiles(id, [{ name: 'amp.kicad_sch', bytes: text('(kicad_sch edited)') }]);
  const m = (await listSyncMeta()).find((x) => x.id === id)!;
  expect(m.diverged).toBe(true);
  expect(m.cloudUid).toBeTruthy();
  return { id, uid: m.cloudUid! };
}

const diverged = async (id: string): Promise<boolean | undefined> =>
  (await listSyncMeta()).find((m) => m.id === id)?.diverged;

describe('a locked project', () => {
  it('is never pushed by the sync, and its edits stay on this device', async () => {
    const { id, uid } = await editedSince('Amp');
    backend.locked.add(id);
    const commits = backend.commits;

    const r = await syncAllProjects(USER);

    expect(backend.refused).toBe(0); // not even tried
    expect(backend.commits).toBe(commits);
    expect(r.failures).toEqual([]);
    expect(await diverged(id)).toBe(true);
    expect(isProjectLocked(uid)).toBe(true);
  });

  it('goes up once it is unlocked, and the editor hears it is unlocked', async () => {
    const { id, uid } = await editedSince('Bench');
    backend.locked.add(id);
    await syncAllProjects(USER);
    expect(isProjectLocked(uid)).toBe(true);

    backend.locked.delete(id);
    const commits = backend.commits;
    const r = await syncAllProjects(USER);

    expect(r.failures).toEqual([]);
    expect(backend.commits).toBe(commits + 1);
    expect(await diverged(id)).toBe(false);
    expect(isProjectLocked(uid)).toBe(false);
  });

  it("a save's push that the database refuses is the lock, not a failure to retry", async () => {
    const { id, uid } = await editedSince('Clock');
    // Locked from the Workspace after this tab last listed the account.
    backend.locked.add(id);
    expect(isProjectLocked(uid)).toBe(false);

    await expect(pushProject(USER, id, { onlyIfChanged: true })).rejects.toBeInstanceOf(
      LockedProjectError,
    );
    expect(isProjectLocked(uid)).toBe(true);
    expect(await diverged(id)).toBe(true);

    // Unlocked: the next save's push goes through and lifts it here too.
    backend.locked.delete(id);
    await pushProject(USER, id, { onlyIfChanged: true });
    expect(isProjectLocked(uid)).toBe(false);
    expect(await diverged(id)).toBe(false);
  });
});
