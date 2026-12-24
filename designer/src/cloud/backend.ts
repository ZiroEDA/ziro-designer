// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * The transport the cloud store talks to, as an interface.
 *
 * ### Why this exists
 *
 * The previous design called the Supabase client directly from the store, so
 * every code path that mattered ran only in a browser against a live database.
 * Nothing could exercise a *failing* transport, and that is precisely where the
 * bugs were: `supabase.storage.upload()` reports failure by returning
 * `{ data, error }` rather than throwing, the store never read `error`, and a
 * push whose every blob upload had failed reported success and then rewrote the
 * row that held the only surviving copy of the files.
 *
 * So the rule this file encodes is: **a method here either fulfils its contract
 * or rejects.** No result-object to forget to check, no empty value standing in
 * for an error. `supabaseBackend.ts` is the single place where Supabase's
 * `{ data, error }` convention is translated, and it is three dozen lines that
 * can be read in one sitting. Everything above it is ordinary logic over an
 * interface, testable against a backend that fails on demand — which is what
 * `qa/unittests/designer/cloud_store.test.ts` does.
 *
 * The same shape as `setFontProvider` and the injected face fetcher in
 * `font/outline_fonts.ts`: a path that only runs in a browser is a path
 * nobody checks.
 */

/**
 * A file in the current row shape: a name, the hash of its gzipped bytes, and
 * that blob's length.
 *
 * The hash *is* the storage key, so a manifest entry is a durable reference to
 * exact content rather than to a mutable location. See `blobStore.ts`.
 */
export interface ManifestEntry {
  name: string;
  hash: string;
  size: number;
}

/** Legacy shape: blobs base64-encoded inline in the Postgres row. */
export interface InlineFile {
  name: string;
  gzB64: string;
}

/**
 * Legacy shape: the row lists names only, blobs live at a path built from the
 * project id and the file name. This is the shape that lost data — the path is
 * mutable, so a re-push overwrites in place and a failed one leaves the row
 * pointing at nothing.
 */
export interface NamedFile {
  name: string;
}

export type RowFile = ManifestEntry | InlineFile | NamedFile;

export const isManifestEntry = (f: RowFile): f is ManifestEntry =>
  typeof (f as ManifestEntry).hash === 'string';
export const isInlineFile = (f: RowFile): f is InlineFile =>
  typeof (f as InlineFile).gzB64 === 'string';

/** A row of the `projects` table. */
export interface ProjectRow {
  id: string;
  /**
   * The project's global identity, and the only handle that means the same
   * thing in two accounts.
   *
   * `id` comes from the browser's IndexedDB and is unique on one machine, so
   * two accounts can hold different projects under the same one — which was
   * harmless while a row was reachable only by its owner, and is not now that
   * membership makes someone else's row visible. Everything that addresses a
   * project across accounts uses this; see the `projects.uid` migration.
   *
   * Absent on a row read from a database whose migration has not been run.
   */
  uid?: string;
  /**
   * The account that owns the project — not necessarily the signed-in one.
   *
   * It is also where the project's blobs live (`<user_id>/blobs/…`), so this is
   * what addresses them, for a shared project as much as for your own.
   */
  user_id?: string;
  /**
   * What this project's link is worth: `viewer`, `editor`, or null for "link
   * sharing is off". Only the owner may change it — an editor has been invited
   * to work on a board, which is not the same permission as deciding who else
   * can reach it.
   */
  link_access?: 'viewer' | 'editor' | null;
  name: string;
  created_at: string;
  /**
   * Display only, and stamped by the server. Nothing decides anything from it.
   *
   * It used to hold whatever `Date.now()` the browser said and to be the entire
   * basis of reconciliation, so two machines' clocks were compared as if they
   * were one. `version` answers that question now; see `commitProject`.
   */
  updated_at: string;
  /**
   * The row's commit counter, incremented by every write that lands.
   *
   * Absent only on a row read through a path that did not select it.
   */
  version?: number;
  files: RowFile[];
  /**
   * The project's name and manifest, encrypted under its project key
   * (`enc_meta.ts`). Present on an encrypted row; for one, `name` is empty
   * and every entry of `files` is `{ hash: <random blob id>, size: <ciphertext
   * length> }` - what the blob index and the storage policy key on, and
   * nothing the server can read.
   */
  enc_meta?: string | null;
  /**
   * The decrypted view of an encrypted row, attached by the CLIENT after it
   * opened `enc_meta` (cloudStore.cloudGetRow). Never sent anywhere; never
   * present on a row as the server returned it. Readers that compare or show
   * a project use `row.plain ?? row` so a plaintext row reads the same way.
   */
  plain?: { name: string; files: ManifestEntry[] };
  /** The team it is in; absent on a row from before teams. */
  team_id?: string | null;
  /** Whether it is its team's library; absent on a row from before team libraries. */
  team_library?: boolean;
}

