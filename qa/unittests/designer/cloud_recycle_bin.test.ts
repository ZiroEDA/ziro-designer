// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The Recycle Bin (workspace.ziroeda.com): a deleted project's row stays, marked `deleted_at`,
 * so that every device drops its copy instead of pushing it back.
 *
 * Why the row stays: the sync reads a row the cloud no longer has as a project the cloud has
 * never seen, and pushes it at base 0 - so deleting the row from one device brought the project
 * back from any other device that still held it.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  listProjects,
  listSyncMeta,
  saveProject,
  updateProjectFiles,
} from '@ziroeda/designer/src/home/projectStore.js';
import { setCloudBackend } from '@ziroeda/designer/src/cloud/cloudStore.js';
import { syncAllProjects } from '@ziroeda/designer/src/cloud/sync.js';
import { cloudOnlyFrom } from '@ziroeda/designer/src/cloud/catalog.js';
import type { CatalogRow, CloudBackend, ProjectRow } from '@ziroeda/designer/src/cloud/backend.js';

const USER = 'user-1';
const text = (s: string): Uint8Array => new TextEncoder().encode(s);

/** cloud_catalog's fake, whose rows can be binned. */
function fake() {
  const f = {
    objects: new Map<string, Uint8Array>(),
    rows: new Map<string, ProjectRow>(),
    binned: new Set<string>(),
    commits: 0,
    async listProjects() {
      return [...f.rows.values()].map((r) => ({
        id: r.id,
        version: r.version ?? 1,
        ...(f.binned.has(r.id) ? { deleted: true } : {}),
      }));
    },
    async listCatalog(): Promise<CatalogRow[]> {
      return [...f.rows.values()].map((r) => ({
        id: r.id,
        version: r.version ?? 1,
        name: r.name,
        updated_at: '2026-12-22T12:00:00Z',
        deleted_at: f.binned.has(r.id) ? '2026-12-22T13:00:00Z' : null,
      }));
    },
    async getProject(id: string) {
      return f.rows.get(id) ?? null;
    },
    async commitProject(row: ProjectRow & { user_id: string }, base: number) {
      const cur = f.rows.get(row.id);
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
    /** Binning is an UPDATE, and the database bumps a row's version on every update. */
    bin(id: string) {
      f.binned.add(id);
      const r = f.rows.get(id)!;
      f.rows.set(id, { ...r, version: (r.version ?? 1) + 1 });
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

/** A project made here and synced, so this device and the account agree on it. */
async function synced(aName: string): Promise<string> {
  const id = await saveProject(aName, [{ name: 'amp.kicad_sch', bytes: text('(kicad_sch)') }]);
  const r = await syncAllProjects(USER);
  expect(r.failures).toEqual([]);
  expect(backend.rows.has(id)).toBe(true);
  return id;
}

const here = async (id: string): Promise<boolean> =>
  (await listProjects()).some((p) => p.id === id);

describe('a binned project', () => {
  it('is dropped from a device that holds it, and not pushed back', async () => {
    const id = await synced('Amp');
    backend.bin(id);
    const commits = backend.commits;

    const r = await syncAllProjects(USER);

    expect(r.failures).toEqual([]);
    expect(await here(id)).toBe(false);
    // the row is untouched - still there, still binned, nothing written over it
    expect(backend.commits).toBe(commits);
    expect(backend.rows.has(id)).toBe(true);
    expect(backend.binned.has(id)).toBe(true);
  });

  it('is not brought down to a device that does not hold it', async () => {
    const id = await synced('Amp');
    backend.bin(id);
    await syncAllProjects(USER); // dropped here
    const r = await syncAllProjects(USER);
    expect(r.pulled).toBe(0);
    expect(await here(id)).toBe(false);
  });

  it('comes back when restored', async () => {
    const id = await synced('Amp');
    backend.bin(id);
    await syncAllProjects(USER);
    backend.binned.delete(id);
    await syncAllProjects(USER);
    expect(await here(id)).toBe(true);
  });

  it('leaves a copy with edits the account does not have exactly as it is', async () => {
    const id = await synced('Amp');
    await updateProjectFiles(id, [{ name: 'amp.kicad_sch', bytes: text('(kicad_sch edited)') }]);
    expect((await listSyncMeta()).find((m) => m.id === id)?.diverged).toBe(true);
    backend.bin(id);
    const commits = backend.commits;

    const r = await syncAllProjects(USER);
    await syncAllProjects(USER);

    // not dropped with work on it, not pushed into a thrown-away project, no conflict made of it
    expect(await here(id)).toBe(true);
    expect((await listSyncMeta()).find((m) => m.id === id)?.diverged).toBe(true);
    expect(backend.commits).toBe(commits);
    expect(r.conflicts).toEqual([]);
    expect(r.pulled).toBe(0);
  });

  it('is not a project of the account in the list of what is only there', () => {
    const row = (id: string, deletedAt?: number) => ({
      id,
      ownerId: USER,
      name: id,
      updatedAt: 1,
      ...(deletedAt !== undefined ? { deletedAt } : {}),
    });
    expect(
      cloudOnlyFrom(USER, [row('kept'), row('binned', 5)], new Map(), []).map((c) => c.localId),
    ).toEqual(['kept']);
  });
});
