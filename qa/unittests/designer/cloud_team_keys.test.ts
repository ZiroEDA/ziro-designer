// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * Teams hand out keys from the project owner's device (designer/src/cloud/teams.ts): the server
 * makes people members of a team's projects, but only a key holder can let them open one. What
 * the server asks for (`my_team_key_work`, 20261223140000_teams.sql) is done here - sealed to
 * the people who joined, rotated where somebody left - and checked by opening the project as each
 * of them, with real keys.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  CloudBackend,
  ProjectKeyRow,
  ProjectRow,
} from '@ziroeda/designer/src/cloud/backend.js';
import { cloudGet, cloudUpsert, setCloudBackend } from '@ziroeda/designer/src/cloud/cloudStore.js';
import { createAccount } from '@ziroeda/designer/src/cloud/crypto.js';
import {
  forgetCachedProjectKey,
  projectKeyFor,
  setSessionKeys,
  shareProjectKeyWith,
} from '@ziroeda/designer/src/cloud/session_keys.js';
import { syncTeamKeys } from '@ziroeda/designer/src/cloud/teams.js';

const FAST = { opsLimit: 1, memLimitKiB: 1024 };
const OWNER = 'user-owner';
const JOINED = 'user-joined';
const LEFT = 'user-left';
const NOKEY = 'user-without-account-keys';
const UID = '22222222-2222-4222-8222-222222222222';

const b64 = (s: string): string => Buffer.from(s, 'utf8').toString('base64');
const text = (b64s: string): string => Buffer.from(b64s, 'base64').toString('utf8');

const project = (files: Record<string, string>) => ({
  id: 'p1',
  name: 'Team board',
  createdAt: 1_000,
  updatedAt: 2_000,
  cloudUid: UID,
  cloudOwnerId: OWNER,
  cloudRole: 'owner' as const,
  files: Object.entries(files).map(([name, t]) => ({ name, gzB64: b64(t) })),
});

type Work = { project_uid: string; rotate: boolean; missing: string[] };

interface Fake extends CloudBackend {
  rows: Map<string, ProjectRow>;
  objects: Map<string, Uint8Array>;
  keys: Map<string, ProjectKeyRow & { user_id: string }>;
  asUser: string;
  work: Work[];
  roster: { user_id: string; email: string; role: string; joined_at: string }[];
  publicKeys: Map<string, Uint8Array>;
  cleared: string[];
  /** The database's lock: a commit that changes the manifest is refused. */
  locked: boolean;
}

function fake(): Fake {
  const f: Fake = {
    rows: new Map(),
    objects: new Map(),
    keys: new Map(),
    asUser: OWNER,
    work: [],
    roster: [],
    publicKeys: new Map(),
    cleared: [],
    locked: false,
    async listProjects() {
      return [...f.rows.values()].map((r) => ({
        id: r.id,
        version: r.version ?? 1,
        uid: r.uid,
        user_id: r.user_id,
      }));
    },
    async getProject(id, uid) {
      return (uid ? [...f.rows.values()].find((r) => r.uid === uid) : f.rows.get(id)) ?? null;
    },
    async commitProject(row, base) {
      const cur = f.rows.get(row.id);
      if (f.locked && cur && cur.enc_meta !== row.enc_meta)
        throw new Error('Project locked. Please unlock before operation.');
      if (base <= 0 ? cur !== undefined : cur === undefined || cur.version !== base) return null;
      const version = base <= 0 ? 1 : base + 1;
      f.rows.set(row.id, { ...row, version });
      return version;
    },
    async deleteProject(id) {
      f.rows.delete(id);
    },
    async putObject(path, bytes) {
      f.objects.set(path, bytes);
    },
    async getObject(path) {
      const b = f.objects.get(path);
      if (!b) throw new Error(`no such object ${path}`);
      return b;
    },
    async hasObject(path) {
      return f.objects.has(path);
    },
    async removeObjects(paths) {
      for (const p of paths) f.objects.delete(p);
    },
    async getProjectKey(projectUid) {
      const r = f.keys.get(`${projectUid}:${f.asUser}`);
      return r ? { enc_key: r.enc_key, how: r.how } : null;
    },
    async putProjectKey(projectUid, userId, encKey, how) {
      f.keys.set(`${projectUid}:${userId}`, { user_id: userId, enc_key: encKey, how });
    },
    async deleteProjectKey(projectUid, userId) {
      f.keys.delete(`${projectUid}:${userId}`);
    },
    async publicKeysOf(ids) {
      return new Map(
        ids.flatMap((id) => (f.publicKeys.has(id) ? [[id, f.publicKeys.get(id)!]] : [])),
      );
    },
    async projectRoster() {
      return f.roster;
    },
    async teamKeyWork() {
      return f.work;
    },
    async clearKeyRotation(uid) {
      f.cleared.push(uid);
      f.work = f.work.filter((w) => w.project_uid !== uid);
    },
  };
  return f;
}

const person = (user_id: string, role: string) => ({
  user_id,
  email: `${user_id}@example.invalid`,
  role,
  joined_at: '2026-12-23T00:00:00Z',
});