/** A team, with the people on it, as `listTeams` answers. */
export interface TeamRow {
  id: string;
  name: string;
  intro: string;
  owner_id: string;
  created_at: string;
  /** Its picture, a data address; null or absent for none. */
  avatar?: string | null;
  people: { user_id: string; email: string; role: string; joined_at: string }[];
}

/** A folder of projects (20261223180000_project_folders.sql): a personal one, or a team's. */
export interface FolderRow {
  id: string;
  owner_id: string;
  team_id: string | null;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
}

/** A user's copy of a project key, as the `project_keys` table holds it. */
export interface ProjectKeyRow {
  /** Base64 ciphertext. */
  enc_key: string;
  /** `master`: wrapped under the user's master key. `sealed`: to their public key. */
  how: 'master' | 'sealed';
}

/**
 * Storage and database operations, every one of which throws on failure.
 *
 * Object operations are content-addressed by convention: `putObject` is only
 * ever called with a path derived from the hash of `bytes`, which makes it
 * idempotent — writing the same path twice writes identical content — and makes
 * an overwrite incapable of destroying anything.
 */
/** One row of {@link CloudBackend.listCatalog}. */
export interface CatalogRow {
  id: string;
  version: number;
  uid?: string;
  user_id?: string;
  /** A plaintext row's name; empty on an encrypted row, whose name is in `enc_meta`. */
  name?: string | null;
  enc_meta?: string | null;
  updated_at?: string | null;
  /** When its owner binned it; null or absent while it is not in the Recycle Bin. */
  deleted_at?: string | null;
  /** When its owner locked it; null or absent while it is unlocked. */
  locked_at?: string | null;
  /** When its owner archived it (20261223160000_project_archive.sql); an archived row is locked. */
  archived_at?: string | null;
  /** The team it is in (20261223140000_teams.sql). */
  team_id?: string | null;
  /** Whether it is its team's library (20261223200000_team_libraries.sql); absent before that. */
  team_library?: boolean;
}

/**
 * A write the database refused because the project is locked (`projects_freeze_identity`,
 * 20261223100000_project_lock.sql): "Project locked. Please unlock before operation." Not a
 * failure to retry - nothing changes until its owner unlocks it.
 */
export class LockedProjectError extends Error {
  constructor(message = 'Project locked. Please unlock before operation.') {
    super(message);
    this.name = 'LockedProjectError';
  }
}

/** Whether a database error is the lock's refusal, by the trigger's own words. */
export function isLockRefusal(message: string | undefined): boolean {
  return !!message && /project locked/i.test(message);
}

export interface CloudBackend {
  /**
   * Every project the signed-in user can reach: their own, and any shared with
   * them. Identity and version only.
   *
   * `uid` and `user_id` are what tell the two apart, and both are optional
   * because a database without the membership migration reports neither — in
   * which case every row is the user's own, which is what it was before.
   */
  listProjects(): Promise<
    {
      id: string;
      version: number;
      uid?: string;
      user_id?: string;
      encrypted?: boolean;
      /** In its owner's Recycle Bin: every device drops its copy, none pulls it. */
      deleted?: boolean;
      /** Locked by its owner: pulled as ever, never pushed until it is unlocked. */
      locked?: boolean;
    }[]
  >;

