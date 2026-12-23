// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The workspace's project pictures (workspace_bridge/thumbnail.ts): drawn for a project on this
 * device only - one only in the account is never brought down for a thumbnail - and none for a
 * project with no board, which the workspace shows as its default board. The drawing itself
 * needs WebGL, and is checked in a browser, not here.
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { setCloudBackend } from '@ziroeda/designer/src/cloud/cloudStore.js';
import { listSyncMeta, saveProject } from '@ziroeda/designer/src/home/projectStore.js';
import { handleRequest } from '@ziroeda/designer/src/workspace_bridge/handlers.js';

const ME = 'user-1';
const ctx = { session: () => ({ signedIn: true, user: { id: ME } }) } as never;
const ONLY_THERE = '00000000-0000-4000-8000-0000000000aa';

afterEach(() => setCloudBackend(null));

describe('a project picture', () => {
  it('is none for a project only in the account, which is not pulled to draw one', async () => {
    let pulled = 0;
    setCloudBackend({
      async listCatalog() {
        return [
          { id: 'p1', uid: ONLY_THERE, user_id: ME, version: 1, name: 'There', updated_at: null },
        ];
      },
      async listMemberships() {
        return [];
      },
      async pullFiles() {
        pulled++;
        return [];
      },
      async listFiles() {
        pulled++;
        return [];
      },
    } as never);
    const r = await handleRequest(ctx, {
      op: 'thumbnail',
      uid: ONLY_THERE,
      width: 345,
      height: 240,
    });
    expect(r).toEqual({ image: null });
    expect(pulled).toBe(0);
  });

  it('is none for a project with a schematic and no board', async () => {
    const id = await saveProject('Drawing only', [
      { name: 'amp.kicad_sch', bytes: new TextEncoder().encode('(kicad_sch (version 20250114))') },
    ]);
    const uid = (await listSyncMeta()).find((m) => m.id === id)!.cloudUid!;
    const r = await handleRequest(ctx, { op: 'thumbnail', uid, width: 345, height: 240 });
    expect(r).toEqual({ image: null });
    // The first import of the board reader and the plotters it shares with the preview is slow.
  }, 60_000);
});
