// @vitest-environment happy-dom
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The workspace's project pictures (workspace_bridge/thumbnail.ts): drawn for a project on this
 * device only - one only in the account is never brought down for a thumbnail - and none for a
 * project with no board, which the workspace shows as its default board. The drawing itself
 * needs WebGL, and is checked in a browser, not here.
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setCloudBackend } from '@ziroeda/designer/src/cloud/cloudStore.js';
import { EMPTY_PCB } from '@ziroeda/designer/src/home/new_project.js';
import { listSyncMeta, saveProject } from '@ziroeda/designer/src/home/projectStore.js';
import { handleRequest } from '@ziroeda/designer/src/workspace_bridge/handlers.js';

/**
 * The 3D view, counted: whether a picture was attempted is the observable here, as the drawing
 * needs WebGL. It answers no viewer, so an attempted picture is also none - which is why the
 * count, not the answer, is what the tests below read.
 */
const viewer = vi.hoisted(() => ({ mounted: 0 }));
vi.mock('@ziroeda/3d-viewer/pcb3d.js', () => ({
  mount3DViewer: () => {
    viewer.mounted++;
    return null;
  },
}));

async function stored(name: string, files: { name: string; text: string }[]): Promise<string> {
  const enc = new TextEncoder();
  const id = await saveProject(
    name,
    files.map((f) => ({ name: f.name, bytes: enc.encode(f.text) })),
  );
  return (await listSyncMeta()).find((m) => m.id === id)!.cloudUid!;
}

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

  it('is none for a new project, whose board has nothing on it, without building the 3D view', async () => {
    const uid = await stored('Fresh board', [{ name: 'fresh.kicad_pcb', text: EMPTY_PCB }]);
    viewer.mounted = 0;
    const r = await handleRequest(ctx, { op: 'thumbnail', uid, width: 345, height: 240 });
    expect(r).toEqual({ image: null });
    expect(viewer.mounted).toBe(0);
  }, 60_000);

  /** One item of each kind the 3D view draws, each alone on an otherwise new board. */
  const ALONE: [string, string][] = [
    [
      'its outline',
      '(gr_rect (start 0 0) (end 30 20) (stroke (width 0.1) (type default)) (fill no) ' +
        '(layer "Edge.Cuts") (uuid "5b1c3a2e-0000-4000-8000-000000000001"))',
    ],
    [
      'a track',
      '(segment (start 0 0) (end 10 0) (width 0.25) (layer "F.Cu") (net 0) ' +
        '(uuid "5b1c3a2e-0000-4000-8000-000000000002"))',
    ],
    [
      'a footprint',
      '(footprint "R_0603" (layer "F.Cu") (uuid "5b1c3a2e-0000-4000-8000-000000000003") ' +
        '(at 10 10))',
    ],
    [
      'a zone',
      '(zone (net 0) (net_name "") (layer "F.Cu") (uuid "5b1c3a2e-0000-4000-8000-000000000004") ' +
        '(hatch edge 0.5) (connect_pads (clearance 0.5)) (min_thickness 0.25) ' +
        '(fill (thermal_gap 0.5) (thermal_bridge_width 0.5)) ' +
        '(polygon (pts (xy 0 0) (xy 10 0) (xy 10 10) (xy 0 10))))',
    ],
  ];

  it.each(ALONE)(
    'is attempted for a board with only %s on it',
    async (what, item) => {
      const at = EMPTY_PCB.lastIndexOf(')');
      const text = `${EMPTY_PCB.slice(0, at)}  ${item}\n${EMPTY_PCB.slice(at)}`;
      const uid = await stored(`Only ${what}`, [{ name: 'only.kicad_pcb', text }]);
      viewer.mounted = 0;
      await handleRequest(ctx, { op: 'thumbnail', uid, width: 345, height: 240 });
      expect(viewer.mounted).toBe(1);
    },
    60_000,
  );
});
