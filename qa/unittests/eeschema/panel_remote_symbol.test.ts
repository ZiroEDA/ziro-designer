// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * PANEL_REMOTE_SYMBOL (eeschema/widgets/panel_remote_symbol.cpp): the session with a provider
 * page and a PLACE_COMPONENT manifest imported through REMOTE_SYMBOL_IMPORT_JOB into the
 * project's remote library, from a project that has no library tables yet.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { LIB_ID } from '@ziroeda/common/lib_id.js';
import { PGM_BASE, Pgm, SETTINGS_MANAGER, SetPgm } from '@ziroeda/common/pgm_base.js';
import { PANEL_REMOTE_SYMBOL } from '@ziroeda/eeschema/widgets/panel_remote_symbol.js';
import { MEMORY_FILESYSTEM, wxMountFileSystem, wxReadFileSync } from '@ziroeda/wx/filefn.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { schFrame } from './support/sch_tool_harness.js';

const R = readFileSync(resolve(__dirname, '../../data/R.kicad_sym'), 'utf8');
const FP =
  '(footprint "R_0603" (version 20241229) (generator "pcbnew") (layer "F.Cu") (pad "1" smd rect (at -0.8 0) (size 0.8 0.9) (layers "F.Cu")) (pad "2" smd rect (at 0.8 0) (size 0.8 0.9) (layers "F.Cu")))\n';
const BASE = 'http://localhost:9999';
const enc = (t: string) => new TextEncoder().encode(t);
const sha = (t: string) => createHash('sha256').update(t).digest('hex');

const files: Record<string, { body: string; type: string }> = {
  '/.well-known/kicad-remote-provider': {
    type: 'application/json',
    body: JSON.stringify({
      provider_name: 'Test',
      provider_version: '1',
      api_base_url: BASE,
      panel_url: `${BASE}/panel`,
      allow_insecure_localhost: true,
      auth: { type: 'none' },
      capabilities: {
        web_ui_v1: true,
        parts_v1: true,
        direct_downloads_v1: true,
        inline_payloads_v1: false,
      },
      max_download_bytes: 1000000,
      supported_asset_types: ['symbol', 'footprint'],
    }),
  },
  '/dl/sym': { type: 'application/x-kicad-symbol', body: R },
  '/dl/fp': { type: 'application/x-kicad-footprint', body: FP },
};

let unmount: () => void = () => {};
let sent: Record<string, unknown>[] = [];

beforeEach(() => {
  SetPgm(new PGM_BASE(null, new SETTINGS_MANAGER()));
  const fs = new MEMORY_FILESYSTEM();
  fs.Write('demo.kicad_pro', enc('{}'));
  unmount = wxMountFileSystem('/demo', fs);
  Pgm().GetSettingsManager().LoadProject('/demo/demo.kicad_pro', {});
  sent = [];
  vi.stubGlobal('fetch', async (url: string) => {
    const f = files[new URL(url).pathname];
    return f
      ? new Response(f.body, { status: 200, headers: { 'content-type': f.type } })
      : new Response('', { status: 404 });
  });
});

afterEach(() => {
  unmount();
  vi.unstubAllGlobals();
  SetPgm(null);
});

async function session(aImported: (n: string, s: string, p: boolean) => void) {
  let url = '';
  const panel = new PANEL_REMOTE_SYMBOL(
    schFrame(),
    { showMessage: () => {}, loadUrl: (u) => (url = u), imported: aImported },
    { placeInFrame: false },
  );
  panel.SetTransport((e) => sent.push(JSON.parse(e)));
  expect(await panel.LoadProvider('p', BASE)).toBe(true);
  panel.OnPageLoaded(url);
  await new Promise((r) => setTimeout(r, 0));
  return panel;
}

const placeMessage = (aSession: string) =>
  JSON.stringify({
    version: 1,
    session_id: aSession,
    message_id: 7,
    command: 'PLACE_COMPONENT',
    parameters: {
      part_id: 'Z1',
      display_name: 'R',
      assets: [
        {
          asset_type: 'footprint',
          name: 'R_0603.kicad_mod',
          target_library: 'parts',
          target_name: 'R_0603',
          content_type: 'application/x-kicad-footprint',
          size_bytes: enc(FP).length,
          sha256: sha(FP),
          download_url: `${BASE}/dl/fp`,
          required: true,
        },
        {
          asset_type: 'symbol',
          name: 'R.kicad_sym',
          target_library: 'parts',
          target_name: 'R',
          content_type: 'application/x-kicad-symbol',
          size_bytes: enc(R).length,
          sha256: sha(R),
          download_url: `${BASE}/dl/sym`,
          required: true,
        },
      ],
    },
  });

describe('PANEL_REMOTE_SYMBOL', () => {
  it('opens the session with NEW_SESSION once the provider page has loaded', async () => {
    await session(() => {});
    expect(sent.map((m) => m.command)).toEqual(['NEW_SESSION']);
    expect(sent[0]!.parameters).toMatchObject({ supported_versions: [1] });
  });

  it('refuses a message from another session', async () => {
    const panel = await session(() => {});
    await panel.OnKicadMessage(placeMessage('not-the-session'));
    expect(sent.at(-1)).toMatchObject({
      status: 'ERROR',
      error_code: 'SESSION_MISMATCH',
      response_to: 7,
    });
  });

  it('imports a PLACE_COMPONENT manifest into the project, first time, and hands the symbol back', async () => {
    const imported: string[] = [];
    const panel = await session((n, s, p) => imported.push(`${n}:${s}:${p}`));
    await panel.OnKicadMessage(placeMessage(sent[0]!.session_id as string));

    expect(sent.at(-1)).toMatchObject({ status: 'OK', command: 'PLACE_COMPONENT', response_to: 7 });
    expect(imported).toEqual(['remote_parts:R:false']);
    expect(wxReadFileSync('/demo/RemoteLibrary/symbols/remote_parts.kicad_sym')).not.toBe(null);
    expect(new TextDecoder().decode(wxReadFileSync('/demo/sym-lib-table')!)).toContain(
      'remote_parts',
    );
    const sym = await schFrame().GetLibSymbol(new LIB_ID('remote_parts', 'R'));
    expect(sym?.GetName()).toBe('R');
    expect(sym?.GetFootprintField().GetText()).toBe('remote_parts:R_0603');
  });
});
