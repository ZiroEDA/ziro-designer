// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The account's projects that are not on this device yet - listed at once, fetched when opened.
 *
 * Reported: opening the app on a new device (or after the browser cleared its storage) showed no
 * projects for minutes, because the list was the device's store and every project had to download
 * whole before it appeared in it; EasyEDA lists every project the moment it opens and downloads
 * one when you open it. The rows already carry what a list needs - a name, sealed or not, and when
 * it last changed - so the list is read from them (cloudCatalog) and a project is pulled on open
 * (sync.pullProjectNow), while the background sync goes on filling the device as before.
 */
import { cloudCatalog, cloudMemberships } from './cloudStore.js';
import { listSyncMeta, USER_DIR_IDS } from '../home/projectStore.js';

export type CloudRole = 'owner' | 'editor' | 'viewer';

/** A project of the account that this device does not hold. */
export interface CloudOnlyProject {
  /** The key it will be filed under here, as the sync files it (pullOne's `localId`). */
  localId: string;
  /** The row's own id. */
  remoteId: string;
  uid?: string;
  ownerId?: string;
  role: CloudRole;
  name: string;
  updatedAt: number | null;
}

/**
 * The rows no local project stands for, matched exactly as syncAllProjects matches them: by
 * `uid` when a local copy knows it, else - for the user's own rows - by id. Filed the same way
 * too: an own project under its row id, one shared with the user under its `uid`.
 */
const USER_DIR_ID_SET = new Set(Object.values(USER_DIR_IDS));

export function cloudOnlyFrom(
  aUserId: string,
  aRows: readonly {
    id: string;
    uid?: string;
    ownerId?: string;
    name: string;
    updatedAt: number | null;
    deletedAt?: number;
    teamLibrary?: string;
  }[],
  aRoles: ReadonlyMap<string, CloudRole>,
  aLocal: readonly { id: string; cloudUid?: string }[],
): CloudOnlyProject[] {
  const localUids = new Set(aLocal.map((l) => l.cloudUid).filter((u): u is string => !!u));
  const localIds = new Set(aLocal.map((l) => l.id));
  const out: CloudOnlyProject[] = [];

  for (const r of aRows) {
    // The account's Templates / Symbols / Footprints / 3D Models / Design Blocks folders are rows
    // like any project's, and listProjects keeps them out of every project list once they are
    // here; a row not yet pulled has to be kept out the same way, or a new device lists
    // "Symbols" as a project until the sync brings it down. The fixed ids are what a row
    // carries (projectStore.userDirOf). A folder under an owner-derived id - a second account
    // in one browser - cannot be told from its row, and is not filtered.
    if (USER_DIR_ID_SET.has(r.id)) continue;
    // A team's library is a folder of parts in the same way, and its row says so: on a member's
    // device nothing else does until it has been brought down.
    if (r.teamLibrary !== undefined) continue;
    // In its owner's Recycle Bin: not a project of the account until it is restored.
    if (r.deletedAt !== undefined) continue;
    const mine = !r.ownerId || r.ownerId === aUserId;
    if (r.uid && localUids.has(r.uid)) continue;
    if (mine && localIds.has(r.id)) continue;

    const role: CloudRole = mine ? 'owner' : ((r.uid ? aRoles.get(r.uid) : undefined) ?? 'viewer');
    const localId = role === 'owner' ? r.id : (r.uid ?? r.id);
    // A shared copy filed under its uid that is already here (sync's other index).
    if (localIds.has(localId)) continue;

    out.push({
      localId,
      remoteId: r.id,
      ...(r.uid ? { uid: r.uid } : {}),
      ...(r.ownerId ? { ownerId: r.ownerId } : {}),
      role,
      name: r.name,
      updatedAt: r.updatedAt,
    });
  }

  return out;
}

/** {@link cloudOnlyFrom} over the account's rows and this device's store. */
export async function cloudOnlyProjects(aUserId: string): Promise<CloudOnlyProject[]> {
  const [rows, roles, local] = await Promise.all([
    cloudCatalog(),
    cloudMemberships(),
    listSyncMeta(),
  ]);
  return cloudOnlyFrom(aUserId, rows, roles, local);
}
