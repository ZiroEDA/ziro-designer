// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * Which of the account's projects are locked, by `projects.uid`, as this tab last heard it.
 *
 * A project's owner locks it from the Workspace, and from then until it is unlocked the database
 * refuses every change to it (20261223100000_project_lock.sql). This tab hears of a lock two
 * ways: the sync's listing, which carries the flag on every pass, and a push the database
 * refused. It hears of an unlock the same two ways - the listing, or a push that went through.
 * The editor reads it to say why its edits are staying on this device.
 */

const locked = new Set<string>();
const listeners = new Set<() => void>();
let generation = 0;

/** Record a project's lock as just learned; listeners hear only a change. */
export function setProjectLocked(uid: string, on: boolean): void {
  if (locked.has(uid) === on) return;
  if (on) locked.add(uid);
  else locked.delete(uid);
  generation += 1;
  for (const fn of listeners) fn();
}

/** Whether this tab knows of any locked project: a push that went through then asks which. */
export function anyProjectLocked(): boolean {
  return locked.size > 0;
}

export function isProjectLocked(uid: string | null | undefined): boolean {
  return !!uid && locked.has(uid);
}

/** For `useSyncExternalStore`: a subscription, and a snapshot that moves on every change. */
export function subscribeProjectLocks(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function projectLocksGeneration(): number {
  return generation;
}
