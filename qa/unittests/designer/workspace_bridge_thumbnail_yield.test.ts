// @vitest-environment happy-dom
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * A project picture is drawn on the bridge's page, which shares its thread with the Workspace
 * page that embeds it (one site, one process). So the picture hands the thread back, behind the
 * Workspace's own work, while it reads the board and before each stage after: drawn in one go
 * it froze the Workspace for half a second a picture.
 */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { saveProject } from '@ziroeda/designer/src/home/projectStore.js';

const events = vi.hoisted(() => [] as string[]);
vi.mock('@ziroeda/common/yield_to_event_loop.js', () => ({
  yieldToBackground: async () => {
    events.push('background');
  },
  yieldToEventLoop: async () => {
    events.push('ahead');
  },
}));
// The 3D view needs WebGL: here it is the stages the picture walks, in order. Its module is
// loaded once the board has been read, so what comes after 'loaded' is past the reading.
vi.mock('@ziroeda/3d-viewer/pcb3d.js', () => {
  events.push('loaded');
  return {
    mount3DViewer: () => {
      events.push('mount');
      return {
        ready: async () => undefined,
        setCamera: () => undefined,
        rotate: () => undefined,
        snapshot: async () => {
          events.push('snapshot');
          return null;
        },
        dispose: () => undefined,
      };
    },
  };
});

const BOARD = readFileSync(
  resolve(__dirname, '../../data/pcbnew/resave/StickHub_kicad_cli.kicad_pcb'),
);

describe('a project picture', () => {
  it("hands the thread back behind the page's own work, while reading the board and before each stage", async () => {
    const id = await saveProject('StickHub', [{ name: 'StickHub.kicad_pcb', bytes: BOARD }]);
    const { projectThumbnail } = await import(
      '@ziroeda/designer/src/workspace_bridge/thumbnail.js'
    );
    await projectThumbnail(id, 345, 240);

    const mount = events.indexOf('mount');
    const snapshot = events.indexOf('snapshot');
    expect(mount).toBeGreaterThan(0);
    expect(snapshot).toBeGreaterThan(mount);
    // Never ahead of the page's own work.
    expect(events).not.toContain('ahead');
    // Reading a board of a megabyte takes more than a slice: it yields while it reads...
    expect(events.slice(0, mount - 1).filter((e) => e === 'background').length).toBeGreaterThan(2);
    // ...and once more, the board read, before building the view; and before the snapshot.
    const loaded = events.indexOf('loaded');
    expect(loaded).toBeGreaterThan(0);
    expect(events.slice(loaded, mount)).toEqual(['loaded', 'background']);
    expect(events[snapshot - 1]).toBe('background');
  }, 240_000);
});