  /**
   * What a project list shows, for every project the user can see, and none of their files:
   * the name of a plaintext row, the sealed name (`enc_meta`) of an encrypted one, and when the
   * row last changed. The home page lists the account from this the moment the user is signed in,
   * instead of waiting for every project to download (EasyEDA lists, then fetches the one you
   * open). Optional: without it the list is what is on this device, as before.
   */
  listCatalog?(): Promise<CatalogRow[]>;

  /**
   * One project row, or null when there is no such project.
   *
   * `uid` addresses it globally and is preferred wherever it is known: `id`
   * alone can now match more than one visible row, because a project shared
   * with this user may carry the same browser-local id as one of their own.
   */
  getProject(id: string, uid?: string): Promise<ProjectRow | null>;

  /**
   * Write the row, but only if it is still at `base`. Returns the new version,
   * or **null** when the row has moved on and this caller is stale.
   *
   * Called only after every blob its manifest names is known to be stored, so a
   * row never references an object that is not there.
   *
   * `base` of 0 means "this project is new": the write lands only if no such
   * row exists. An upsert there would silently overwrite a project another
   * device created under the same id, which is not a hypothetical -- ids are
   * fixed for the user-data folders.
   *
   * Null rather than a throw because a stale base is an ordinary outcome of two
   * devices editing, not a fault. The caller pulls and reconciles; every real
   * failure still rejects.
   *
   * `row.uid` names the project when it is one the caller does not own; without
   * it the write targets the caller's own project of that `id`. Null also comes
   * back when the row is there but the caller may only read it, which is the
   * same instruction to the caller either way: stop, do not retry this write.
   */
  commitProject(row: ProjectRow & { user_id: string }, base: number): Promise<number | null>;

  /**
   * What this user may do on projects that are not theirs.
   *
   * Only shared projects appear: your own carry no membership row, because
   * ownership is the `projects` row itself. Optional like the rest of the
   * membership surface — a database without that migration has no such table,
   * and every project is then the user's own.
   *
   * The alternative was to find out by pushing and being refused, which is
   * technically safe (row-level security holds either way) but forks a "(local
   * copy)" aside on every sync for a project the user was never able to write.
   */
  listMemberships?(): Promise<{ project_uid: string; role: string }[]>;

  /**
   * Give up membership of a project owned by somebody else.
   *
   * What "delete" means on a shared project: the user is removing it from their
   * own list, not destroying another person's work. `deleteProject` on one is
   * refused by row-level security and reports nothing, which would leave the
   * project sitting there with the user believing they had removed it.
   */
  leaveProject?(uid: string): Promise<void>;

  /**
   * Spend a share token, joining the project it names.
   *
   * Returns what was joined, or null when the token buys nothing. Rejects when
   * it is no longer valid — expired, revoked, spent, or addressed to a
   * different account — because that is a sentence to put in front of the
   * person who followed the link, not a silent nothing.
   *
   * The token is never read directly: the invite row is not selectable, so
   * holding one cannot be used to find out who else was invited or at what
   * role, nor to probe which tokens exist. Redemption is the only thing a
   * token can do.
   */
  redeemInvite?(token: string): Promise<{ project_uid: string; role: string } | null>;

  /**
   * Claim the access a project's own link offers, returning the role granted.
   *
   * The ordinary way a project is shared, and separate from `redeemInvite`
   * because it is a different thing: a link is not a secret to be spent but the
   * project's address, and what it is worth is a setting on the project that
   * its owner can change or switch off at any time.
   *
   * It still grants a *membership row*, on first open. That is not an
   * implementation detail worth hiding: it is what keeps membership the single
   * thing every policy consults, and it is why a link-shared project does not
   * appear in a stranger's project list until they actually open it.
   *
   * Rejects when the link is not available — no such project, or sharing is
   * off — which the database answers with one message for both, so that an id
   * cannot be probed for existence.
   */
  openByLink?(uid: string): Promise<string | null>;

