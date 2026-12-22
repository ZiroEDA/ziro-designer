// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * [ours] Create, rename and delete a stored project: what happens after the question has been
 * asked and answered.
 *
 * The project manager asks with KiCad's dialogs (`HomePage`); the account workspace asks with
 * its own and sends the answer through `workspace_bridge/`. What the store and the cloud do
 * next is the same either way, and is kept here once - a rename that reached only the local
 * record would come back on the next device that syncs, and a delete that forgot the local
 * history would leave snapshots of a board nobody can reach.
 */
import { deleteCloudProject, pushProject } from '../cloud/sync.js';
import { deleteProjectHistory, recordSnapshot } from './local_history_store.js';
import { newProjectFiles, sanitizeProjectName } from './new_project.js';
import {
  cloudIdentityOf,
  deleteProject,
  listProjects,
  renameProject,
  saveProject,
} from './projectStore.js';

/** Rename locally, then carry the name to the cloud copy, which holds it too. */
export async function renameStoredProject(
  id: string,
  name: string,
  userId: string | null,
): Promise<void> {
  await renameProject(id, name);
  if (userId)
    void pushProject(userId, id).catch((err) => console.warn('Cloud rename failed:', err));
}

/**
 * Delete from this browser, its local history with it, and from the account. On a project
 * somebody shared, the cloud half leaves it rather than deleting it (`deleteCloudProject`).
 */
export async function deleteStoredProject(id: string, userId: string | null): Promise<void> {
  await deleteProject(id);
  // Nothing else will ever reference these snapshots again.
  await deleteProjectHistory(id);
  if (userId)
    void deleteCloudProject(id, userId).catch((e) => console.warn('Cloud delete failed:', e));
}

/**
 * KiCad's File > New Project from the default template - the three files `newProjectFiles`
 * writes - stored and, signed in, pushed. Returns the new project's local id and `uid`, or why
 * it was refused: an empty name, or one this account already uses (the manager refuses the
 * same, since a project is found by its name in Open Project).
 */
export async function createStoredProject(
  rawName: string,
  userId: string | null,
): Promise<{ id: string; uid: string } | { refusal: string }> {
  const name = sanitizeProjectName(rawName);
  if (!name) return { refusal: 'A project needs a name.' };
  const taken = (await listProjects()).some((p) => p.name.toLowerCase() === name.toLowerCase());
  if (taken) return { refusal: `There is already a project called "${name}".` };
  const files = newProjectFiles(name).map((f) => ({ name: f.name, bytes: f.bytes! }));
  const id = await saveProject(name, files);
  void recordSnapshot(id, files, 'save', name);
  if (userId)
    void pushProject(userId, id, { onlyIfChanged: true }).catch((e) =>
      console.warn('Cloud push failed:', e),
    );
  const uid = (await cloudIdentityOf(id))?.uid;
  if (!uid) return { refusal: 'The project was saved but has no address yet.' };
  return { id, uid };
}
