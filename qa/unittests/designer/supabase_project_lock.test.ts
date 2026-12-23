// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * Locking in the Supabase backend (20261223100000_project_lock.sql): the listing says which rows
 * are locked, a database without the column is read as nothing locked, lock and unlock write
 * `locked_at` by uid, and the trigger's refusal comes back as LockedProjectError - the one error
 * the editor does not retry.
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
const { LockedProjectError } = await import('@ziroeda/designer/src/cloud/backend.js');

const ROWS: Row[] = [
  { id: 'a', uid: 'ua', user_id: 'me', version: 3, name: 'Amp', locked_at: null },
  {
    id: 'b',
    uid: 'ub',
    user_id: 'me',
    version: 4,
    name: 'Bench',
    locked_at: '2026-12-23T09:00:00Z',
  },
];
const REFUSAL = { message: 'Project locked. Please unlock before operation.' };

beforeEach(() => {
  state.missing = [];
  state.rows = ROWS;
  state.updated = [];
  state.updates = [];
  state.updateError = null;
  state.rpcError = null;
});

describe('locking in the Supabase backend', () => {
  it('lists a locked row as locked, and only that one', async () => {
    const list = await supabaseBackend().listProjects();
    expect(list.map((r) => [r.id, r.locked ?? false])).toEqual([
      ['a', false],
      ['b', true],
    ]);
    expect((await supabaseBackend().listCatalog!()).map((r) => r.locked_at)).toEqual([
      null,
      '2026-12-23T09:00:00Z',
    ]);
  });

  it('before the migration: nothing is locked, and the bin and owners are still read', async () => {
    state.missing = ['locked_at'];
    state.rows = [{ ...ROWS[0], deleted_at: '2026-12-22T13:00:00Z' }, ROWS[1]!];
    const list = await supabaseBackend().listProjects();
    expect(list).toEqual([
      { id: 'a', uid: 'ua', user_id: 'me', version: 3, encrypted: false, deleted: true },
      { id: 'b', uid: 'ub', user_id: 'me', version: 4, encrypted: false },
    ]);
    const catalog = await supabaseBackend().listCatalog!();
    expect(catalog.map((r) => [r.uid, r.deleted_at, r.locked_at])).toEqual([
      ['ua', '2026-12-22T13:00:00Z', undefined],
      ['ub', null, undefined],
    ]);
  });

  it('locks and unlocks by uid, and says so when the row is not the caller to change', async () => {
    state.updated = [{ uid: 'ua' }];
    await supabaseBackend().setLocked!('ua', '2026-12-23T09:00:00Z');
    await supabaseBackend().setLocked!('ua', null);
    expect(state.updates).toEqual([
      { values: { locked_at: '2026-12-23T09:00:00Z' }, uid: 'ua' },
      { values: { locked_at: null }, uid: 'ua' },
    ]);
    state.updated = [];
    await expect(supabaseBackend().setLocked!('ub', null)).rejects.toThrow(/Only the owner/);
  });

  it("the trigger's refusal is LockedProjectError, from a commit and from the bin", async () => {
    state.rpcError = REFUSAL;
    const row = { id: 'b', uid: 'ub', name: 'Bench', files: [], user_id: 'me' };
    await expect(supabaseBackend().commitProject(row as never, 4)).rejects.toBeInstanceOf(
      LockedProjectError,
    );
    state.updateError = REFUSAL;
    await expect(
      supabaseBackend().setDeleted!('ub', '2026-12-23T09:00:00Z'),
    ).rejects.toBeInstanceOf(LockedProjectError);
    // Any other failure stays an ordinary error, which the editor retries.
    state.rpcError = { message: 'network down' };
    const other = await supabaseBackend()
      .commitProject(row as never, 4)
      .catch((e: unknown) => e);
    expect(other).toBeInstanceOf(Error);
    expect(other).not.toBeInstanceOf(LockedProjectError);
  });
});