  /**
   * Turn link sharing on or off for a project the caller owns.
   *
   * Null switches it off, which does **not** revoke anyone already on the
   * project: they hold membership rows, and those are removed by removing
   * them. That is the same distinction Figma and Google Docs draw, and it is
   * worth surfacing in the UI rather than smoothing over — "stop giving this
   * out" and "remove the people who already took it" are different intentions
   * and only one of them is what closing a link means.
   */
  setLinkAccess?(uid: string, role: 'viewer' | 'editor' | null): Promise<void>;

  /**
   * Put a project the caller owns in the Recycle Bin (`at`, when) or take it out (null). The row
   * stays either way; deleting it for good is {@link deleteProject}. Owner-only, by the
   * `projects_freeze_identity` trigger.
   */
  setDeleted?(uid: string, at: string | null): Promise<void>;

  /**
   * Lock a project the caller owns (`at`, when) or unlock it (null). While it is locked the
   * database refuses every change to it. Owner-only, by the same trigger.
   */
  setLocked?(uid: string, at: string | null): Promise<void>;
  /** Archive (a time) or unarchive (null) by uid: the owner's; it locks and unlocks with it. */
  setArchived?(uid: string, at: string | null): Promise<void>;

  /**
   * Who is on a project: the owner and every member, by address.
   *
   * A roster has to show people, and `project_members` stores user ids —
   * reading an address means reading `auth.users`, which no client may do.
   * `project_roster()` is the one function that may, for one project, and only
   * for somebody already on it.
   */
  projectRoster?(
    uid: string,
  ): Promise<{ user_id: string; email: string; role: string; joined_at: string }[]>;

  /** Change what a member may do. Owner-only, enforced by policy. */
  setMemberRole?(uid: string, userId: string, role: 'viewer' | 'editor'): Promise<void>;

  /** Take somebody off a project. Owner-only, except that anyone may leave. */
  removeMember?(uid: string, userId: string): Promise<void>;

  /**
   * Invite somebody by address, creating a token addressed to them.
   *
   * Nothing sends them mail: there is no mail path in this app yet, so the
   * invitation is a row that becomes real the next time that person signs in
   * and follows the link. The caller has to say so rather than implying an
   * email was sent, which is why `pendingInvites` exists — an invitation that
   * cannot be seen is indistinguishable from one that failed.
   */
  inviteByEmail?(uid: string, email: string, role: 'viewer' | 'editor'): Promise<void>;

  /** Invitations issued and not yet redeemed. Owner-only, by policy. */
  pendingInvites?(uid: string): Promise<{ token: string; email: string; role: string }[]>;

  /** Withdraw an invitation that has not been redeemed. */
  revokeInvite?(token: string): Promise<void>;

  deleteProject(id: string): Promise<void>;

  /** Store bytes at a path. Resolves only when the object is durably written. */
  putObject(path: string, bytes: Uint8Array): Promise<void>;

  /** Read an object. Rejects when it is missing or unreadable — never returns empty. */
  getObject(path: string): Promise<Uint8Array>;

  /** Whether an object is present. Used to skip re-uploads and to verify a commit. */
  hasObject(path: string): Promise<boolean>;

  /** Remove objects. The only destructive operation in the interface. */
  removeObjects(paths: string[]): Promise<void>;

