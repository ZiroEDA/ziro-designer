// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * The Supabase implementation of {@link CloudBackend}.
 *
 * This is the **only** file that knows Supabase's `{ data, error }` convention,
 * and its whole job is to turn it into "resolve or reject". That convention is
 * what cost us eleven projects: `storage.upload()` and `storage.download()`
 * report failure in a returned field, an `await` on them succeeds either way,
 * and the caller that forgets to read `error` cannot tell a stored file from a
 * lost one. Confining the translation to one short file means there is exactly
 * one place to get it right, and it is small enough to audit at a glance.
 *
 * Nothing here contains sync logic. Everything above it works against the
 * interface, so it can be tested against a backend that fails on demand.
 */

import { supabase } from '../auth/supabaseClient.js';
import {
  type CatalogRow,
  type CloudBackend,
  type FolderRow,
  isLockRefusal,
  LockedProjectError,
  type ProjectRow,
  type RowFile,
  type SettingsRow,
  type TeamRow,
} from './backend.js';
import { base64ToBytes } from './crypto.js';

/**
 * Bucket for file blobs. Without it there is no object store to address, and
 * `cloudStore` stays on the inline row shape.
 */
export const BUCKET: string =
  (import.meta.env.VITE_SUPABASE_STORAGE_BUCKET as string | undefined) || '';

