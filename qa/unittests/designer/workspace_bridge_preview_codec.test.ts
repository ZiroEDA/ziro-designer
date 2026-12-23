// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The workspace's project page drew no board for a project whose board carries embedded files
 * (a KiCad 9/10 board with its 3D models inside it): "could not be drawn: EMBEDDED_FILES:
 * InitCodec() has not completed". The codec is a wasm module instantiated asynchronously, and
 * every other reader of a board awaits it first (pcbnew/files.ts, the render and DRC workers);
 * the bridge's preview did not.
 *
 * A file of its own, so nothing else in it has loaded the codec already - the bug is exactly
 * a process where nobody has.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const DATA = resolve(__dirname, '../../data');
// The first board here with an `(embedded_files …)` block: gerber_oracle.kicad_pcb with one
// small note embedded by our own encoder (CompressAndEncode) appended. kicad-cli plots it.
const BOARD = readFileSync(resolve(DATA, 'pcbnew/plot/embedded_file_board.kicad_pcb'));

/** Each project's one board, by project id; reads are counted to see what the cache kept. */
const BOARDS: Record<string, Uint8Array> = {
  'embedded-project': new Uint8Array(BOARD),
  'broken-project': new TextEncoder().encode('(kicad_pcb (version 2026'),
};
const reads: Record<string, number> = {};

vi.mock('@ziroeda/designer/src/home/projectStore.js', () => ({
  listProjectFiles: async (id: string) => [
    { name: 'board.kicad_pcb', size: BOARDS[id]?.length ?? 0, modified: 1, kind: 'file' },
  ],
  readProjectFile: async (id: string, name: string) => {
    reads[id] = (reads[id] ?? 0) + 1;
    return name === 'board.kicad_pcb' ? (BOARDS[id] ?? null) : null;
  },
}));

describe('a board that carries embedded files', () => {
  it('is drawn - the codec is loaded before the board is read', async () => {
    const { previewProject } = await import('@ziroeda/designer/src/workspace_bridge/preview.js');
    const p = await previewProject('embedded-project');
    expect(p.board?.error).toBeUndefined();
    expect(p.board?.svg).toContain('<path');
    // The preview module pulls in both editors' readers and plotters: a cold import is slow.
  }, 60_000);
});

describe('what the preview keeps', () => {
  it('keeps a drawing, so a second visit reads nothing', async () => {
    const { previewProject } = await import('@ziroeda/designer/src/workspace_bridge/preview.js');
    const before = reads['embedded-project'] ?? 0;
    await previewProject('embedded-project');
    await previewProject('embedded-project');
    // Drawn by the test above (or the first call here), then served from the cache.
    expect((reads['embedded-project'] ?? 0) - before).toBeLessThanOrEqual(1);
  }, 60_000);

  it('never keeps a failure: the next visit tries again', async () => {
    const { previewProject } = await import('@ziroeda/designer/src/workspace_bridge/preview.js');
    const first = await previewProject('broken-project');
    expect(first.board?.error).toBeTruthy();
    await previewProject('broken-project');
    expect(reads['broken-project']).toBe(2);
  }, 60_000);
});
