// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * Archiving in the Supabase backend (20261223160000_project_archive.sql): the catalog says which
 * rows are archived, a database without the column still reads which are locked, and archive and
 * unarchive write `archived_at` and `locked_at` together - the database refuses an archived row
 * that is not locked, so one without the other would be refused.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const state = {
  missing: [] as string[],
  rows: [] as Row[],
  updated: [] as Row[],
  updates: [] as { values: Row; uid: unknown }[],
  updateError: null as { message: string } | null,
  rpcError: null as { message: string } | null,
};

function select(cols: string) {
  const wanted = cols.split(',').map((c) => c.trim());
  const gone = wanted.find((c) => state.missing.includes(c));
  if (gone)
    return Promise.resolve({
      data: null,
      error: { code: '42703', message: `column projects.${gone} does not exist` },
    });
  const data = state.rows.map((r) => Object.fromEntries(wanted.map((c) => [c, r[c] ?? null])));
  return Promise.resolve({ data, error: null });
}

vi.mock('@ziroeda/designer/src/auth/supabaseClient.js', () => ({
  supabase: {
    from: () => ({
      select,
      update: (values: Row) => ({
        eq: (_col: string, uid: unknown) => ({
          select: () => {
            state.updates.push({ values, uid });
            return Promise.resolve(
              state.updateError
                ? { data: null, error: state.updateError }
                : { data: state.updated, error: null },
            );
          },
        }),
      }),
    }),
    rpc: () =>
      Promise.resolve(
        state.rpcError ? { data: null, error: state.rpcError } : { data: 5, error: null },
      ),
    storage: { from: () => ({}) },
  },
}));

const { supabaseBackend } = await import('@ziroeda/designer/src/cloud/supabaseBackend.js');

const ROWS: Row[] = [
  {
    id: 'a',
    uid: 'ua',
    user_id: 'me',
    version: 3,
    name: 'Amp',
    locked_at: null,
    archived_at: null,
  },
  {
    id: 'b',
    uid: 'ub',
    user_id: 'me',
    version: 4,
    name: 'Bench',
    locked_at: '2026-12-23T09:00:00Z',
    archived_at: '2026-12-23T09:00:00Z',
  },
  {
    id: 'c',
    uid: 'uc',
    user_id: 'me',
    version: 1,
    name: 'Clock',
    locked_at: '2026-12-23T08:00:00Z',
    archived_at: null,
  },
];

beforeEach(() => {
  state.missing = [];
  state.rows = ROWS;
  state.updated = [];
  state.updates = [];
  state.updateError = null;
  state.rpcError = null;
});

describe('archiving in the Supabase backend', () => {
  it('lists which rows are archived, apart from which are only locked', async () => {
    const catalog = await supabaseBackend().listCatalog!();
    expect(catalog.map((r) => [r.uid, r.archived_at ?? null, r.locked_at ?? null])).toEqual([
      ['ua', null, null],
      ['ub', '2026-12-23T09:00:00Z', '2026-12-23T09:00:00Z'],
      ['uc', null, '2026-12-23T08:00:00Z'],
    ]);
  });

  it('before the migration: nothing is archived, and the locks are still read', async () => {
    state.missing = ['archived_at'];
    const catalog = await supabaseBackend().listCatalog!();
    expect(catalog.map((r) => [r.uid, r.archived_at, r.locked_at])).toEqual([
      ['ua', undefined, null],
      ['ub', undefined, '2026-12-23T09:00:00Z'],
      ['uc', undefined, '2026-12-23T08:00:00Z'],
    ]);
  });

  it('archives and unarchives by uid, locking and unlocking in the same write', async () => {
    state.updated = [{ uid: 'ua' }];
    await supabaseBackend().setArchived!('ua', '2026-12-23T10:00:00Z');
    await supabaseBackend().setArchived!('ua', null);
    expect(state.updates).toEqual([
      {
        values: { archived_at: '2026-12-23T10:00:00Z', locked_at: '2026-12-23T10:00:00Z' },
        uid: 'ua',
      },
      { values: { archived_at: null, locked_at: null }, uid: 'ua' },
    ]);
  });

  it('says so when the row is not the caller to change, and passes a refusal on', async () => {
    state.updated = [];
    await expect(supabaseBackend().setArchived!('ub', null)).rejects.toThrow(
      'Only the owner of a project can archive or unarchive it.',
    );
    state.updateError = { message: 'Project archived. Please unarchive before operation.' };
    await expect(supabaseBackend().setArchived!('ub', '2026-12-23T10:00:00Z')).rejects.toThrow(
      /archive ub: Project archived/,
    );
  });
});
