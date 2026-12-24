// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * A team's library on this device (20261223200000_team_libraries.sql): the record holding the
 * parts a team shares, laid out as the account's own library folders are - `Symbols/`,
 * `Footprints/`, `3D Models/`, `Design Blocks/` - so the code that reads and edits the account's
 * parts reads and edits a team's the same way.
 *
 * It is a project of the team owner's, in the team, so everyone on the team is a member of it and
 * its key reaches them from the owner's device as any team project's does. The owner's device
 * makes it the first time it is needed; a member's device brings it down when it is there.
 */
import {
  deleteProject,
  listSyncMeta,
  localIdForCloudUid,
  saveProject,
  setTeamLibraryMarker,
  teamLibraryDir,
} from '../home/projectStore.js';
import { cloudBackend } from './cloudStore.js';
import { deleteCloudProject, pullProjectNow, pushProject } from './sync.js';

/** A team as the signed-in user is on it. */
export interface TeamRef {
  id: string;
  name: string;
  role: 'owner' | 'editor' | 'viewer';
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * The record of \a team's library on this device: brought down first when only the cloud has it,
 * and - when \a make, for the team's owner - made when the team has none yet. Null when there is
 * none and this user may not, or was not asked to, make it.
 */
export async function teamLibraryHere(
  userId: string,
  team: TeamRef,
  make: boolean,
): Promise<string | null> {
  const be = cloudBackend();
  if (!be?.teamLibrary) return null;
  const row = await be.teamLibrary(team.id);
  if (row) return here(userId, team, row);
  // `undefined`: the server has no team libraries yet, and a library made now would be refused.
  if (row === undefined || !make || team.role !== 'owner' || !be.makeTeamLibrary) return null;

  // Made as any project is - the sync's commit writes the row - then made the team's in one
  // update. Marked here first, so this device never lists it, even for the moment in between.
  const id = await saveProject(team.name, [], undefined, undefined, teamLibraryDir(team.id));
  try {
    await pushProject(userId, id);
    const uid = (await listSyncMeta()).find((m) => m.id === id)?.cloudUid;
    if (!uid) throw new Error("The team's library could not be saved to your account.");
    await be.makeTeamLibrary(uid, team.id);
    return id;
  } catch (e) {
    // Another of the owner's devices may have made one meanwhile: that one is the team's, and
    // this empty copy goes, from the account and from here.
    const theirs = await be.teamLibrary(team.id).catch(() => null);
    const uid = (await listSyncMeta()).find((m) => m.id === id)?.cloudUid;
    if (uid && theirs?.uid !== uid) await deleteCloudProject(uid, userId).catch(() => undefined);
    await deleteProject(id);
    if (theirs && theirs.uid !== uid) return here(userId, team, theirs);
    throw e;
  }
}

/** The library's record here, pulled when this device has not got it yet, and marked as one. */
async function here(
  userId: string,
  team: TeamRef,
  row: { id: string; uid: string; user_id: string; version?: number },
): Promise<string | null> {
  const own = row.user_id === userId;
  const pull = (localId: string) =>
    pullProjectNow(userId, {
      localId,
      remoteId: row.id,
      uid: row.uid,
      ownerId: row.user_id,
      role: own ? 'owner' : team.role === 'viewer' ? 'viewer' : 'editor',
    });
  const have = await localIdForCloudUid(row.uid);
  if (have) {
    await setTeamLibraryMarker(have, team.id);
    // Somebody else on the team has changed it since this copy came down: theirs comes down, so
    // a list shows what the team has. Not over changes of this device's own still to go up -
    // the next push meets theirs and takes the cloud's copy then.
    const meta = (await listSyncMeta()).find((m) => m.id === have);
    if (
      row.version !== undefined &&
      meta &&
      !meta.diverged &&
      (meta.baseVersion ?? 0) < row.version
    )
      await pull(have).catch((e: unknown) =>
        console.warn("The team's library was not refreshed:", e),
      );
    return have;
  }
  try {
    // Filed as any project is: the owner's under its row id, a member's under its uid.
    await pull(own ? row.id : row.uid);
  } catch (e) {
    throw new Error(
      own
        ? `The team's library could not be brought to this device: ${message(e)}`
        : "The team's library is not open to you yet: its key comes from the team owner's device the next time they open ZiroEDA.",
    );
  }
  const pulled = await localIdForCloudUid(row.uid);
  if (pulled) await setTeamLibraryMarker(pulled, team.id);
  return pulled;
}