/** A Supabase `{ data, error }` result, unwrapped or thrown. */
function unwrap<T>(r: { data: T; error: { message?: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}: ${r.error.message ?? String(r.error)}`);
  return r.data;
}

/**
 * True when an upload failed only because the object is already there.
 *
 * Not an error for us: paths are content hashes, so an existing object at the
 * path already holds exactly the bytes we were about to write.
 */
/**
 * PostgREST's answer to a select naming a column this database does not have yet - a migration
 * not run. Only this falls back; an expired token or a network failure must still reject.
 */
function isMissingColumn(error: { code?: string; message?: string }): boolean {
  return error.code === '42703' || /column .* does not exist/i.test(error.message ?? '');
}

/** A database without the table yet: PostgREST's "not in the schema cache", or Postgres's own. */
function isMissingTable(error: { code?: string; message?: string }): boolean {
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    /relation .* does not exist|could not find the table/i.test(error.message ?? '')
  );
}

function isAlreadyExists(error: { message?: string; statusCode?: string } | null): boolean {
  if (!error) return false;
  const msg = (error.message ?? '').toLowerCase();
  return error.statusCode === '409' || msg.includes('already exists') || msg.includes('duplicate');
}

/** So a database without the history migration says so once, not every save. */
let warnedNoHistory = false;

/**
 * What `info( path )` says about whether an object exists. A missing object
 * comes back as HTTP 400 with `{"statusCode":"404","code":"NoSuchKey"}` in the
 * body (measured on production, 11-04; newer storage answers 404 itself). Any
 * other failure is a failure to *ask*, not an answer: reporting "absent" would
 * only cost a re-upload, but reporting "present" would let a commit reference
 * an object nobody has seen - so it throws.
 */
export function statAnswer(
  aPath: string,
  aData: unknown,
  aError: { message: string; status?: number; statusCode?: string } | null,
): boolean {
  if (!aError) return aData !== null && aData !== undefined;

  if (aError.status === 404 || aError.statusCode === '404' || aError.statusCode === 'NoSuchKey')
    return false;

  throw new Error(`stat ${aPath}: ${aError.message}`);
}

export function supabaseBackend(): CloudBackend {
  const db = supabase;
  if (!db) throw new Error('supabaseBackend: Supabase is not configured');
  const store = () => {
    if (!BUCKET) throw new Error('supabaseBackend: no storage bucket configured');
    return db.storage.from(BUCKET);
  };

  /**
   * The signed-in user's id, from the session this client already holds. getUser() asks the
   * auth server every time - a round trip before each query that only narrows itself to the
   * user's own rows. The server checks the token whatever the id says.
   */
  const me = async (): Promise<string | undefined> =>
    (await db.auth.getSession()).data.session?.user.id;

  return {
    async listProjects() {
      // `uid` and `user_id` come back because this listing now spans two
      // accounts: row-level security returns projects shared with the signed-in
      // user alongside their own, and `id` alone cannot tell them apart.
      let withIdentity = await db
        .from('projects')
        .select('id, uid, user_id, version, enc_meta, deleted_at, locked_at');
      // A database without the lock migration has no `locked_at`, and nothing is locked there.
      if (withIdentity.error && isMissingColumn(withIdentity.error))
        withIdentity = await db
          .from('projects')
          .select('id, uid, user_id, version, enc_meta, deleted_at');
      // A database without the Recycle Bin migration has no `deleted_at`, and nothing is binned
      // there: ask again without it rather than fall all the way to the legacy listing below,
      // which drops `uid` and `user_id` and would read every shared row as the user's own.
      if (withIdentity.error && isMissingColumn(withIdentity.error))
        withIdentity = await db.from('projects').select('id, uid, user_id, version, enc_meta');
      if (!withIdentity.error) {
        return (
          (withIdentity.data ?? []) as unknown as {
            id: string;
            version: number;
            uid?: string;
            user_id?: string;
            enc_meta?: string | null;
            deleted_at?: string | null;
            locked_at?: string | null;
          }[]
        ).map(({ enc_meta, deleted_at, locked_at, ...r }) => ({
          ...r,
          encrypted: enc_meta != null,
          ...(deleted_at ? { deleted: true } : {}),
          ...(locked_at ? { locked: true } : {}),
        }));
      }

      // A database whose `uid` migration has not been run has no such column,
      // and PostgREST answers a select that names one with an error rather than
      // by ignoring it. Without this fallback, deploying the code before
      // running the migration takes cloud sync down for **every** account:
      // `cloudListMeta` is the first thing a sign-in does, and the whole
      // reconcile fails on it.
      //
      // Narrow on purpose. Only "that column does not exist" falls back; an
      // expired token or a network failure must still reject, because a
      // listing that quietly returns fewer projects than the account has is
      // exactly the shape that makes a sync push a stale copy over a good one.
      if (!isMissingColumn(withIdentity.error))
        throw new Error(`list projects: ${withIdentity.error.message}`);

      const legacy = unwrap(await db.from('projects').select('id, version'), 'list projects');
      // No `uid` and no `user_id`, which is what the sync layer already reads as
      // "every visible row is this user's own" — true, on a database that
      // cannot share anything.
      return (legacy ?? []) as { id: string; version: number }[];
    },

    async listCatalog() {
      // No fallback: a database without these columns answers with an error, and the caller
      // then lists what is on the device, as it did before this existed.
      let res = await db
        .from('projects')
        .select(
          'id, uid, user_id, version, name, enc_meta, updated_at, deleted_at, locked_at, archived_at, team_id, team_library',
        );
      // Before the team libraries migration: no row is a team's library.
      if (res.error && isMissingColumn(res.error))
        res = await db
          .from('projects')
          .select(
            'id, uid, user_id, version, name, enc_meta, updated_at, deleted_at, locked_at, archived_at',
          );
      // Before the archive migration: nothing is archived, so the rows without that column.
      if (res.error && isMissingColumn(res.error))
        res = await db
          .from('projects')
          .select('id, uid, user_id, version, name, enc_meta, updated_at, deleted_at, locked_at');
      // Before the lock migration: nothing is locked, so the rows without that column.
      if (res.error && isMissingColumn(res.error))
        res = await db
          .from('projects')
          .select('id, uid, user_id, version, name, enc_meta, updated_at, deleted_at');
      // Before the Recycle Bin migration: nothing is binned, so the rows without the column.
      if (res.error && isMissingColumn(res.error))
        res = await db
          .from('projects')
          .select('id, uid, user_id, version, name, enc_meta, updated_at');
      if (res.error) throw new Error(`list catalog: ${res.error.message}`);
      return (res.data ?? []) as unknown as CatalogRow[];
    },

    async getProject(id, uid) {
      // By `uid` whenever the caller knows it. `.eq('id', id)` can now match two
      // visible rows — one of the user's own and one shared with them under the
      // same browser-local id — and `maybeSingle()` answers that with an error,
      // so addressing by a local id is not merely ambiguous but broken.
      const q = uid
        ? db.from('projects').select('*').eq('uid', uid)
        : db.from('projects').select('*').eq('id', id);
      const rows = unwrap(await q, `read project ${uid ?? id}`) as ProjectRow[] | null;
      return (rows ?? [])[0] ?? null;
    },

    async listMemberships() {
      // Own rows only. The roster policy deliberately shows every member of a
      // project to every other member, so without this filter a user on a
      // three-person project reads back two roles that are not theirs.
      const id = await me();
      if (!id) return [];
      const { data, error } = await db
        .from('project_members')
        .select('project_uid, role')
        .eq('user_id', id);
      // A database without the membership migration has no such table, and the
      // answer there is the true one: this user is a member of nothing.
      if (error) return [];
      return (data ?? []) as { project_uid: string; role: string }[];
    },

    async commitProject(row, base) {
      // The compare-and-swap lives in Postgres, not here, because it has to be
      // one statement. Read-then-write from the browser is the same race with
      // more steps: two devices both read version 4 and both write 5.
      //
      // `updated_at` is deliberately not sent. The function stamps it from the
      // server's clock, and the whole reason this RPC exists is that a client's
      // clock had no business deciding anything.
      const { data, error } = await db.rpc('commit_project', {
        p_id: row.id,
        p_name: row.name,
        p_files: row.files,
        p_base: base,
        // Names the project directly when it is one this user does not own.
        // Without it the function looks for *the caller's own* row of that id,
        // finds nothing, and reports the caller stale — which reads as a
        // conflict rather than as "you were editing someone else's project".
        ...(row.uid ? { p_uid: row.uid } : {}),
        // The encrypted name and manifest. Null keeps a plaintext row plaintext.
        p_enc_meta: row.enc_meta ?? null,
      });
      // Locked by its owner: refused by the database, and nothing to retry until it is unlocked.
      if (error && isLockRefusal(error.message)) throw new LockedProjectError();
      if (error) throw new Error(`commit project ${row.id}: ${error.message}`);
      // Null is the contract's "you are stale", not a failure to write.
      return data === null || data === undefined ? null : Number(data);
    },

    async deleteProject(id) {
      const { error } = await db.from('projects').delete().eq('id', id);
      if (error) throw new Error(`delete project ${id}: ${error.message}`);
    },

    async setDeleted(uid, at) {
      // Asks for the row back, because an UPDATE that row-level security filters to nothing is
      // not an error: a project this user does not own would be "binned" in silence and stay.
      const { data, error } = await db
        .from('projects')
        .update({ deleted_at: at })
        .eq('uid', uid)
        .select('uid');
      if (error && isLockRefusal(error.message)) throw new LockedProjectError();
      if (error) throw new Error(`${at ? 'bin' : 'restore'} ${uid}: ${error.message}`);
      if (!data?.length) throw new Error('Only the owner of a project can delete or restore it.');
    },

    async setLocked(uid, at) {
      // Asks for the row back, as setDeleted does: an UPDATE that row-level security filters to
      // nothing is not an error, and a project this user cannot write would "lock" in silence.
      const { data, error } = await db
        .from('projects')
        .update({ locked_at: at })
        .eq('uid', uid)
        .select('uid');
      if (error) throw new Error(`${at ? 'lock' : 'unlock'} ${uid}: ${error.message}`);
      if (!data?.length) throw new Error('Only the owner of a project can lock or unlock it.');
    },

    async setArchived(uid, at) {
      // Locked with it, in the one write: the database refuses an archived row that is not
      // locked, so neither half can land alone.
      const { data, error } = await db
        .from('projects')
        .update({ archived_at: at, locked_at: at })
        .eq('uid', uid)
        .select('uid');
      if (error) throw new Error(`${at ? 'archive' : 'unarchive'} ${uid}: ${error.message}`);
      if (!data?.length)
        throw new Error('Only the owner of a project can archive or unarchive it.');
    },

    async setLinkAccess(uid, role) {
      // The owner-only rule is a trigger in the database
      // (`projects_freeze_identity`), not a check here: an editor holds UPDATE
      // on the row through `projects_update_editor`, so nothing client-side
      // could be relied on to stop them.
      const { error } = await db.from('projects').update({ link_access: role }).eq('uid', uid);
      if (error) throw new Error(`share ${uid}: ${error.message}`);
    },

    async projectRoster(uid) {
      const { data, error } = await db.rpc('project_roster', { p_uid: uid });
      if (error) throw new Error(`read the people on ${uid}: ${error.message}`);
      return (data ?? []) as {
        user_id: string;
        email: string;
        role: string;
        joined_at: string;
      }[];
    },

    async setMemberRole(uid, userId, role) {
      const { error } = await db
        .from('project_members')
        .update({ role })
        .eq('project_uid', uid)
        .eq('user_id', userId);
      if (error) throw new Error(`change a role on ${uid}: ${error.message}`);
    },

    async removeMember(uid, userId) {
      const { error } = await db
        .from('project_members')
        .delete()
        .eq('project_uid', uid)
        .eq('user_id', userId);
      if (error) throw new Error(`remove somebody from ${uid}: ${error.message}`);
    },

    async inviteByEmail(uid, email, role) {
      const id = await me();
      if (!id) throw new Error('sign in to invite somebody');
      // Lower-cased because that is what redemption compares against, and an
      // address typed with a capital would otherwise never match.
      const { error } = await db.from('project_invites').insert({
        project_uid: uid,
        email: email.trim().toLowerCase(),
        role,
        created_by: id,
      });
      if (error) throw new Error(`invite ${email}: ${error.message}`);
    },

    async pendingInvites(uid) {
      const { data, error } = await db
        .from('project_invites')
        .select('token, email, role, revoked, uses, max_uses')
        .eq('project_uid', uid)
        .eq('revoked', false)
        .not('email', 'is', null);
      // No such table, or not the owner: either way there is nothing to show,
      // and an owner-only list is not worth failing a whole panel over.
      if (error) return [];
      return (data ?? [])
        .filter((r) => {
          const row = r as { uses?: number; max_uses?: number | null };
          // Spent, so no longer pending. A null `max_uses` is unlimited.
          return row.max_uses == null || (row.uses ?? 0) < row.max_uses;
        })
        .map((r) => r as { token: string; email: string; role: string });
    },

    async revokeInvite(token) {
      const { error } = await db
        .from('project_invites')
        .update({ revoked: true })
        .eq('token', token);
      if (error) throw new Error(`withdraw an invitation: ${error.message}`);
    },

    async openByLink(uid) {
      const { data, error } = await db.rpc('join_project_by_link', { p_uid: uid });
      if (error) throw new Error(error.message);
      return (data as string | null) ?? null;
    },

    async redeemInvite(token) {
      const { data, error } = await db.rpc('redeem_project_invite', { p_token: token });
      // Every refusal the function makes arrives as one message, deliberately:
      // it does not distinguish "expired" from "no such token", because doing
      // so would tell somebody probing which tokens are real.
      if (error) throw new Error(error.message);
      const row = (data as { project_uid: string; role: string }[] | null)?.[0];
      return row ?? null;
    },

    async leaveProject(uid) {
      const id = await me();
      if (!id) throw new Error(`leave project ${uid}: not signed in`);
      // The `project_members_leave` policy permits exactly this row and no
      // other, so a user can always show themselves out and can never remove
      // anybody else.
      const { error } = await db
        .from('project_members')
        .delete()
        .eq('project_uid', uid)
        .eq('user_id', id);
      if (error) throw new Error(`leave project ${uid}: ${error.message}`);
    },

    async putObject(path, bytes) {
      const { error } = await store().upload(path, bytes as BlobPart, {
        // Never overwrite. The path is the hash of the content, so an existing
        // object is already the bytes we want, and refusing the write is how a
        // content-addressed store stays incapable of losing anything.
        upsert: false,
        contentType: 'application/gzip',
      });
      if (error && !isAlreadyExists(error)) throw new Error(`upload ${path}: ${error.message}`);
    },

    async getObject(path) {
      const { data, error } = await store().download(path);
      if (error || !data) throw new Error(`download ${path}: ${error?.message ?? 'no data'}`);
      return new Uint8Array(await data.arrayBuffer());
    },

    async hasObject(path) {
      // `info()`: one row, looked up by its exact name.
      //
      // Not `exists()`: that HEADs the object and storage-js maps both 400 and
      // 404 to "absent", and this project's storage answers a missing object
      // with HTTP 400 (the 404 is in the body) - so an exists() that failed for
      // any other reason also read as missing, and the commit verification
      // refused every push. info() returns that body, and only NoSuchKey is
      // "absent".
      //
      // Not a listing (`list( dir, { search } )`) either, which this was until
      // 11-04: Supabase's storage update moved list() onto a new
      // storage.search that averaged 6.3 s a call here against 89 ms before,
      // and with a push asking once per blob the database ran out of
      // connections - every list answered 544, and nobody could back up.
      // Measured on production the same day: info() 150-200 ms either way.
      const { data, error } = await store().info(path);
      return statAnswer(path, data, error);
    },

    async getProjectKey(projectUid) {
      const { data, error } = await db
        .from('project_keys')
        .select('enc_key, how')
        .eq('project_uid', projectUid)
        .eq('user_id', (await me()) ?? '')
        .maybeSingle<{ enc_key: string; how: 'master' | 'sealed' }>();
      if (error) throw new Error(`project key ${projectUid}: ${error.message}`);
      return data;
    },
    async listProjectKeys() {
      // The user's own rows only: the policy also shows an owner the rows sealed to their
      // members, which this user cannot open.
      const id = await me();
      if (!id) return [];
      const { data, error } = await db
        .from('project_keys')
        .select('project_uid, enc_key, how')
        .eq('user_id', id);
      if (error) throw new Error(`project keys: ${error.message}`);
      return (data ?? []) as { project_uid: string; enc_key: string; how: 'master' | 'sealed' }[];
    },
    async putProjectKey(projectUid, userId, encKey, how) {
      const { error } = await db
        .from('project_keys')
        .upsert({ project_uid: projectUid, user_id: userId, enc_key: encKey, how });
      if (error) throw new Error(`project key ${projectUid}: ${error.message}`);
    },
    async accountDeletionSummary() {
      const { data, error } = await db.rpc('account_deletion_summary');
      if (error) throw new Error(`account deletion summary: ${error.message}`);
      const row = (Array.isArray(data) ? data[0] : data) as
        | { projects: number | string; people: number | string }
        | undefined;
      return { projects: Number(row?.projects ?? 0), people: Number(row?.people ?? 0) };
    },
    async deleteAccount(reason, feedback) {
      const { error } = await db.rpc('delete_my_account', {
        p_reason: reason,
        p_feedback: feedback,
      });
      if (error) throw new Error(`delete account: ${error.message}`);
    },
    async deleteProjectKey(projectUid, userId) {
      const { error } = await db
        .from('project_keys')
        .delete()
        .eq('project_uid', projectUid)
        .eq('user_id', userId);
      if (error) throw new Error(`project key ${projectUid}: ${error.message}`);
    },
    async listTeams() {
      const read = (columns: string) => db.from('teams').select(columns).order('created_at');
      let { data, error } = await read('id, name, intro, owner_id, created_at, avatar');
      // A database without team pictures yet: the teams, without.
      if (error && isMissingColumn(error))
        ({ data, error } = await read('id, name, intro, owner_id, created_at'));
      if (error) throw new Error(`read your teams: ${error.message}`);
      const teams = (data ?? []) as unknown as Omit<TeamRow, 'people'>[];
      return Promise.all(
        teams.map(async (t) => {
          const r = await db.rpc('team_roster', { p_team: t.id });
          if (r.error) throw new Error(`read the people on ${t.name}: ${r.error.message}`);
          return { ...t, people: (r.data ?? []) as TeamRow['people'] };
        }),
      );
    },

    async createTeam(name, intro) {
      const { data, error } = await db.rpc('create_team', { p_name: name, p_intro: intro });
      if (error) throw new Error(error.message);
      return data as string;
    },

    async updateTeam(id, patch) {
      const { data, error } = await db.from('teams').update(patch).eq('id', id).select('id');
      if (error) throw new Error(error.message);
      if (!data?.length) throw new Error('Only the owner of a team can change it.');
    },

    async deleteTeam(id) {
      const { data, error } = await db.from('teams').delete().eq('id', id).select('id');
      if (error) throw new Error(error.message);
      if (!data?.length) throw new Error('Only the owner of a team can delete it.');
    },

    async teamInvites(id) {
      const { data, error } = await db
        .from('team_invites')
        .select('email, role, created_at')
        .eq('team_id', id)
        .order('created_at');
      if (error) throw new Error(error.message);
      return (data ?? []) as { email: string; role: string; created_at: string }[];
    },

    async inviteToTeam(id, email, role) {
      const { error } = await db
        .from('team_invites')
        .upsert(
          { team_id: id, email: email.trim().toLowerCase(), role },
          { onConflict: 'team_id,email' },
        );
      if (error) throw new Error(error.message);
    },

    async revokeTeamInvite(id, email) {
      const { error } = await db.from('team_invites').delete().eq('team_id', id).eq('email', email);
      if (error) throw new Error(error.message);
    },

    async setTeamRole(id, userId, role) {
      const { data, error } = await db
        .from('team_members')
        .update({ role })
        .eq('team_id', id)
        .eq('user_id', userId)
        .select('user_id');
      if (error) throw new Error(error.message);
      if (!data?.length) throw new Error("Only the team's owner can change roles.");
    },

    async removeFromTeam(id, userId) {
      const { data, error } = await db
        .from('team_members')
        .delete()
        .eq('team_id', id)
        .eq('user_id', userId)
        .select('user_id');
      if (error) throw new Error(error.message);
      if (!data?.length) throw new Error('That person could not be taken off this team.');
    },

    async myTeamInvites() {
      const { data, error } = await db.rpc('my_team_invites');
      if (error) throw new Error(error.message);
      return (data ?? []) as {
        team_id: string;
        team_name: string;
        invited_by_email: string | null;
        role: string;
      }[];
    },

    async acceptTeamInvite(id) {
      const { error } = await db.rpc('accept_team_invite', { p_team: id });
      if (error) throw new Error(error.message);
    },

    async declineTeamInvite(id) {
      const { error } = await db.rpc('decline_team_invite', { p_team: id });
      if (error) throw new Error(error.message);
    },

    async setProjectTeam(uid, teamId, folderId) {
      const { data, error } = await db
        .from('projects')
        .update(
          folderId === undefined ? { team_id: teamId } : { team_id: teamId, folder_id: folderId },
        )
        .eq('uid', uid)
        .select('uid');
      if (error)
        throw new Error(
          isLockRefusal(error.message) ? new LockedProjectError().message : error.message,
        );
      if (!data?.length) throw new Error('Only the owner of a project can move it to a team.');
    },

    async projectTeams() {
      const placed = await db
        .from('projects')
        .select('uid, team_id, folder_id')
        .or('team_id.not.is.null,folder_id.not.is.null');
      if (!placed.error)
        return (placed.data ?? []) as {
          uid: string;
          team_id: string | null;
          folder_id: string | null;
        }[];
      if (!isMissingColumn(placed.error)) throw new Error(placed.error.message);
      // A database without folders yet: the teams alone.
      const { data, error } = await db
        .from('projects')
        .select('uid, team_id')
        .not('team_id', 'is', null);
      // A database without the teams migration: nothing is in a team.
      if (error) return isMissingColumn(error) ? [] : Promise.reject(new Error(error.message));
      return (data ?? []) as { uid: string; team_id: string }[];
    },

    async listFolders() {
      const { data, error } = await db
        .from('project_folders')
        .select('id, owner_id, team_id, name, description, created_at, updated_at')
        .order('created_at');
      // A database without folders yet: there are none.
      if (error)
        return isMissingTable(error)
          ? []
          : Promise.reject(new Error(`read your folders: ${error.message}`));
      return (data ?? []) as FolderRow[];
    },

    async createFolder(f) {
      const { data, error } = await db
        .from('project_folders')
        .insert({ name: f.name, description: f.description, team_id: f.teamId })
        .select('id')
        .single();
      if (error)
        throw new Error(
          /row-level security/i.test(error.message)
            ? 'Only the people who work on a team can make it a folder.'
            : error.message,
        );
      return (data as { id: string }).id;
    },

    async updateFolder(id, patch) {
      const { data, error } = await db
        .from('project_folders')
        .update(patch)
        .eq('id', id)
        .select('id');
      if (error) throw new Error(error.message);
      if (!data?.length)
        throw new Error("Only the folder's maker, or the team's owner, can change it.");
    },

    async deleteFolder(id) {
      const { data, error } = await db.from('project_folders').delete().eq('id', id).select('id');
      if (error) throw new Error(error.message);
      if (!data?.length)
        throw new Error("Only the folder's maker, or the team's owner, can delete it.");
    },

    async setProjectFolder(uid, folderId) {
      const { data, error } = await db
        .from('projects')
        .update({ folder_id: folderId })
        .eq('uid', uid)
        .select('uid');
      if (error) throw new Error(error.message);
      if (!data?.length) throw new Error('Only the owner of a project can move it into a folder.');
    },

    async teamLibrary(teamId) {
      const { data, error } = await db
        .from('projects')
        .select('id, uid, user_id, version')
        .eq('team_id', teamId)
        .eq('team_library', true)
        .maybeSingle();
      // A database without team libraries yet: no team has one, and none can be made.
      if (error)
        return isMissingColumn(error)
          ? undefined
          : Promise.reject(new Error(`read the team's library: ${error.message}`));
      return (data as { id: string; uid: string; user_id: string; version: number } | null) ?? null;
    },

    async makeTeamLibrary(uid, teamId) {
      const { data, error } = await db
        .from('projects')
        .update({ team_id: teamId, team_library: true })
        .eq('uid', uid)
        .select('uid');
      if (error)
        throw new Error(
          isMissingColumn(error)
            ? 'Team libraries are not set up on the server yet.'
            : error.message,
        );
      if (!data?.length) throw new Error("Only the team's owner can set up its library.");
    },

    async teamKeyWork() {
      const { data, error } = await db.rpc('my_team_key_work');
      if (error) throw new Error(error.message);
      return (data ?? []) as { project_uid: string; rotate: boolean; missing: string[] }[];
    },

    async clearKeyRotation(uid) {
      const { error } = await db.from('project_key_rotations').delete().eq('project_uid', uid);
      if (error) throw new Error(error.message);
    },

    async publicKeysOf(userIds) {
      const { data, error } = await db.rpc('public_keys_of', { user_ids: userIds });
      if (error) throw new Error(`public keys: ${error.message}`);
      const out = new Map<string, Uint8Array>();
      for (const r of (data ?? []) as { user_id: string; public_key: string }[]) {
        out.set(r.user_id, base64ToBytes(r.public_key));
      }
      return out;
    },
    async listObjects(prefix) {
      // Storage lists one folder at a time and reports subfolders as entries
      // with no id; walk them. A page is 1000 entries, more than any shard.
      const out: string[] = [];
      const walk = async (dir: string): Promise<void> => {
        const { data, error } = await store().list(dir, { limit: 1000 });
        if (error) throw new Error(`list ${dir}: ${error.message}`);
        for (const e of data ?? []) {
          const path = dir ? `${dir}/${e.name}` : e.name;
          if (e.id === null || e.id === undefined) await walk(path);
          else out.push(path);
        }
      };
      await walk(prefix.replace(/\/$/, ''));
      return out;
    },
    async removeObjects(paths) {
      if (paths.length === 0) return;
      const { error } = await store().remove(paths);
      if (error) throw new Error(`remove ${paths.length} objects: ${error.message}`);
    },

    async recordVersion(userId, row) {
      // Best-effort: a database whose `manifest.sql` migration has not been run
      // has no such table, and history is additive — worth having, never worth
      // failing a sync over. The error is surfaced once so it is not invisible.
      const { error } = await db.from('project_versions').insert({
        project_id: row.id,
        // Who committed, which for a shared project is not who owns it. The
        // project itself is named by `project_uid`.
        user_id: userId,
        // Sent explicitly rather than left to the table's trigger. That trigger
        // fills it by looking up `(user_id, project_id)` in `projects`, which
        // only finds anything when the committer is the owner — so on a shared
        // project it would leave the column null, and the insert policy, having
        // no project to ask about, would refuse the row outright.
        ...(row.uid ? { project_uid: row.uid } : {}),
        name: row.name,
        files: row.files,
        enc_meta: row.enc_meta ?? null,
        committed_at: row.updated_at,
      });
      // Once per session, not per push. Every save reports the same missing
      // table, and a console that scrolls is a console nobody reads.
      if (error && !warnedNoHistory) {
        warnedNoHistory = true;
        console.warn(
          `Project history is off: ${error.message}. ` +
            'Run supabase/manifest.sql to enable version history and the recovery ' +
            'it makes possible for damaged projects.',
        );
      }
    },

    async listVersions(userId, projectId, uid) {
      // By project, not by author. `user_id` on a version row records who
      // committed it, so on a shared project filtering by it returns only the
      // versions this user happened to write and hides exactly the history a
      // recovery would need.
      const q = db.from('project_versions').select('name, files, committed_at, enc_meta');
      const { data, error } = await (uid
        ? q.eq('project_uid', uid)
        : q.eq('user_id', userId).eq('project_id', projectId)
      ).order('version_id', { ascending: false });
      // A database without the migration has no table. That is not a failure to
      // report: there simply is no history to offer, and the caller falls back.
      if (error) return [];
      return (data ?? []) as { name: string; files: RowFile[]; committed_at: string }[];
    },

    async getSettings() {
      // Rejects rather than returning []. A missing table and an expired token
      // are both errors here, and the settings sync has to tell them apart — it
      // says "run the migration" for one and nothing at all for the other. The
      // `listVersions` shortcut above (swallow and fall back) is wrong for a
      // read whose answer decides whether a *push* is safe.
      const data = unwrap(
        await db.from('user_settings').select('key, version, value, updated_at'),
        'read settings',
      );
      return (data ?? []) as SettingsRow[];
    },

    async putSettings(row) {
      // `updated_at` is not sent: the table's trigger stamps it from the
      // server's clock, and reading it back is the point of the `.select()`.
      const { data, error } = await db
        .from('user_settings')
        .upsert(row, { onConflict: 'user_id,key' })
        .select('updated_at')
        .single();
      if (error) throw new Error(`write settings ${row.key}: ${error.message}`);
      if (!data?.updated_at) throw new Error(`write settings ${row.key}: no timestamp returned`);
      return data as { updated_at: string };
    },
  };
}