  /**
   * The signed-in user's own key row for a project, or null. Optional only
   * because a backend that predates encryption (a test fake) need not have
   * it; the encrypted path refuses to run without it rather than guessing.
   */
  getProjectKey?(projectUid: string): Promise<ProjectKeyRow | null>;
  /**
   * Every key row of the signed-in user's own, in one request: what a list of projects needs
   * before it can read their names, which would otherwise be one round trip per project.
   */
  listProjectKeys?(): Promise<(ProjectKeyRow & { project_uid: string })[]>;
  /** Write (or replace) a key row. The server enforces who may write which. */
  putProjectKey?(
    projectUid: string,
    userId: string,
    encKey: string,
    how: 'master' | 'sealed',
  ): Promise<void>;
  /** Take a member's key away (the owner), or drop one's own. */
  deleteProjectKey?(projectUid: string, userId: string): Promise<void>;
  /**
   * Every object path under a prefix, recursively. For the sweep that removes
   * an owner's plaintext blobs once all their projects are encrypted; the
   * one place the client asks the store what it holds rather than telling it.
   */
  listObjects?(prefix: string): Promise<string[]>;
  /** Public keys of other users, for sealing a project key to them. */
  publicKeysOf?(userIds: string[]): Promise<Map<string, Uint8Array>>;

  // ---- Teams (20261223140000_teams.sql). A project stays its owner's; putting it in a team
  // makes every member a member of it, and the owner's device hands them the key.

  /** The teams the signed-in user is on, each with its people. */
  listTeams?(): Promise<TeamRow[]>;
  /** A new team, its creator its owner. Returns its id. */
  createTeam?(name: string, intro: string): Promise<string>;
  updateTeam?(
    id: string,
    patch: { name: string; intro: string; avatar?: string | null },
  ): Promise<void>;
  /** The owner's. Every membership the team gave goes with it. */
  deleteTeam?(id: string): Promise<void>;
  /** Invitations by address not yet accepted. The team owner's. */
  teamInvites?(id: string): Promise<{ email: string; role: string; created_at: string }[]>;
  inviteToTeam?(id: string, email: string, role: 'viewer' | 'editor'): Promise<void>;
  revokeTeamInvite?(id: string, email: string): Promise<void>;
  setTeamRole?(id: string, userId: string, role: 'viewer' | 'editor'): Promise<void>;
  /** The owner takes somebody off; anybody else may take themselves off. */
  removeFromTeam?(id: string, userId: string): Promise<void>;
  /** Invitations addressed to the signed-in account. */
  myTeamInvites?(): Promise<
    { team_id: string; team_name: string; invited_by_email: string | null; role: string }[]
  >;
  acceptTeamInvite?(id: string): Promise<void>;
  declineTeamInvite?(id: string): Promise<void>;
  /**
   * Into a team, or out of one (null). The project's owner only. With \a folderId, into that
   * folder of the team in the same step; without, out of the old team's folder.
   */
  setProjectTeam?(uid: string, teamId: string | null, folderId?: string | null): Promise<void>;
  /** Which of the visible projects are in a team, or in a folder. */
  projectTeams?(): Promise<{ uid: string; team_id: string | null; folder_id?: string | null }[]>;

  // ---- Folders (20261223180000_project_folders.sql): EasyEDA's Personal and Team Folders.

  /** The signed-in user's own folders and those of every team they are on. */
  listFolders?(): Promise<FolderRow[]>;
  /** A new folder, the signed-in user's, or a team's (\a teamId). Returns its id. */
  createFolder?(f: { name: string; description: string; teamId: string | null }): Promise<string>;
  /** Its maker's, or the team owner's. */
  updateFolder?(id: string, patch: { name: string; description: string }): Promise<void>;
  /** Its maker's, or the team owner's; the projects in it go back to the top of their list. */
  deleteFolder?(id: string): Promise<void>;
  /** Into a folder, or out of one (null): the project's owner, or its team's owner. */
  setProjectFolder?(uid: string, folderId: string | null): Promise<void>;

  // ---- Team libraries (20261223200000_team_libraries.sql): the parts a team shares.

