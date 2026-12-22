// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The Supabase backend's half of the Recycle Bin: `deleted_at` read into the listings, the
 * owner-only bin and restore, and - the one that matters on deploy day - a database whose
 * Recycle Bin migration has not run yet. That database answers a select naming `deleted_at` with
 * "column does not exist", and the listing has to ask again WITHOUT it, not fall through to the
 * legacy listing, which drops `uid` and `user_id` and so reads every shared row as the user's own.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const state = {
  hasColumn: true,
  rows: [] as Row[],
  updated: [] as Row[],
  updates: [] as { values: Row; uid: unknown }[],
};

function select(cols: string) {
  const wanted = cols.split(',').map((c) => c.trim());
  if (!state.hasColumn && wanted.includes('deleted_at'))
    return Promise.resolve({
      data: null,
      error: { code: '42703', message: 'column projects.deleted_at does not exist' },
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
            return Promise.resolve({ data: state.updated, error: null });
          },
        }),
      }),
    }),
    storage: { from: () => ({}) },
  },
}));

const { supabaseBackend } = await import('@ziroeda/designer/src/cloud/supabaseBackend.js');

const ROWS: Row[] = [
  { id: 'a', uid: 'ua', user_id: 'me', version: 3, name: 'Amp', deleted_at: null },
  {
    id: 'b',
    uid: 'ub',
    user_id: 'me',
    version: 4,
    name: 'Bin',
    deleted_at: '2026-12-22T13:00:00Z',
  },
  { id: 'c', uid: 'uc', user_id: 'someone', version: 1, name: 'Theirs', deleted_at: null },
];

beforeEach(() => {
  state.hasColumn = true;
  state.rows = ROWS;
  state.updated = [];
  state.updates = [];
});

describe('the Recycle Bin in the Supabase backend', () => {
  it('lists a binned row as deleted, and only that one', async () => {
    const list = await supabaseBackend().listProjects();
    expect(list.map((r) => [r.id, r.deleted ?? false])).toEqual([
      ['a', false],
      ['b', true],
      ['c', false],
    ]);
    expect((await supabaseBackend().listCatalog!()).map((r) => r.deleted_at)).toEqual([
      null,
      '2026-12-22T13:00:00Z',
      null,
    ]);
  });

  it('before the migration: asks again without the column, and keeps who owns what', async () => {
    state.hasColumn = false;
    const list = await supabaseBackend().listProjects();
    expect(list).toEqual([
      { id: 'a', uid: 'ua', user_id: 'me', version: 3, encrypted: false },
      { id: 'b', uid: 'ub', user_id: 'me', version: 4, encrypted: false },
      { id: 'c', uid: 'uc', user_id: 'someone', version: 1, encrypted: false },
    ]);
    const catalog = await supabaseBackend().listCatalog!();
    expect(catalog.map((r) => [r.uid, r.user_id, r.name])).toEqual([
      ['ua', 'me', 'Amp'],
      ['ub', 'me', 'Bin'],
      ['uc', 'someone', 'Theirs'],
    ]);
  });

  it('bins and restores by uid, and says so when the row is not the caller to change', async () => {
    state.updated = [{ uid: 'ua' }];
    await supabaseBackend().setDeleted!('ua', '2026-12-22T13:00:00Z');
    await supabaseBackend().setDeleted!('ua', null);
    expect(state.updates).toEqual([
      { values: { deleted_at: '2026-12-22T13:00:00Z' }, uid: 'ua' },
      { values: { deleted_at: null }, uid: 'ua' },
    ]);
    // row-level security filters an UPDATE to nothing without an error: that is a refusal
    state.updated = [];
    await expect(supabaseBackend().setDeleted!('uc', '2026-12-22T13:00:00Z')).rejects.toThrow(
      /Only the owner/,
    );
  });
});