let f: Fake;
let owner: Awaited<ReturnType<typeof createAccount>>;
let joined: Awaited<ReturnType<typeof createAccount>>;
let left: Awaited<ReturnType<typeof createAccount>>;

/** The project as `who` opens it on their own device, or the error they get. */
async function openAs(who: string, keys: Awaited<ReturnType<typeof createAccount>>['keys']) {
  setSessionKeys(keys, who);
  f.asUser = who;
  forgetCachedProjectKey(UID);
  try {
    const p = await cloudGet('p1', UID);
    return text(p!.files[0]!.gzB64!);
  } catch (e) {
    return `refused: ${(e as Error).message}`;
  } finally {
    setSessionKeys(owner.keys, OWNER);
    f.asUser = OWNER;
    forgetCachedProjectKey(UID);
  }
}

beforeEach(async () => {
  f = fake();
  setCloudBackend(f);
  owner = await createAccount('owner pw', FAST);
  joined = await createAccount('joined pw', FAST);
  left = await createAccount('left pw', FAST);
  f.publicKeys.set(JOINED, joined.keys.publicKey);
  f.publicKeys.set(LEFT, left.keys.publicKey);
  setSessionKeys(owner.keys, OWNER);
  await cloudUpsert(OWNER, project({ 'board.kicad_pcb': 'BOARD' }));
});
afterEach(() => {
  setSessionKeys(null);
  setCloudBackend(null);
});

describe("the owner's device hands out a team project's key", () => {
  it('to somebody who joined the team: they can open it afterwards, not before', async () => {
    expect(await openAs(JOINED, joined.keys)).toMatch(/refused: .*no key to project/);
    f.work = [{ project_uid: UID, rotate: false, missing: [JOINED] }];

    const report = await syncTeamKeys(f);

    expect(report).toEqual({ sealed: 1, rotated: 0, deferred: 0 });
    expect(f.keys.get(`${UID}:${JOINED}`)?.how).toBe('sealed');
    expect(await openAs(JOINED, joined.keys)).toBe('BOARD');
  });

  it('skips somebody with no account keys yet, and seals the rest', async () => {
    f.work = [{ project_uid: UID, rotate: false, missing: [NOKEY, JOINED] }];
    expect(await syncTeamKeys(f)).toEqual({ sealed: 1, rotated: 0, deferred: 0 });
    expect(f.keys.has(`${UID}:${NOKEY}`)).toBe(false);
    expect(f.keys.has(`${UID}:${JOINED}`)).toBe(true);
  });

  it('a new key after somebody left: they open nothing, everybody still on it does', async () => {
    const key = (await projectKeyFor(f, OWNER, UID))!;
    await shareProjectKeyWith(f, UID, key, { userId: LEFT, publicKey: left.keys.publicKey });
    await shareProjectKeyWith(f, UID, key, { userId: JOINED, publicKey: joined.keys.publicKey });
    expect(await openAs(LEFT, left.keys)).toBe('BOARD');
    // What the server did when they left the team: membership and key row gone, rotation asked.
    f.keys.delete(`${UID}:${LEFT}`);
    f.roster = [person(OWNER, 'owner'), person(JOINED, 'editor')];
    f.work = [{ project_uid: UID, rotate: true, missing: [] }];
    const before = f.rows.get('p1')!.enc_meta;

    expect(await syncTeamKeys(f)).toEqual({ sealed: 0, rotated: 1, deferred: 0 });

    expect(f.rows.get('p1')!.enc_meta).not.toBe(before);
    expect(f.cleared).toEqual([UID]);
    // Even handed back the key row they had, the one who left opens nothing written now.
    await shareProjectKeyWith(f, UID, key, { userId: LEFT, publicKey: left.keys.publicKey });
    expect(await openAs(LEFT, left.keys)).toMatch(/^refused/);
    expect(await openAs(JOINED, joined.keys)).toBe('BOARD');
    expect(await openAs(OWNER, owner.keys)).toBe('BOARD');
  });

  it('a locked project keeps its rotation for later, and the others are still done', async () => {
    const OTHER = '33333333-3333-4333-8333-333333333333';
    f.locked = true;
    f.roster = [person(OWNER, 'owner')];
    f.work = [
      { project_uid: UID, rotate: true, missing: [] },
      { project_uid: OTHER, rotate: false, missing: [] },
    ];
    expect(await syncTeamKeys(f)).toEqual({ sealed: 0, rotated: 0, deferred: 1 });
    expect(f.cleared).toEqual([]);
    expect(f.work.map((w) => w.project_uid)).toContain(UID);
  });

  it('does nothing while the account is locked: no key, nothing to seal with', async () => {
    setSessionKeys(null);
    f.work = [{ project_uid: UID, rotate: false, missing: [JOINED] }];
    expect(await syncTeamKeys(f)).toEqual({ sealed: 0, rotated: 0, deferred: 0 });
    expect(f.keys.has(`${UID}:${JOINED}`)).toBe(false);
  });
});