  /**
   * The team's library row, which everyone on the team can see; null when it has none yet, and
   * undefined from a database without team libraries, where none can be made.
   */
  teamLibrary?(
    teamId: string,
  ): Promise<{ id: string; uid: string; user_id: string; version?: number } | null | undefined>;
  /**
   * Make the signed-in team owner's project \a uid the team's library: into the team and marked
   * in one update. Refused for anyone but the team's owner, and for a team that has one.
   */
  makeTeamLibrary?(uid: string, teamId: string): Promise<void>;
  /**
   * What the signed-in owner's device has to do: seal project keys to team members who have
   * none, and rotate the keys of projects somebody has left.
   */
  teamKeyWork?(): Promise<{ project_uid: string; rotate: boolean; missing: string[] }[]>;
  /** A rotation done. */
  clearKeyRotation?(uid: string): Promise<void>;

  /**
   * What deleting the account would delete, for the confirmation step of
   * the delete-account dialog (the reference's `/users/deletion-summary`).
   */
  accountDeletionSummary?(): Promise<{ projects: number; people: number }>;
  /**
   * Delete the signed-in account and everything under it (the reference's
   * `DELETE /users/delete`). The server refuses a token that was not minted
   * by a password sign-in in the last few minutes, so the caller signs in
   * again first; blobs are the caller's to remove before this, through the
   * storage API. See `supabase/migrations/20260921150000_account_deletion.sql`.
   */
  deleteAccount?(reason: string, feedback: string): Promise<void>;

  /**
   * Append a committed manifest to the project's history, if the database has
   * the table for it.
   *
   * Optional and best-effort: history is what makes a bad commit recoverable
   * rather than final, but a deployment whose SQL migration has not been run
   * yet must still sync rather than fail. See `supabase/manifest.sql`.
   */
  recordVersion?(userId: string, row: ProjectRow): Promise<void>;

  /**
   * The project's committed manifests, newest first.
   *
   * The read half of `recordVersion`, and the reason keeping history was worth
   * anything: when the current row turns out to reference blobs that are not in
   * the store, an earlier manifest may name blobs that still are. Blobs are
   * content-addressed and only ever collected when no row references them, so an
   * older version's objects frequently outlive the row that replaced it.
   *
   * Optional for the same reason as `recordVersion`: a database whose migration
   * has not been run has no such table, and must still sync.
   */
  listVersions?(
    userId: string,
    projectId: string,
    uid?: string,
  ): Promise<{ name: string; files: RowFile[]; committed_at: string; enc_meta?: string | null }[]>;

  /**
   * Every settings file the signed-in user has stored, with its bytes.
   *
   * Optional for the same reason as `recordVersion`: a database whose
   * `supabase/user_settings.sql` migration has not been run has no such table,
   * and the app must still work. localStorage is the source of truth either
   * way; the account copy is only what makes it follow the person to another
   * machine. See `settingsSync.ts`.
   *
   * Whole rows rather than a metadata listing: a user's seven settings files
   * together are a few kilobytes, so a second round trip to fetch the ones that
   * turned out to need pulling would cost more than it saved. That is the
   * opposite call from projects, where the manifest exists precisely because
   * the bytes are megabytes.
   */
  getSettings?(): Promise<SettingsRow[]>;

  /**
   * Write one settings file, returning the row's new `updated_at`.
   *
   * The timestamp comes back rather than being supplied because it is the
   * *server's* clock, and one clock shared by every device is what lets "the
   * account moved since we last agreed" be decided exactly. See `SliceStamp`.
   */
  putSettings?(row: {
    user_id: string;
    key: string;
    version: number;
    value: unknown;
  }): Promise<{ updated_at: string }>;
}

/** A row of the `user_settings` table: one KiCad settings file. */
export interface SettingsRow {
  /** The file's basename — `common`, `eeschema`, `colors.user`, `hotkeys`, … */
  key: string;
  /** `meta.version`, the schema version of the build that wrote it. */
  version: number;
  value: unknown;
  updated_at: string;
}
