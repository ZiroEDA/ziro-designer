// @vitest-environment happy-dom
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * A list of N encrypted projects reads their names with one request for the keys, not N.
 *
 * Measured on the live Workspace (12-24): the first project list of a visit took 5 s, every later
 * one 0.3 s. The difference was one key request per project, each after a separate call to the
 * auth server, six at a time. The Workspace showed nothing until that list arrived.
 *
 * And the sharing of one project is read from that project's row: the Workspace asks it for
 * every project it lists, and each one used to rebuild the whole account's list just to learn
 * whether the user owns it.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CloudBackend, ProjectKeyRow } from '@ziroeda/designer/src/cloud/backend.js';
import { cloudCatalog, setCloudBackend } from '@ziroeda/designer/src/cloud/cloudStore.js';
import { bytesToBase64, createAccount, encryptSecret } from '@ziroeda/designer/src/cloud/crypto.js';
import { sealMeta } from '@ziroeda/designer/src/cloud/enc_meta.js';
import {
  primeProjectKeys,
  projectKeyFor,
  setSessionKeys,
} from '@ziroeda/designer/src/cloud/session_keys.js';
import { handleRequest } from '@ziroeda/designer/src/workspace_bridge/handlers.js';

const FAST = { opsLimit: 1, memLimitKiB: 1024 };
const ME = 'user-me';
const UID = (n: number): string =>
  `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const NAMES = ['Amp', 'Bench', 'Clock', 'Dial', 'Echo', 'Fuse', 'Gate', 'Hub', 'Ion'];

type Account = Awaited<ReturnType<typeof createAccount>>['keys'];
let account: Account;
let other: Account;

/** Each project's key, its key row under the master key, and its row with the sealed name. */
async function world(keys: Account) {
  const keyRows: (ProjectKeyRow & { project_uid: string })[] = [];
  const rows: Record<string, unknown>[] = [];
  for (const [i, name] of NAMES.entries()) {
    const key = crypto.getRandomValues(new Uint8Array(32));
    keyRows.push({
      project_uid: UID(i),
      enc_key: bytesToBase64(await encryptSecret(keys.masterKey, key)),
      how: 'master',
    });
    rows.push({
      id: `p${i}`,
      uid: UID(i),
      user_id: ME,
      version: 1,
      name: null,
      enc_meta: await sealMeta(key, { v: 1, name, files: [] }),
      updated_at: null,
    });
  }
  return { keyRows, rows };
}

/** A backend counting what the key path asks of it. */
function fake(w: Awaited<ReturnType<typeof world>>, over: Partial<CloudBackend> = {}) {
  const asked = { one: [] as string[], all: 0 };
  const be = {
    async listCatalog() {
      return w.rows;
    },
    async getProjectKey(uid: string) {
      asked.one.push(uid);
      return w.keyRows.find((k) => k.project_uid === uid) ?? null;
    },
    async listProjectKeys() {
      asked.all++;
      return w.keyRows;
    },
    ...over,
  };
  return { be: be as unknown as CloudBackend, asked };
}

beforeEach(async () => {
  account ??= (await createAccount('pw', FAST)).keys;
  other ??= (await createAccount('pw2', FAST)).keys;
  setSessionKeys(account, ME);
});

afterEach(() => {
  setCloudBackend(null);
  setSessionKeys(null);
});

describe('the keys of a project list', () => {
  it('are read in one request, and every name opens without asking for a key by itself', async () => {
    const w = await world(account);
    const { be, asked } = fake(w);
    setCloudBackend(be);
    const names = (await cloudCatalog()).map((r) => r.name);
    expect(names).toEqual(NAMES);
    expect(asked.all).toBe(1);
    expect(asked.one).toEqual([]);
  });

  it('still open one by one on a server that cannot list them, or when the list fails', async () => {
    const w = await world(account);
    const none = fake(w, { listProjectKeys: undefined });
    setCloudBackend(none.be);
    expect((await cloudCatalog()).map((r) => r.name)).toEqual(NAMES);
    expect(none.asked.one).toHaveLength(NAMES.length);

    setSessionKeys(account, ME); // an empty cache again
    const failing = fake(w, {
      async listProjectKeys() {
        throw new Error('timeout');
      },
    });
    setCloudBackend(failing.be);
    expect((await cloudCatalog()).map((r) => r.name)).toEqual(NAMES);
    expect(failing.asked.one).toHaveLength(NAMES.length);
  });

  it('leave a key sealed to the user, and one that does not open, to be read by itself', async () => {
    const w = await world(account);
    w.keyRows[0] = { ...w.keyRows[0]!, how: 'sealed' };
    w.keyRows[1] = { ...w.keyRows[1]!, enc_key: bytesToBase64(new Uint8Array(60)) };
    const { be, asked } = fake(w, {
      // The sealed one is not a key that opens here; null, as a share nobody sealed for us.
      async getProjectKey(uid: string) {
        asked.one.push(uid);
        return null;
      },
    });
    await primeProjectKeys(be);
    expect(await projectKeyFor(be, ME, UID(0))).toBeNull();
    expect(await projectKeyFor(be, ME, UID(1))).toBeNull();
    expect(await projectKeyFor(be, ME, UID(2))).not.toBeNull();
    expect(asked.one).toEqual([UID(0), UID(1)]);
  });

  it('are not kept when the account changes while they are being read', async () => {
    const w = await world(account);
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const { be, asked } = fake(w, {
      async listProjectKeys() {
        await gate;
        return w.keyRows;
      },
    });
    const priming = primeProjectKeys(be);
    setSessionKeys(other, 'user-other');
    release();
    await priming;
    // The other account's cache holds none of them: its first read asks the server.
    await projectKeyFor(be, 'user-other', UID(3)).catch(() => null);
    expect(asked.one).toEqual([UID(3)]);
  });

  it('are not asked for while the account is locked', async () => {
    setSessionKeys(null);
    const w = await world(account);
    const { be, asked } = fake(w);
    await primeProjectKeys(be);
    expect(asked.all).toBe(0);
  });
});

describe("a project's sharing", () => {
  const ctx = { session: () => ({ signedIn: true, user: { id: ME } }) } as never;
  const sharing = (owner: string | null, catalog: () => Promise<never>) =>
    ({
      async getProject() {
        return owner ? { id: 'p1', uid: UID(1), user_id: owner, link_access: null } : null;
      },
      async projectRoster() {
        return [];
      },
      async pendingInvites() {
        return [];
      },
      listCatalog: catalog,
    }) as never;
  const notTheList = async (): Promise<never> => {
    throw new Error('the whole list was read for one project');
  };

  it("says who owns it from the project's own row, without reading the whole list", async () => {
    setSessionKeys(null);
    setCloudBackend(sharing(ME, notTheList));
    expect(await handleRequest(ctx, { op: 'sharing', uid: UID(1) })).toMatchObject({
      isOwner: true,
    });
    setCloudBackend(sharing('user-2', notTheList));
    expect(await handleRequest(ctx, { op: 'sharing', uid: UID(1) })).toMatchObject({
      isOwner: false,
    });
  });

  it('is refused for a project the server does not show this user', async () => {
    setSessionKeys(null);
    setCloudBackend(sharing(null, notTheList));
    await expect(handleRequest(ctx, { op: 'sharing', uid: UID(1) })).rejects.toThrow(
      'That project is not in this account.',
    );
  });
});
