// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * [ours] What each bridge request does, run on this origin with this session's keys.
 *
 * Every step here is one the project manager already takes, by the same function: the project
 * list is `listProjects` beside `cloudOnlyProjects` (Open Project's two halves), sharing is
 * `cloud/project_sharing.ts` (the Share panel's), create/rename/delete are
 * `home/project_actions.ts` (File > New Project, Rename, Delete). The bridge adds no rule of
 * its own about who may do what: the database's policies decide, and a refusal comes back as
 * the error the backend gave.
 */
import { cloudOnlyFrom, cloudOnlyProjects } from '../cloud/catalog.js';
import {
  cloudBackend,
  cloudBackendInstalled,
  cloudCatalog,
  cloudMemberships,
  cloudSetDeleted,
  cloudSetArchived,
  cloudSetLocked,
} from '../cloud/cloudStore.js';
import { shareUrlFor } from '../cloud/invites.js';
import {
  readSharing,
  removeMemberAndRotate,
  setLinkAccessAndRotate,
} from '../cloud/project_sharing.js';
import { deleteCloudProject, pullProjectNow, pushProject } from '../cloud/sync.js';
import {
  createStoredProject,
  deleteStoredProject,
  renameStoredProject,
} from '../home/project_actions.js';
import { deleteProjectHistory } from '../home/local_history_store.js';
import { finishedInEither, normalizeLearn } from '../prefs/learn_settings.js';
import { sanitizeProjectName } from '../home/new_project.js';
import { zipArchive } from '../home/project_archiver.js';
import {
  deleteProject,
  deleteProjectPath,
  listProjectFiles,
  listProjects,
  listSyncMeta,
  localIdForCloudUid,
  type ProjectFileMeta,
  readProjectFile,
  updateProjectFiles,
  userDirId,
} from '../home/projectStore.js';
import type { CloudBackend, TeamRow } from '../cloud/backend.js';
import { syncTeamKeys } from '../cloud/teams.js';
import { type TeamRef, teamLibraryHere } from '../cloud/team_libraries.js';
import type { PartFolder } from './parts.js';
import { USER_DIRS } from '../fs/chooser_places.js';
import type {
  BridgeBinned,
  BridgeDeleted,
  BridgeDownload,
  BridgeLibraryEntry,
  LibraryKind,
  BridgeProject,
  BridgeRequest,
  BridgeSession,
  BridgeSharing,
  BridgeFolder,
  BridgeTeam,
} from './protocol.js';

export interface BridgeContext {
  session: () => BridgeSession;
  signOut: () => Promise<void>;
}

/**
 * The Learn guide's progress: this browser's settings beside the account's copy of them, which
 * another device may have taken further.
 */
export async function learnProgress(userId: string | null): Promise<Record<string, number>> {
  let here: unknown;
  try {
    here = JSON.parse(localStorage.getItem('ziroeda.learn') ?? 'null');
  } catch {
    here = null;
  }
  const local = normalizeLearn(here).done;
  if (!userId || !cloudBackendInstalled()) return local;
  // Unreadable settings are not worth an error in the workspace: this browser's copy stands.
  const rows = (await cloudBackend()
    ?.getSettings?.()
    .catch(() => null)) as { key: string; value: unknown }[] | null | undefined;
  const row = rows?.find((r) => r.key === 'learn');
  return row ? finishedInEither(local, normalizeLearn(row.value).done) : local;
}

const userIdOf = (ctx: BridgeContext): string | null => ctx.session().user?.id ?? null;

/** The account's backend, when it has teams: they are the database's. */
function teamBackend(ctx: BridgeContext): CloudBackend {
  const be = cloudBackend();
  if (!userIdOf(ctx) || !be) throw new Error('Sign in to use teams.');
  if (!be.listTeams) throw new Error('Teams are not available here yet.');
  return be;
}

function folderBackend(ctx: BridgeContext): CloudBackend {
  const be = cloudBackend();
  if (!userIdOf(ctx) || !be) throw new Error('Sign in to use folders.');
  if (!be.listFolders) throw new Error('Folders are not available here yet.');
  return be;
}

/** A team as the workspace shows it. */
function teamOut(t: TeamRow, me: string): BridgeTeam {
  const role = (r: string): 'owner' | 'editor' | 'viewer' =>
    r === 'owner' ? 'owner' : r === 'viewer' ? 'viewer' : 'editor';
  return {
    id: t.id,
    name: t.name,
    intro: t.intro,
    ownerId: t.owner_id,
    ownerEmail: t.people.find((p) => p.user_id === t.owner_id)?.email ?? '',
    role: role(t.people.find((p) => p.user_id === me)?.role ?? 'viewer'),
    createdAt: Date.parse(t.created_at),
    avatar: t.avatar ?? null,
    people: t.people.map((p) => ({
      userId: p.user_id,
      email: p.email,
      role: role(p.role),
      joinedAt: Date.parse(p.joined_at),
    })),
  };
}

/** A stored file as text, or null when it is not there. */
async function readText(id: string, name: string): Promise<string | null> {
  const bytes = await readProjectFile(id, name);
  return bytes ? new TextDecoder().decode(bytes) : null;
}

/** The account's projects, this device's and the cloud's, as one list. */
export async function listWorkspaceProjects(userId: string | null): Promise<BridgeProject[]> {
  const [local, meta] = await Promise.all([listProjects(), listSyncMeta()]);
  // The account's rows, once: what is only there, and what is in the Recycle Bin - a project
  // binned from another device is still on this one until the sync drops it, and is not listed.
  const cloud = userId && cloudBackendInstalled();
  const [rows, roles, teamRows] = cloud
    ? await Promise.all([
        cloudCatalog(),
        cloudMemberships(),
        // Teams are not what a project list stands on: without them, nothing is in one.
        (cloudBackend()?.projectTeams?.() ?? Promise.resolve([])).catch(() => []),
      ])
    : [[], new Map<string, 'owner' | 'editor' | 'viewer'>(), []];
  const teamOf = new Map(teamRows.flatMap((t) => (t.team_id ? [[t.uid, t.team_id] as const] : [])));
  const folderOf = new Map(
    teamRows.flatMap((t) => (t.folder_id ? [[t.uid, t.folder_id] as const] : [])),
  );
  const binned = new Set(rows.filter((r) => r.deletedAt !== undefined).map((r) => r.uid));
  const locked = new Set(rows.filter((r) => r.lockedAt !== undefined).map((r) => r.uid));
  const archived = new Set(rows.filter((r) => r.archivedAt !== undefined).map((r) => r.uid));
  const metaById = new Map(meta.map((m) => [m.id, m]));
  const out: BridgeProject[] = [];
  for (const p of local) {
    const m = metaById.get(p.id);
    // Every project is given a uid when it is created; a record without one predates that and
    // has no address the workspace could open it at.
    if (!m?.cloudUid || binned.has(m.cloudUid)) continue;
    out.push({
      uid: m.cloudUid,
      name: p.name,
      role: m.cloudRole ?? p.cloudRole ?? 'owner',
      ...(m.cloudOwnerId ? { ownerId: m.cloudOwnerId } : {}),
      updatedAt: p.updatedAt,
      createdAt: p.createdAt,
      ...(p.lastOpenedAt !== undefined ? { lastOpenedAt: p.lastOpenedAt } : {}),
      onDevice: true,
      inCloud: m.baseVersion !== undefined,
      ...(locked.has(m.cloudUid) ? { locked: true } : {}),
      ...(archived.has(m.cloudUid) ? { archived: true } : {}),
      ...(teamOf.has(m.cloudUid) ? { team: teamOf.get(m.cloudUid)! } : {}),
      ...(folderOf.has(m.cloudUid) ? { folder: folderOf.get(m.cloudUid)! } : {}),
      fileCount: p.fileCount,
      bytes: p.bytes,
    });
  }
  if (userId && cloud) {
    for (const c of cloudOnlyFrom(userId, rows, roles, meta)) {
      if (!c.uid) continue;
      out.push({
        uid: c.uid,
        name: c.name,
        role: c.role,
        ...(c.ownerId ? { ownerId: c.ownerId } : {}),
        updatedAt: c.updatedAt,
        onDevice: false,
        inCloud: true,
        ...(locked.has(c.uid) ? { locked: true } : {}),
        ...(archived.has(c.uid) ? { archived: true } : {}),
        ...(teamOf.has(c.uid) ? { team: teamOf.get(c.uid)! } : {}),
        ...(folderOf.has(c.uid) ? { folder: folderOf.get(c.uid)! } : {}),
      });
    }
  }
  return out;
}

async function projectOf(ctx: BridgeContext, uid: string): Promise<BridgeProject> {
  const p = (await listWorkspaceProjects(userIdOf(ctx))).find((x) => x.uid === uid);
  if (!p) throw new Error('That project is not in this account.');
  return p;
}

/** The local record for a project, pulling it onto this device first when it is only in the cloud. */
async function ensureLocal(ctx: BridgeContext, uid: string): Promise<string> {
  const have = await localIdForCloudUid(uid);
  if (have) return have;
  const userId = userIdOf(ctx);
  if (!userId) throw new Error('Sign in to open a project from your account.');
  const remote = (await cloudOnlyProjects(userId)).find((c) => c.uid === uid);
  if (!remote) throw new Error('That project is not in this account.');
  await pullProjectNow(userId, remote);
  const pulled = await localIdForCloudUid(uid);
  if (!pulled) throw new Error('The project could not be brought to this device.');
  return pulled;
}

/**
 * The project as one zip, laid out as Archive Project lays it out - one folder named for the
 * project - so unzipping it anywhere gives the project folder back. Every file, not Archive
 * Project's allow-list: this is the account's whole copy of the project, not a hand-off.
 */
async function downloadProject(id: string, name: string): Promise<BridgeDownload> {
  const folder = sanitizeProjectName(name) || 'project';
  const entries: Record<string, Uint8Array> = {};
  for (const f of (await listProjectFiles(id)) ?? []) {
    const bytes = await readProjectFile(id, f.name);
    if (bytes) entries[`${folder}/${f.name}`] = bytes;
  }
  return { name: `${folder}.zip`, bytes: zipArchive(entries) };
}

/**
 * A library folder's top level, one row per library: a file (`Mine.kicad_sym`, `board.step`)
 * or a folder (`Mine.pretty`, `Mine.kicad_blocks`) with what it holds directly counted - the
 * footprints in a `.pretty`, the blocks (each a `.kicad_block` folder) in a `.kicad_blocks`.
 * Ordered by codepoint, as the folder's own listing orders it.
 */
export function libraryEntries(files: readonly ProjectFileMeta[]): BridgeLibraryEntry[] {
  const by = new Map<string, BridgeLibraryEntry & { children: Set<string> }>();
  for (const f of files) {
    const [top = f.name, child] = f.name.split('/');
    let e = by.get(top);
    if (!e) {
      e = {
        name: top,
        folder: child !== undefined,
        items: null,
        bytes: 0,
        modified: 0,
        children: new Set(),
      };
      by.set(top, e);
    }
    if (child !== undefined) e.children.add(child);
    e.bytes += f.size;
    e.modified = Math.max(e.modified, f.modified);
  }
  return [...by.values()]
    .map(({ children, ...e }) => ({ ...e, items: e.folder ? children.size : null }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * The account's `kind` folder on this device, brought down first when only the cloud has it -
 * a new device, before the background sync reaches it - and null when the account has none.
 * Never created here: a folder the workspace merely looked at must not become an empty row.
 */
async function libraryHere(ctx: BridgeContext, kind: LibraryKind): Promise<string | null> {
  const id = await userDirId(kind);
  if ((await listProjectFiles(id)) !== null) return id;
  const userId = userIdOf(ctx);
  if (!userId || !cloudBackendInstalled()) return null;
  const row = (await cloudCatalog()).find(
    (r) => r.id === id && (!r.ownerId || r.ownerId === userId),
  );
  if (!row) return null;
  await pullProjectNow(userId, {
    localId: id,
    remoteId: id,
    ...(row.uid ? { uid: row.uid } : {}),
    ...(row.ownerId ? { ownerId: row.ownerId } : {}),
    role: 'owner',
  });
  return (await listProjectFiles(id)) !== null ? id : null;
}

/**
 * Where a part op works: the account's own `kind` folder, or that folder inside a team's library,
 * whose subfolders are the account's folder names (USER_DIRS: `Symbols/`, `Footprints/`, ...).
 */
interface LibraryPlace {
  id: string;
  /** What the folder's paths start with in its record: nothing for the account's own. */
  prefix: string;
  /** The signed-in user's role on the team; absent for the account's own folder. */
  role?: 'owner' | 'editor' | 'viewer';
}

async function teamRefOf(ctx: BridgeContext, teamId: string): Promise<TeamRef> {
  const userId = userIdOf(ctx);
  const be = cloudBackend();
  if (!userId || !be?.listTeams) throw new Error("Sign in to use a team's library.");
  const t = (await be.listTeams()).find((x) => x.id === teamId);
  if (!t) throw new Error('You are not on that team.');
  return { id: t.id, name: t.name, role: teamOut(t, userId).role };
}

async function placeOf(
  ctx: BridgeContext,
  kind: LibraryKind,
  team: string | undefined,
  make: boolean,
): Promise<LibraryPlace | null> {
  if (team === undefined) {
    const id = await libraryHere(ctx, kind);
    return id ? { id, prefix: '' } : null;
  }
  const ref = await teamRefOf(ctx, team);
  const id = await teamLibraryHere(userIdOf(ctx)!, ref, make);
  return id ? { id, prefix: `${USER_DIRS[kind].replace(/^\/+/, '')}/`, role: ref.role } : null;
}

/** The place's folder as the parts code reads it, with the paths inside the folder. */
async function partFolder(p: LibraryPlace): Promise<PartFolder> {
  return {
    files: ((await listProjectFiles(p.id)) ?? [])
      .filter((f) => f.name.startsWith(p.prefix))
      .map((f) => ({ ...f, name: f.name.slice(p.prefix.length) })),
    text: (n) => readText(p.id, p.prefix + n),
    bytes: (n) => readProjectFile(p.id, p.prefix + n),
  };
}

/** The teams whose library this page has made sure of, so a list of teams asks once each. */
const librariesEnsured = new Set<string>();

/** Make the owner's team's library if it has none, in the background; a failure waits for next time. */
function ensureLibraryOnce(userId: string, team: TeamRef): void {
  if (librariesEnsured.has(team.id)) return;
  librariesEnsured.add(team.id);
  teamLibraryHere(userId, team, true).catch((e: unknown) => {
    librariesEnsured.delete(team.id);
    console.warn(`The library of team ${team.id} was not set up:`, e);
  });
}

/** A team's library is changed by its owner and its editors; a viewer reads it. */
function mayChange(p: LibraryPlace): void {
  if (p.role === 'viewer') throw new Error("You can view this team's parts, not change them.");
}

const sameBytes = (a: Uint8Array | null, b: Uint8Array): boolean =>
  a !== null && a.length === b.length && a.every((v, i) => v === b[i]);

function needCloud(ctx: BridgeContext): void {
  if (!userIdOf(ctx) || !cloudBackend()) throw new Error('Sign in to share projects.');
}

export async function handleRequest(ctx: BridgeContext, r: BridgeRequest): Promise<unknown> {
  switch (r.op) {
    case 'session':
      return ctx.session();

    case 'projects':
      return listWorkspaceProjects(userIdOf(ctx));

    case 'files': {
      const id = await localIdForCloudUid(r.uid);
      // Only this device can list a project's files without downloading it; the workspace
      // says so rather than pulling a whole board to show a list.
      return id ? await listProjectFiles(id) : null;
    }

    case 'sharing': {
      needCloud(ctx);
      // From the project's own row, which the sharing is read with: not the whole account's list,
      // which the workspace asks this of once for every project it shows.
      const s = await readSharing(r.uid);
      if (!s.ownerId) throw new Error('That project is not in this account.');
      const reply: BridgeSharing = {
        isOwner: s.ownerId === userIdOf(ctx),
        linkAccess: s.linkAccess,
        people: s.people.map((m) => ({
          userId: m.user_id,
          email: m.email,
          role: m.role === 'owner' || m.role === 'editor' ? m.role : 'viewer',
          joinedAt: m.joined_at,
        })),
        pending: s.pending,
        // The address the designer answers at, not this page's.
        link: shareUrlFor(r.uid, `${window.location.origin}/`, s.key),
      };
      return reply;
    }

    case 'invite':
      needCloud(ctx);
      await cloudBackend()!.inviteByEmail?.(r.uid, r.email, r.role);
      return null;

    case 'setRole':
      needCloud(ctx);
      await cloudBackend()!.setMemberRole?.(r.uid, r.userId, r.role);
      return null;

    case 'removeMember': {
      needCloud(ctx);
      await removeMemberAndRotate(r.uid, await readSharing(r.uid), r.userId);
      return null;
    }

    case 'revokeInvite':
      needCloud(ctx);
      await cloudBackend()!.revokeInvite?.(r.token);
      return null;

    case 'setLinkAccess': {
      needCloud(ctx);
      await setLinkAccessAndRotate(r.uid, await readSharing(r.uid), r.access);
      return null;
    }

    case 'rename': {
      const p = await projectOf(ctx, r.uid);
      if (p.role !== 'owner') throw new Error('Only the owner can rename a project.');
      const name = sanitizeProjectName(r.name);
      if (!name) throw new Error('A project needs a name.');
      await renameStoredProject(await ensureLocal(ctx, r.uid), name, userIdOf(ctx));
      return null;
    }

    case 'delete': {
      const userId = userIdOf(ctx);
      const id = await localIdForCloudUid(r.uid);
      // The owner's project, in the account: to the Recycle Bin, and off this device - the other
      // devices drop theirs when they see it binned (sync.ts). A project only on this device, or
      // with no account to bin it in, has no bin to go to and is deleted, as before.
      const p = userId && cloudBackendInstalled() ? await projectOf(ctx, r.uid) : null;
      if (p?.role === 'owner' && p.inCloud) {
        await cloudSetDeleted(r.uid, true);
        if (id) await deleteProject(id);
        return { binned: true } satisfies BridgeDeleted;
      }
      if (id) await deleteStoredProject(id, userId);
      else if (userId) {
        // Only in the account: there is no local record to remove, only the cloud copy (or,
        // on a shared project, the membership).
        await deleteCloudProject(r.uid, userId);
      }
      return { binned: false } satisfies BridgeDeleted;
    }

    case 'learning':
      return learnProgress(userIdOf(ctx));

    case 'binned': {
      const userId = userIdOf(ctx);
      if (!userId || !cloudBackendInstalled()) return [];
      return (await cloudCatalog())
        .filter((c) => c.deletedAt !== undefined && c.uid && (!c.ownerId || c.ownerId === userId))
        .map(
          (c): BridgeBinned => ({
            uid: c.uid!,
            name: c.name,
            deletedAt: c.deletedAt!,
            updatedAt: c.updatedAt,
          }),
        );
    }

    case 'restore': {
      needCloud(ctx);
      // Back in the account: a row this device does not hold, so the list shows it at once and
      // opening it pulls it, as any project from another device.
      await cloudSetDeleted(r.uid, false);
      return null;
    }

    case 'purge': {
      needCloud(ctx);
      const userId = userIdOf(ctx)!;
      const row = (await cloudCatalog()).find(
        (c) => c.uid === r.uid && c.deletedAt !== undefined && (!c.ownerId || c.ownerId === userId),
      );
      // Only from the bin: Delete forever is the bin's, never a shortcut past it.
      if (!row) throw new Error('That project is not in your Recycle Bin.');
      await deleteCloudProject(r.uid, userId);
      await deleteProjectHistory(row.id);
      return null;
    }

    case 'lock': {
      needCloud(ctx);
      // Owner-only, and refused by the database otherwise; the list says it at once.
      await cloudSetLocked(r.uid, r.locked);
      return null;
    }

    case 'archive': {
      needCloud(ctx);
      // Owner-only, and refused by the database otherwise; archived is locked with it.
      await cloudSetArchived(r.uid, r.archived);
      return null;
    }

    case 'create': {
      const made = await createStoredProject(r.name, userIdOf(ctx));
      if ('refusal' in made) throw new Error(made.refusal);
      return { uid: made.uid };
    }

    case 'prepareOpen':
      await ensureLocal(ctx, r.uid);
      return null;

    case 'preview': {
      // Drawn here, where the files can be read; brought to this device first if it has only
      // ever been opened elsewhere, as opening it would. The plotters load on first use.
      const id = await ensureLocal(ctx, r.uid);
      const { previewProject } = await import('./preview.js');
      return previewProject(id);
    }

    case 'thumbnail': {
      // A picture is for a project on this device: one only in the account shows the default
      // board in the workspace rather than being brought down for a thumbnail.
      const id = await localIdForCloudUid(r.uid);
      if (!id) return { image: null };
      const { projectThumbnail } = await import('./thumbnail.js');
      return { image: await projectThumbnail(id, r.width, r.height, r.background) };
    }

    case 'download': {
      const id = await ensureLocal(ctx, r.uid);
      const p = await projectOf(ctx, r.uid);
      return downloadProject(id, p.name);
    }

    case 'library': {
      const id = await libraryHere(ctx, r.kind);
      return id ? libraryEntries((await listProjectFiles(id)) ?? []) : [];
    }

    case 'teams': {
      const userId = userIdOf(ctx);
      const be = cloudBackend();
      if (!userId || !be?.listTeams) return { teams: [], invites: [] };
      const [teams, invites] = await Promise.all([
        be.listTeams(),
        be.myTeamInvites ? be.myTeamInvites() : Promise.resolve([]),
      ]);
      // A team its owner made before team libraries has none: the owner's device makes it, in the
      // background, so the team's people can transfer parts into it without waiting.
      for (const t of teams)
        if (t.owner_id === userId)
          ensureLibraryOnce(userId, { id: t.id, name: t.name, role: 'owner' });
      return {
        teams: teams.map((t) => teamOut(t, userId)),
        invites: invites.map((i) => ({
          teamId: i.team_id,
          teamName: i.team_name,
          invitedBy: i.invited_by_email,
          role: i.role === 'viewer' ? 'viewer' : 'editor',
        })),
      };
    }

    case 'teamCreate': {
      const be = teamBackend(ctx);
      const id = await be.createTeam!(r.name, r.intro);
      for (const i of r.invites) await be.inviteToTeam!(id, i.email, i.role);
      const userId = userIdOf(ctx);
      if (userId) ensureLibraryOnce(userId, { id, name: r.name, role: 'owner' });
      return { id };
    }

    case 'teamUpdate':
      await teamBackend(ctx).updateTeam!(r.id, {
        name: r.name,
        intro: r.intro,
        ...(r.avatar !== undefined ? { avatar: r.avatar } : {}),
      });
      return null;

    case 'teamDelete': {
      await teamBackend(ctx).deleteTeam!(r.id);
      return syncTeamKeys();
    }

    case 'teamInvites':
      return (await teamBackend(ctx).teamInvites!(r.id)).map((i) => ({
        email: i.email,
        role: i.role,
        createdAt: Date.parse(i.created_at),
      }));

    case 'teamInvite':
      await teamBackend(ctx).inviteToTeam!(r.id, r.email, r.role);
      return null;

    case 'teamRevoke':
      await teamBackend(ctx).revokeTeamInvite!(r.id, r.email);
      return null;

    case 'teamRole':
      await teamBackend(ctx).setTeamRole!(r.id, r.userId, r.role);
      return null;

    case 'teamRemove': {
      await teamBackend(ctx).removeFromTeam!(r.id, r.userId);
      // This device's own projects the person had through the team get a new key now; the
      // others' owners do theirs when they are next here.
      return syncTeamKeys();
    }

    case 'teamAccept':
      await teamBackend(ctx).acceptTeamInvite!(r.id);
      return null;

    case 'teamDecline':
      await teamBackend(ctx).declineTeamInvite!(r.id);
      return null;

    case 'projectTeam': {
      const be = teamBackend(ctx);
      const errors: string[] = [];
      let moved = 0;
      for (const uid of r.uids) {
        try {
          await be.setProjectTeam!(uid, r.team, r.folder);
          moved++;
        } catch (e) {
          errors.push(e instanceof Error ? e.message : String(e));
        }
      }
      // The people the move brought need the key; the move out needs a new one.
      const keys = await syncTeamKeys();
      return { moved, errors, keys };
    }

    case 'teamSync':
      return syncTeamKeys();

    case 'folders': {
      const userId = userIdOf(ctx);
      const be = cloudBackend();
      if (!userId || !be?.listFolders) return [];
      const rows = await be.listFolders();
      // A team's folders may be changed by the team's owner as well as their maker.
      const owned = rows.some((f) => f.team_id && f.owner_id !== userId)
        ? new Set(
            (await (be.listTeams?.() ?? [])).filter((t) => t.owner_id === userId).map((t) => t.id),
          )
        : new Set<string>();
      return rows.map(
        (f): BridgeFolder => ({
          id: f.id,
          name: f.name,
          description: f.description,
          team: f.team_id,
          ownerId: f.owner_id,
          canEdit: f.owner_id === userId || (f.team_id !== null && owned.has(f.team_id)),
          createdAt: Date.parse(f.created_at),
          updatedAt: Date.parse(f.updated_at),
        }),
      );
    }

    case 'folderCreate': {
      const be = folderBackend(ctx);
      return {
        id: await be.createFolder!({ name: r.name, description: r.description, teamId: r.team }),
      };
    }

    case 'folderUpdate':
      await folderBackend(ctx).updateFolder!(r.id, { name: r.name, description: r.description });
      return null;

    case 'folderDelete':
      await folderBackend(ctx).deleteFolder!(r.id);
      return null;

    case 'projectFolder': {
      const be = folderBackend(ctx);
      const errors: string[] = [];
      let moved = 0;
      for (const uid of r.uids) {
        try {
          await be.setProjectFolder!(uid, r.folder);
          moved++;
        } catch (e) {
          errors.push(e instanceof Error ? e.message : String(e));
        }
      }
      return { moved, errors };
    }

    case 'parts': {
      const at = await placeOf(ctx, r.kind, r.team, false);
      if (!at) return [];
      const { listParts } = await import('./parts.js');
      const f = await partFolder(at);
      return listParts(r.kind, f.files, f.text);
    }

    case 'partImage': {
      const at = await placeOf(ctx, r.kind, r.team, false);
      if (!at) return { svg: null };
      // The plotters load on first use, as a project's preview's do.
      const { partSvg } = await import('./parts.js');
      try {
        const f = await partFolder(at);
        return { svg: await partSvg(r.kind, r.part, f.files, f.text) };
      } catch (e) {
        return { svg: null, error: e instanceof Error ? e.message : String(e) };
      }
    }

    case 'partDownload': {
      const at = await placeOf(ctx, r.kind, r.team, false);
      if (!at) throw new Error(r.team ? "The team's library is empty." : 'Your library is empty.');
      const { partDownload } = await import('./parts.js');
      const f = await partFolder(at);
      return partDownload(r.kind, r.parts, f.files, f.bytes, zipArchive);
    }

    case 'partDelete': {
      const at = await placeOf(ctx, r.kind, r.team, false);
      if (!at) throw new Error(r.team ? "The team's library is empty." : 'Your library is empty.');
      mayChange(at);
      const { partDeletion } = await import('./parts.js');
      const f = await partFolder(at);
      // Worked out in full before anything is written: a refusal leaves the library as it was.
      const { write, remove } = await partDeletion(r.kind, r.parts, f.files, f.text);
      if (write.length)
        await updateProjectFiles(
          at.id,
          write.map((w) => ({ ...w, name: at.prefix + w.name })),
        );
      for (const path of remove) await deleteProjectPath(at.id, at.prefix + path);
      // The folder is a row of the account like any project: up it goes, as a save sends it.
      const userId = userIdOf(ctx);
      if (userId && cloudBackendInstalled()) await pushProject(userId, at.id);
      return null;
    }

    case 'partTransfer': {
      const userId = userIdOf(ctx);
      if (!userId || !cloudBackendInstalled()) throw new Error("Sign in to use a team's library.");
      const from = await placeOf(ctx, r.kind, undefined, false);
      if (!from) throw new Error('Your library is empty.');
      const to = await placeOf(ctx, r.kind, r.team, true);
      if (!to)
        throw new Error(
          "The team's owner sets up its library the first time they open the Workspace.",
        );
      mayChange(to);
      const { partMove } = await import('./parts.js');
      // Worked out in full first: a refusal - a part the team already has - moves nothing.
      const plan = await partMove(r.kind, r.parts, await partFolder(from), await partFolder(to));
      // The team's copy first, and checked: a push that met somebody else's change to the team's
      // library takes the cloud's copy instead of failing, and the parts must not leave the
      // account unless the team's library really has them.
      const there = plan.to.map((w) => ({ ...w, name: to.prefix + w.name }));
      await updateProjectFiles(to.id, there);
      await pushProject(userId, to.id);
      for (const w of there)
        if (!sameBytes(await readProjectFile(to.id, w.name), w.bytes))
          throw new Error(
            "Somebody changed the team's library at the same moment, so nothing was moved. Try again.",
          );
      if (plan.from.write.length) await updateProjectFiles(from.id, plan.from.write);
      for (const path of plan.from.remove) await deleteProjectPath(from.id, path);
      await pushProject(userId, from.id);
      return { moved: r.parts.length };
    }

    case 'signOut':
      await ctx.signOut();
      return null;
  }
}
