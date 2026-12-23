// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * Two-way project sync between IndexedDB (local) and the cloud.
 *
 * Strategy: **fast-forward on a version integer**, over the union of local and
 * cloud ids. Individual saves and deletes also mirror up while online (see
 * HomePage), so this full pass mainly matters at first sign-in on a new device.
 *
 * ### Why not last-write-wins on a timestamp
 *
 * It used to be exactly that, and the timestamp was `Date.now()` **from the
 * browser** — written into `projects.updated_at` and compared against another
 * machine's clock as if the two were one. A device a minute slow lost every
 * race regardless of what actually happened first, and the *contents* were never
 * consulted at all. Since opening a project rewrites its files (identical bytes,
 * fresh timestamp), the last tab to merely open a project won, and could
 * overwrite a different machine's real work.
 *
 * Now every row carries a `version` the server assigns, and a push states the
 * version it is replacing. Three cases, and they are git's:
 *
 *  - **base === cloud, no local change** — already in sync, do nothing.
 *  - **base === cloud, local changed** — fast-forward: push over that version.
 *  - **base < cloud** — the cloud moved. Pull. If this side *also* changed, that
 *    is a genuine conflict, and only then is the local copy forked aside.
 *
 * No clock takes part in any of it, and "changed" means the blob hashes differ.
 *
 * ### Failures are reported, not counted as success
 *
 * Every transfer used to be gathered into one `Promise.all`, whose rejection
 * the caller logged to the console and then displayed "✓ Projects synced"
 * anyway. Nothing a user could see distinguished a clean sync from one where
 * every project failed — which is how a fault that emptied eleven projects ran
 * for weeks without a report.
 *
 * So a per-project failure is now caught, kept, and returned. One project
 * failing no longer abandons the rest, and the caller receives a list it is
 * expected to show.
 *
 * Known limitation, unchanged: a delete made offline can be resurrected by the
 * other side on the next sync (no tombstones yet). Deletes while online
 * propagate fine.
 */

import {
  claimProject,
  deleteProject,
  exportManifest,
  exportProject,
  forkLocalCopy,
  hasDivergedLocally,
  importProject,
  knownPushedHashes,
  linkCloudProject,
  listSyncMeta,
  localCopyName,
  markSynced,
  hasContentToPush,
} from '../home/projectStore.js';
import { isManifestEntry, LockedProjectError, type ProjectRow } from './backend.js';
import { anyProjectLocked, setProjectLocked } from './project_lock.js';
import { syncTeamKeysSoon } from './teams.js';
import { sessionUnlocked } from './session_keys.js';
import type { SyncableProject } from '../home/projectStore.js';
import {
  cloudBackendInstalled,
  cloudDelete,
  cloudStoreListing,
  cloudGet,
  cloudGetRow,
  cloudGetRowRaw,
  cloudListMeta,
  cloudMemberships,
  assertStoreAnswers,
  cloudMissingObjects,
  cloudUpsert,
  restoreFromHistory,
  StaleBaseError,
} from './cloudStore.js';
import { mapLimit } from '../map_limit.js';

/**
 * How many projects are transferred at once.
 *
 * One. Each project in flight holds its whole file set -- see
 * ENCRYPT_CONCURRENCY in cloudStore.ts for what one file costs -- so this
 * multiplies that by however many run together. Five at once peaked at 1205 MB
 * on a 300 MB input, against 377 MB one at a time, and a browser tab dies long
 * before the first number. Each project still overlaps its own uploads
 * internally, so this costs latency only when there are many small projects.
 */
const PROJECT_CONCURRENCY = 1;

/** Progress callback: `done` of `total` transfers finished so far. */
export type SyncProgress = (done: number, total: number) => void;

/**
 * What one transfer turned out to be. A pull can become a repair, or stop
 * short and ask.
 */
type Outcome = 'pushed' | 'pulled' | 'healed' | 'conflict';

/**
 * A project that changed on both sides, reported rather than resolved.
 *
 * This used to be resolved here, by forking the local copy aside as
 * "<name> (local copy, <date>)" and then pulling. It was additive and lost
 * nothing, which is why it was built that way -- but it is a decision the sync
 * has no business making, and it makes it silently, and the user then finds
 * duplicates of their board in Open Project with no idea where they came from.
 * Which is exactly what happened.
 *
 * So nothing is copied and nothing is overwritten. The pull stops, the fact is
 * reported, and the two resolutions are things a person chooses:
 * `keepMine` or `keepBoth`. There is deliberately no "take the cloud's and
 * discard mine" -- that is the one outcome that destroys work, and it is not
 * something to offer as a button on a status pill.
 */
export interface SyncConflict {
  /** The key the local copy is filed under, which is what a resolution needs. */
  localId: string;
  /** For the sentence shown to the user. */
  name: string;
  /**
   * Why a person is being asked. `diverged` (the default): both sides changed
   * since they last agreed. `unreadable`: the cloud copy will not open with
   * the key this account holds - a row sealed under a key nobody has any
   * more (2026-09-21: a member's stale tab wrote it back under a key the
   * owner had rotated away) - so there is nothing to compare, only the local
   * copy to offer in its place. "Keep both" is not a choice for it: the
   * cloud copy cannot be taken.
   */
  reason?: 'diverged' | 'unreadable';
}

/**
 * A cloud copy that is damaged beyond any recovery this app can perform: its
 * blobs are gone, this machine has no copy, and no earlier version is intact.
 *
 * Distinguished from an ordinary failure because the two call for opposite
 * responses. An ordinary failure is worth retrying, and does on the next sync. A
 * project in this state will report the same thing on every sign-in for the life
 * of the account, so the only useful thing left is to let the user clear it out.
 */
export class UnrecoverableProject extends Error {
  constructor(
    readonly id: string,
    message: string,
  ) {
    super(message);
    this.name = 'UnrecoverableProject';
  }
}

/** What a completed reconcile did, and what it could not do. */
export interface SyncResult {
  pushed: number;
  pulled: number;
  /**
   * Projects whose cloud copy was unreadable and has been replaced with the
   * local one. Counted apart from `pushed` because it is a repair, not a save:
   * it is worth telling the user that a broken copy in their account was fixed.
   */
  healed: number;
  /**
   * Projects that changed on both sides. Neither copy has been touched; see
   * {@link SyncConflict}.
   */
  conflicts: SyncConflict[];
  /** One entry per project that failed. Empty means everything landed. */
  failures: {
    id: string;
    direction: 'push' | 'pull';
    message: string;
    /** Set when retrying can never help; the caller can offer to remove it. */
    unrecoverable?: boolean;
  }[];
}

/**
 * A failure, as a line a user can act on.
 *
 * The fallbacks are not defensive padding. `SyncResult.failures[0].message` is
 * the entire text of the banner in HomePage, so an error that carries an empty
 * message renders as "4 projects did not sync: " and tells nobody anything --
 * observed, with four real projects, and it cost a diagnosis round trip.
 * Plenty of things throw that way: a `new Error()` with no argument, a
 * rejected fetch with an empty body, a non-Error value like ''. Anything at
 * all beats a blank.
 */
const message = (e: unknown): string => {
  const text = e instanceof Error ? e.message : String(e);
  if (text.trim() !== '') return text;
  if (e instanceof Error) return e.name?.trim() || e.constructor?.name || 'unknown error';
  if (e === null || e === undefined) return `sync threw ${String(e)}`;
  try {
    const json = JSON.stringify(e);
    return json && json !== '{}' ? json : `unknown error (${typeof e})`;
  } catch {
    return `unknown error (${typeof e})`;
  }
};

/**
 * Which cloud project a local copy is a copy of, and what may be done to it.
 *
 * The two ids are the point. `localId` is the key IndexedDB files this copy
 * under; `remoteId` is the `id` the cloud row carries. For the user's own
 * projects they are the same string and always were. For a project shared with
 * them they are not, and cannot be: the owner's local id may already name
 * something of this user's, so a shared copy is filed under the project's `uid`
 * instead. Reconciling on `id` alone would then merge two unrelated projects.
 */
interface ProjectRef {
  localId: string;
  remoteId: string;
  uid?: string;
  /** The account that owns it -- also where its blobs live. */
  ownerId?: string;
  role: 'owner' | 'editor' | 'viewer';
}

/**
 * One pull per project at a time. The background pass and a person opening a project that is
 * not here yet can ask for the same one; the second waits on the first instead of writing the
 * same record twice at once.
 */
const pulling = new Map<string, Promise<Outcome>>();
function pullOnce(aLocalId: string, aPull: () => Promise<Outcome>): Promise<Outcome> {
  let p = pulling.get(aLocalId);
  if (!p) {
    p = aPull().finally(() => pulling.delete(aLocalId));
    pulling.set(aLocalId, p);
  }
  return p;
}

/**
 * Bring one project of the account onto this device now - the one being opened - whatever the
 * background pass is doing. A conflict cannot arise: there is no local copy to differ from.
 */
export async function pullProjectNow(
  userId: string,
  p: {
    localId: string;
    remoteId: string;
    uid?: string;
    ownerId?: string;
    role: 'owner' | 'editor' | 'viewer';
  },
): Promise<void> {
  await pullOnce(p.localId, () =>
    pullOne(userId, {
      localId: p.localId,
      remoteId: p.remoteId,
      ...(p.uid ? { uid: p.uid } : {}),
      ...(p.ownerId ? { ownerId: p.ownerId } : {}),
      role: p.role,
    }),
  );
}

/** Reconcile all local and cloud projects for the signed-in user. */
export async function syncAllProjects(
  userId: string,
  onProgress?: SyncProgress,
): Promise<SyncResult> {
  const result: SyncResult = { pushed: 0, pulled: 0, healed: 0, conflicts: [], failures: [] };
  if (!cloudBackendInstalled()) return result;

  const [localMeta, cloudMeta, roles] = await Promise.all([
    listSyncMeta(),
    cloudListMeta(),
    cloudMemberships(),
  ]);

  /**
   * A row with no owner comes from a database without the membership
   * migration, where everything visible is the signed-in user's own -- which is
   * what this assumed before any other kind of row existed. A shared row with
   * no membership entry should not be reachable at all, so the safe reading of
   * one is the least privileged.
   */
  const roleOf = (c: { uid?: string; ownerId?: string }): 'owner' | 'editor' | 'viewer' => {
    if (!c.ownerId || c.ownerId === userId) return 'owner';
    return (c.uid ? roles.get(c.uid) : undefined) ?? 'viewer';
  };

  // Two indexes, because there are two ways a local record is recognised. By
  // `uid` once it has one -- the only handle that means the same thing in two
  // accounts. By `id` otherwise, and then *only among this user's own rows*:
  // that is the migration path for records pushed before the column existed,
  // and confining it to their own projects is what stops a shared project that
  // happens to carry the same id from being mistaken for one of them.
  const byUid = new Map(cloudMeta.filter((c) => c.uid).map((c) => [c.uid!, c]));
  const mineById = new Map(
    cloudMeta.filter((c) => (c.ownerId ?? userId) === userId).map((c) => [c.id, c]),
  );

  // Thunks, not promises. A promise starts when it is made, so building them
  // in the loops below and joining with `Promise.all` ran every transfer at
  // once however the join behaved. Holding the work unstarted is what lets
  // the limit below mean anything.
  const ops: (() => Promise<void>)[] = [];

  // Count the transfers up front so the UI can show "n of m", ticking one as
  // each push/pull settles (order of completion, not of dispatch).
  let done = 0;
  const tick = (): void => {
    done++;
    onProgress?.(done, ops.length);
  };

  /**
   * Run one transfer, recording its outcome either way.
   *
   * The rejection is absorbed on purpose: a project that cannot be transferred
   * is a fact to report, not a reason to abandon the other nineteen. It reaches
   * the user through `SyncResult.failures`.
   */
  const track = (id: string, direction: 'push' | 'pull', start: () => Promise<Outcome>): void => {
    ops.push(() =>
      start().then(
        // What happened, not what was planned: a pull whose cloud copy turns out
        // to be unreadable is completed by pushing the local one, and reporting
        // that as a pull would describe the opposite of what took place.
        (outcome) => {
          if (outcome === 'pushed') result.pushed++;
          else if (outcome === 'pulled') result.pulled++;
          else if (outcome === 'healed') result.healed++;
          // A conflict is counted by `pendingConflicts` below, which knows the
          // project's name; there is nothing to add here.
          tick();
        },
        (e) => {
          // The banner has room for one line of the first failure only, so the
          // whole error goes to the console: stack, cause, and any fields a
          // backend hung on it. Without this, a project that will not sync is
          // diagnosed by guesswork.
          console.error(`sync: ${direction} failed for project ${id}:`, e);
          result.failures.push({
            id,
            direction,
            message: message(e),
            ...(e instanceof UnrecoverableProject ? { unrecoverable: true } : {}),
          });
          tick();
        },
      ),
    );
  };

  const matched = new Set<(typeof cloudMeta)[number]>();

  for (const here of localMeta) {
    const there = (here.cloudUid ? byUid.get(here.cloudUid) : undefined) ?? mineById.get(here.id);
    if (there) matched.add(there);

    const ref: ProjectRef = {
      localId: here.id,
      remoteId: there?.id ?? here.id,
      ...(there?.uid ? { uid: there.uid } : {}),
      ...(there?.ownerId ? { ownerId: there.ownerId } : {}),
      role: there ? roleOf(there) : 'owner',
    };

    // Record what was just learned, so later passes match on `uid` instead of
    // falling back to the id -- and so a project pushed before the column
    // existed acquires its identity without a round trip of its own.
    if (there?.uid && there.uid !== here.cloudUid) {
      await linkCloudProject(here.id, {
        uid: there.uid,
        cloudId: there.id,
        ...(there.ownerId ? { ownerId: there.ownerId } : {}),
        role: ref.role,
      });
    }

    // In its owner's Recycle Bin (the Workspace's Delete): never pushed, never pulled. Checked
    // before the versions, because binning is an update and moves the version.
    //
    // A copy with nothing unpushed is dropped from this device; its history stays, and a restore
    // pulls the project back under the same id and finds it. Not pushed back: that is what a
    // vanished row used to cause (below), and why a binned row stays and says so.
    //
    // A copy with edits the account does not have is left exactly as it is. Pushing them is
    // refused (the version moved), and the pull that refusal falls back to would weigh them
    // against the bin's copy as a conflict - for a project its owner has thrown away. Kept here,
    // they are not lost: restored, it syncs as any concurrent edit; deleted for good, the row is
    // gone and this copy goes up as the project it now is.
    // Locked by its owner, or no longer: what the editor says about this project follows the row.
    if (there?.uid) setProjectLocked(there.uid, !!there.locked);

    if (there?.deleted) {
      if (!here.diverged) {
        try {
          await deleteProject(here.id);
        } catch (e) {
          console.warn(`sync: could not remove binned project ${here.id}:`, e);
        }
      }
      continue;
    }

    // Local only: a project made on this machine, or one the cloud has never
    // seen. Pushed as base 0, which asserts no such row exists.
    if (!there) {
      // Base 0, and not the record's `baseVersion`: this branch IS the finding
      // that the cloud has no such row, so the version this copy once came from
      // describes a row that is gone. Passing it asks the compare-and-swap to
      // update something absent, which refuses, and the refusal used to be read
      // as staleness and answered with a pull of nothing.
      //
      // Rows do disappear: deleted from another device, or from the database
      // directly. The local record still remembers the version it last agreed
      // with, and nothing rewrites that when the row goes.
      track(here.id, 'push', () => pushFallingBackToPull(userId, ref, 0));
    } else if (here.baseVersion === there.version) {
      // Up to date with the cloud. Push only if this side actually changed --
      // and "changed" is the file hashes, so opening a project does not qualify
      // and the account is not written to for nothing.
      //
      // A viewer's copy is never pushed. Their edits are real and are kept, but
      // they are edits to somebody else's project: the write is refused, and
      // attempting it every pass would report a failure they can do nothing
      // about. It surfaces as a forked local copy the next time the cloud side
      // moves, which is where work that cannot go up belongs.
      //
      // One more reason to push, with the account open: a row of the owner's
      // that is still plaintext on the server. "Encrypted on its next push"
      // is the migration rule, and a project that never changes never pushes,
      // so the library folders and any untouched board would have stayed in
      // the clear for good. The browser check found exactly that.
      //
      // Nor is a locked one: the database refuses every change to it until its owner unlocks it.
      // The edits stay on this device, and the first pass that finds it unlocked pushes them -
      // nobody could have moved the cloud copy meanwhile, so it is still the version they are on.
      const stillPlaintext = sessionUnlocked() && ref.role === 'owner' && there.encrypted === false;
      if ((here.diverged || stillPlaintext) && ref.role !== 'viewer' && !there.locked) {
        track(here.id, 'push', () => pushFallingBackToPull(userId, ref));
      }
    } else {
      // The cloud has moved since this copy last agreed with it. Pull;
      // `pullOne` forks the local copy aside if it also changed.
      track(here.id, 'pull', () => pullOne(userId, ref, result.conflicts));
    }
  }

  // Cloud rows nothing local matched: a project from another device, or one
  // just shared with this user. Nothing here to weigh against them.
  for (const there of cloudMeta) {
    if (matched.has(there)) continue;
    // Binned: nothing to bring down until its owner restores it.
    if (there.deleted) continue;
    if (there.uid) setProjectLocked(there.uid, !!there.locked);
    const role = roleOf(there);
    // A shared project is filed under its `uid`, never under the id its owner's
    // browser gave it: that id may already name a project of this user's, and
    // importing over it would replace their work with somebody else's.
    const localId = role === 'owner' ? there.id : (there.uid ?? there.id);
    track(localId, 'pull', () =>
      pullOnce(localId, () =>
        pullOne(
          userId,
          {
            localId,
            remoteId: there.id,
            ...(there.uid ? { uid: there.uid } : {}),
            ...(there.ownerId ? { ownerId: there.ownerId } : {}),
            role,
          },
          result.conflicts,
        ),
      ),
    );
  }

  // One line saying what this pass decided, because "it did nothing" and "it
  // was never asked" look identical from outside and the difference is the
  // whole diagnosis. Cheap: one log per sync, not per project. Worded for whoever opens the
  // console worried about their designs: what is backed up, where, and that it is encrypted.
  console.info(
    `Backup: ${localMeta.length} on this device, ${cloudMeta.length} in your account, ${ops.length} to bring up to date. Files are encrypted on this device before they are sent; only you can open them.`,
  );
  if (ops.length > 0) onProgress?.(0, ops.length);
  await mapLimit(ops, PROJECT_CONCURRENCY, (run) => run());
  // No plaintext sweep here any more (switched off 11-04). `sweepPlaintextBlobs`
  // keeps every object a project's CURRENT manifest names and removes the rest
  // - which includes every blob only a past version names, the objects
  // `restoreFromHistory` exists to find. `cloudDelete` learned this the hard way
  // and counts histories; the sweep did not, and ran at the end of every sync:
  // on 11-04, 1,023 history references across 42 encrypted projects pointed at
  // deleted objects. It can also race a push in another tab, removing blobs
  // uploaded but not yet committed (3 current projects, 10-27 to 10-30). It
  // comes back only when it counts histories and spares recent uploads.

  // Team projects this user owns: keys to seal for people who joined, new keys where somebody
  // left. Rides along, at most once a minute, and never fails the sync (teams.ts).
  syncTeamKeysSoon();
  return result;
}

/**
 * Push, and if the cloud moved underneath us in the meantime, pull instead.
 *
 * The listing this pass planned from was read at the start of it, so by the
 * time a transfer runs another device may have committed. That is an ordinary
 * race, not a fault, and the resolution is the same one `pullOne` already
 * implements: take the cloud's copy, forking this side aside first if it too
 * has changed. Reporting it as a failed push would put a red banner in front of
 * the user for something the next line of code can settle correctly.
 */
async function pushFallingBackToPull(
  userId: string,
  ref: ProjectRef,
  base?: number,
): Promise<Outcome> {
  try {
    return await pushOne(userId, ref.localId, base);
  } catch (e) {
    if (!(e instanceof StaleBaseError)) throw e;
    // Base 0 is refused when a row of that id DOES exist, which is what it
    // asserts against -- an imported copy carries the id of the row it came
    // from, and must not overwrite it. So this stays a pull rather than a
    // failure, which is the case it was written for.
    return pullOne(userId, ref);
  }
}

/**
 * Send the local copy up.
 *
 * `cloudUpsert` commits only after every blob it names is stored and confirmed,
 * so a throw here means nothing in the cloud changed. The two bookkeeping
 * writes that follow are therefore reached only on a real success — recording
 * "these sides agree" after a failed push is what let a damaged copy be treated
 * as the agreed one.
 */
async function pushOne(userId: string, id: string, base?: number): Promise<Outcome> {
  // `id` is the *local* key throughout. Which cloud row this writes, and whose
  // account its blobs go to, comes from the record itself -- `exportManifest`
  // carries the project's `uid`, the row's own id and its owner -- so a shared
  // project is committed where it lives rather than copied into the pusher's
  // account. `cloudUpsert` refuses outright if the role is viewer.
  // A manifest, not the whole project: names, hashes and sizes, with the bytes
  // left in the store until a blob actually has to be uploaded. Encoding every
  // file to base64 to find out that none of them changed cost about 400 ms of
  // main thread on a 10 MB project, every time edits settled.
  const p = await exportManifest(id);
  if (!p) return 'pushed';
  // What the last landed push put in the store. Those blobs are still
  // referenced by the cloud row, so they need neither storing nor confirming
  // again, which is most of the cost of pushing a project that barely changed.
  //
  // `baseVersion` is the version this copy came from. Undefined means it has
  // never been in the cloud, which is stated as base 0: the commit lands only
  // if no such row exists, so a project another device already created under
  // this id is never silently overwritten.
  const { manifest, version, uid } = await cloudUpsert(
    userId,
    p,
    await knownPushedHashes(id),
    // `base` overrides only where the caller knows the row it is replacing
    // better than the local record does — the repair path, which has just read
    // the damaged row and is deliberately overwriting it.
    base ?? p.baseVersion ?? 0,
  );
  // Only after the write lands: a project that has been pushed belongs to this
  // account, so the next person to sign in on this browser does not inherit it.
  await claimProject(id, userId);
  // The two sides agree as of this push (#367), and this is what it agrees on:
  // these blobs, at that version.
  await markSynced(
    id,
    manifest.map((m) => m.hash),
    version,
  );

  // A project's global identity is assigned by the server when the row is
  // created, so a push cannot know it and `commitProject` returns the version
  // rather than the uid. Without this, a project made and saved in one sitting
  // has no identity recorded until the next full reconcile — and everything
  // that names a project across accounts needs one, so Share would truthfully
  // but uselessly report that a project already sitting in the cloud cannot be
  // shared yet.
  //
  // One extra read, and only ever on the first push of a project: afterwards
  // the record has the uid and this is skipped.
  // A first commit is always the caller's own project -- the function refuses
  // to create a row inside another account, and says so -- so the owner is
  // known without asking anybody. Recorded because it is what addresses the
  // blobs, and the fallback that stands in for it is only right by coincidence.
  if (!p.cloudOwnerId) {
    await linkCloudProject(id, { ownerId: userId, role: 'owner' });
  }

  // Only for a record that predates minting its own identity. A project made by
  // this build already named itself at creation, so there is nothing to learn
  // and no extra round trip to pay for.
  // An encrypted commit names its own identity (the key row hangs off it);
  // record it, so the next push and the key lookup agree on which project.
  if (!p.cloudUid && uid) {
    await linkCloudProject(id, { uid, cloudId: p.cloudId ?? id, role: p.cloudRole ?? 'owner' });
  } else if (!p.cloudUid) {
    try {
      const row = await cloudGetRow(p.cloudId ?? id);
      if (row?.uid) {
        await linkCloudProject(id, {
          uid: row.uid,
          cloudId: row.id,
          ...(row.user_id ? { ownerId: row.user_id } : {}),
          role: 'owner',
        });
      }
    } catch (e) {
      // Never fatal. The push landed; this is bookkeeping that the next
      // reconcile will do anyway.
      console.warn(`project identity not recorded for "${p.name}":`, e);
    }
  }
  return 'pushed';
}

/**
 * Take the cloud's copy — but not over unsynced local work, and not when the
 * copy cannot be fetched intact.
 *
 * Reconciliation is last-write-wins on `updatedAt`, so a pull overwrites the
 * local record wholesale. That is fine when the local side has not changed
 * since it last agreed with the cloud, and destroys a day's work when it has:
 * edit offline on a laptop, edit on a desktop, sign in, and one side vanished
 * with no prompt and no copy (#367). The local copy is kept as a **new
 * project** first — additive and reversible, where the alternative is losing
 * one side silently.
 *
 * `cloudGet` now verifies every blob against the hash the manifest committed
 * and throws on any that is missing or corrupt, so a partial fetch cannot reach
 * `importProject` disguised as a complete one.
 */
async function pullOne(
  userId: string,
  ref: ProjectRef,
  /** Where a both-sides-changed project is reported instead of resolved. */
  conflicts?: SyncConflict[],
): Promise<Outcome> {
  try {
    // Asked BEFORE the files are fetched. A conflict needs the project's name
    // and nothing else, and `cloudGet` downloads every blob -- so checking
    // afterwards paid for a whole project to decide not to use it.
    if (await hasDivergedLocally(ref.localId)) {
      const row = await cloudGetRow(ref.remoteId, ref.uid);
      // "Diverged" means the files differ from the ones the two sides last
      // AGREED on -- which is not the same as differing from what the cloud
      // holds now. Both sides can have moved to the same place: the same edit
      // made twice, a rename round-tripped, a push whose reply was lost and
      // then repeated. Asking somebody to choose between two identical copies
      // is the worst version of asking at all, so the manifests are compared
      // first and the answer is simply recorded.
      //
      // Free: the row was already fetched for its name, and it carries the
      // hashes.
      const mine = await exportManifest(ref.localId);
      if (row && mine && sameContent(row, mine)) {
        await markSynced(
          ref.localId,
          mine.files.map((f) => f.hash!),
          Number(row.version ?? 1),
        );
        return 'pulled';
      }
      conflicts?.push({ localId: ref.localId, name: row?.plain?.name ?? row?.name ?? ref.localId });
      // Neither side touched. See `SyncConflict`.
      return 'conflict';
    }
    return await takeCloudCopy(userId, ref);
  } catch (e) {
    // A row this account's key will not open. Not damage the app can prove
    // (somebody could hold that key), so not repaired on its own; but with a
    // usable copy on this device it is a choice a person can make, and the
    // alternative is the same red failure on every sync for the life of the
    // account. A viewer's local copy is not theirs to put over the owner's.
    if (isDecryptFailure(e) && ref.role !== 'viewer' && conflicts) {
      const local = await exportProject(ref.localId);
      if (local?.files.some((f) => (f.gzB64?.length ?? 0) > 0)) {
        conflicts.push({ localId: ref.localId, name: local.name, reason: 'unreadable' });
        return 'conflict';
      }
    }
    return await repairUnreadable(userId, ref, e);
  }
}

/** WebCrypto's answer to the wrong key or a tampered ciphertext. */
const isDecryptFailure = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { name?: string }).name === 'OperationError';

/**
 * Whether a cloud row and a local copy hold the same files.
 *
 * By content, since that is the only thing that decides whether there is
 * anything to reconcile. A legacy row that names no hashes cannot be compared
 * this way and is reported as a conflict rather than guessed at -- being wrong
 * here means overwriting one side.
 */
function sameContent(row: ProjectRow, local: SyncableProject): boolean {
  // An encrypted row's `files` are blob ids; the hashes are in the plain view.
  const rowFiles = row.plain?.files ?? row.files ?? [];
  const theirs = rowFiles.filter(isManifestEntry);
  if (theirs.length !== rowFiles.length) return false;
  const mine = local.files.map((f) => f.hash).filter((h): h is string => !!h);
  if (mine.length !== local.files.length) return false;
  if (theirs.length !== mine.length) return false;
  // A project cannot hold two files of the same name, so the multiset of
  // hashes is the whole comparison and order is not part of it.
  const a = [...theirs.map((f) => f.hash)].sort();
  const b = [...mine].sort();
  return a.every((h, i) => h === b[i]);
}

/**
 * Take the cloud's copy, without asking whether that is the right thing to do.
 *
 * Separate from {@link pullOne} because an explicit resolution has already
 * settled that question -- and calling `pullOne` after setting the local copy
 * aside would find the original still diverged and report the same conflict
 * again.
 */
async function takeCloudCopy(userId: string, ref: ProjectRef): Promise<Outcome> {
  try {
    const p = await cloudGet(ref.remoteId, ref.uid);
    if (!p) return 'pulled';
    // Filed under the local key, which for a shared project is not the id the
    // row carries -- `cloudGet` reports the row's identity and leaves the
    // filing decision here, because only this side knows what is already taken.
    await importProject({ ...p, id: ref.localId, cloudRole: ref.role });
    return 'pulled';
  } catch (e) {
    return await repairUnreadable(userId, ref, e);
  }
}

/**
 * The ref for a local copy, read back from its own record.
 *
 * Everything a transfer needs to name the cloud row is on the record, and for a
 * shared project none of it is the local key -- so a caller holding only that
 * key cannot assume anything and has to ask.
 */
async function refFor(localId: string): Promise<ProjectRef | null> {
  const p = await exportManifest(localId);
  if (!p) return null;
  return {
    localId,
    remoteId: p.cloudId ?? localId,
    ...(p.cloudUid ? { uid: p.cloudUid } : {}),
    ...(p.cloudOwnerId ? { ownerId: p.cloudOwnerId } : {}),
    role: p.cloudRole ?? 'owner',
  };
}

/**
 * Resolve a conflict by keeping this machine's copy: push it over whatever the
 * cloud is at now.
 *
 * The base comes from the row as it stands rather than from the local record,
 * whose own base is stale by definition -- that is what the conflict was.
 */
/**
 * Remove an owner's plaintext blobs, once nothing refers to them.
 *
 * A project written before encryption left its files in the store under
 * their plaintext hashes, and the encrypted rewrite left them there: the same
 * blob may be addressed by another plaintext row of the same owner, so no
 * single push may delete it. This runs after a sync, only when EVERY row the
 * user owns carries `enc_meta`, and removes every object under the owner's
 * namespace that no row's manifest names. It is the last plaintext to go.
 *
 * Returns how many objects went, or null when it was not yet time.
 */
export async function sweepPlaintextBlobs(userId: string): Promise<number | null> {
  if (!cloudBackendInstalled() || !sessionUnlocked()) return null;
  const listing = cloudStoreListing();
  if (!listing) return null;
  const rows = await Promise.all(
    (await cloudListMeta())
      .filter((m) => m.ownerId === userId)
      .map((m) => cloudGetRow(m.id, m.uid)),
  );
  const own = rows.filter((r): r is NonNullable<typeof r> => r !== null);
  if (own.length === 0 || own.some((r) => !r.enc_meta)) return null;
  const referenced = new Set<string>();
  for (const r of own)
    for (const f of r.files ?? []) if (isManifestEntry(f)) referenced.add(f.hash);
  const objects = await listing.list(`${userId}/`);
  const stale = objects.filter((path) => !referenced.has(path.slice(path.lastIndexOf('/') + 1)));
  if (stale.length > 0) await listing.remove(stale);
  return stale.length;
}

export async function resolveKeepMine(userId: string, localId: string): Promise<void> {
  if (!cloudBackendInstalled()) return;
  const ref = await refFor(localId);
  if (!ref) return;
  // The raw row: only its version is wanted, and an `unreadable` conflict is
  // one whose contents cannot be opened - the push below replaces them.
  const row = await cloudGetRowRaw(ref.remoteId, ref.uid);
  await pushOne(userId, localId, row ? Number(row.version ?? 1) : 0);
}

/**
 * Resolve a conflict by keeping both: this machine's copy becomes a project of
 * its own, and the cloud's is then taken.
 *
 * The same thing the sync used to do by itself, and the entire difference is
 * that somebody asked for it. A copy nobody asked for is a duplicate; a copy
 * somebody chose is a copy.
 */
export async function resolveKeepBoth(userId: string, localId: string): Promise<void> {
  if (!cloudBackendInstalled()) return;
  const ref = await refFor(localId);
  if (!ref) return;
  const row = await cloudGetRow(ref.remoteId, ref.uid);
  await forkLocalCopy(localId, localCopyName(row?.name ?? localId, new Date()));
  await takeCloudCopy(userId, ref);
}

/**
 * A pull failed. If the cloud copy is unreadable *because its objects are not
 * there*, replace it with the local one; otherwise re-throw.
 *
 * A row that references objects the store does not have cannot be downloaded by
 * anyone, ever. It is not a copy of anything, so there is nothing to weigh
 * against the local copy and nothing to lose by overwriting it — and leaving it
 * alone means the same project fails on every sync for the life of the account,
 * which is exactly what was happening to eleven projects written before the
 * commit protocol existed.
 *
 * Three conditions, all required, because this is the one place a sync
 * overwrites the cloud with something the user did not ask it to:
 *
 *  - the store must *definitely* answer "absent" (`cloudMissingObjects`
 *    propagates anything that could not be asked, so a dropped connection or an
 *    expired token is never mistaken for damage);
 *  - the local copy must exist and have contents, checked with the same
 *    predicate that guards imports, so a damaged local copy cannot be promoted
 *    over a damaged remote one;
 *  - and the push itself is the ordinary commit protocol, which verifies every
 *    blob before it writes the row.
 *
 * When there is nothing local to repair from, the copy really is gone, and the
 * error says so in terms of the project rather than of a storage path.
 */
async function repairUnreadable(userId: string, ref: ProjectRef, cause: unknown): Promise<Outcome> {
  const damage = await cloudMissingObjects(ref.remoteId, ref.uid); // throws on "could not ask"
  if (!damage || damage.missing === 0) throw cause; // readable copy, real failure

  // A project this user may only read is not theirs to rewrite. Every step
  // below ends in overwriting the cloud copy from a local one, which for a
  // viewer means replacing the owner's project with whatever is in this
  // browser -- and the write would be refused anyway, one blob upload later.
  if (ref.role === 'viewer') throw cause;

  // Everything below treats "absent" as fact — it overwrites the cloud copy,
  // and failing that, tells the user their project is gone. So the answer has
  // to be worth that: a listing under row-level security returns nothing at all
  // when the request is not authorised, and returns it *without an error*, so a
  // session that lapsed mid-pass reads exactly like an emptied bucket.
  //
  // That is not a hypothetical. It condemned a project with 138 intact versions
  // whose blobs were all present, and offered to delete it.
  await assertStoreAnswers(userId);

  // "Has contents" rather than "exists": a local copy whose files are all empty
  // is the same damage in the other direction, and promoting it over the remote
  // one would destroy the last thing a recovery could come from.
  const local = await exportProject(ref.localId);
  const usable = !!local && local.files.some((f) => (f.gzB64?.length ?? 0) > 0);
  if (!usable) {
    // Nothing on this machine to restore from, so the last place to look is the
    // project's own history. Blobs are only collected when no row references
    // them, so an older manifest's objects often outlive the row that replaced
    // it, and for a project damaged before the commit protocol existed that
    // version may be the only readable copy anywhere.
    const restored = await restoreFromHistory(userId, ref.remoteId, ref.uid);
    if (restored) {
      const p = await cloudGet(ref.remoteId, ref.uid);
      if (p) await importProject({ ...p, id: ref.localId, cloudRole: ref.role });
      return 'healed';
    }
    throw new UnrecoverableProject(
      ref.localId,
      `the cloud copy of "${damage.name || local?.name || ref.localId}" cannot be recovered: ` +
        `${damage.missing} of ${damage.total} files are missing from storage, ` +
        `there is no copy on this device, and no earlier version is intact`,
    );
  }

  // Over the damaged row, at the version it is actually at. The local record's
  // own base is stale or absent here by definition — that is what being
  // unreadable means — and stating 0 would claim the project is new and be
  // refused for the very row this is repairing.
  await pushOne(userId, ref.localId, damage.version);
  return 'healed';
}

/**
 * Mirror a single saved project up to the cloud. Throws if it did not land.
 *
 * A stale base is the one failure that is not a failure: another tab or machine
 * committed while this one was editing. Retrying the same write would either
 * fail again or, under the old protocol, silently destroy their work — so the
 * answer is to reconcile this one project, which pulls and forks the local copy
 * aside if it too has changed. Nothing is lost either way.
 */
export async function pushProject(
  userId: string,
  id: string,
  opts: {
    /**
     * Push only when the files differ from what the cloud holds - for the pushes
     * a *write* triggers, which include byte-identical rewrites. A rename changes
     * no file and must still push, so it is opt-in.
     */
    onlyIfChanged?: boolean;
  } = {},
): Promise<void> {
  if (!cloudBackendInstalled()) return;
  if (opts.onlyIfChanged && !(await hasContentToPush(id))) return;
  try {
    await pushOne(userId, id);
    // Through, so not locked: a lock lifted since this tab last heard is lifted here too.
    if (anyProjectLocked()) {
      const uid = (await exportManifest(id))?.cloudUid;
      if (uid) setProjectLocked(uid, false);
    }
  } catch (e) {
    // Refused because its owner locked it: said once, by the editor, and not retried - the
    // caller hears it as LockedProjectError, which is not a failure to back off from.
    if (e instanceof LockedProjectError) {
      const uid = (await exportManifest(id))?.cloudUid;
      if (uid) setProjectLocked(uid, true);
      throw e;
    }
    if (!(e instanceof StaleBaseError)) throw e;
    // Read back from the record rather than assuming the local id names the
    // row: for a shared project it does not, and pulling by it would fetch
    // whatever else happens to carry that id -- or nothing.
    const p = await exportManifest(id);
    await pullOne(userId, {
      localId: id,
      remoteId: p?.cloudId ?? id,
      ...(p?.cloudUid ? { uid: p.cloudUid } : {}),
      ...(p?.cloudOwnerId ? { ownerId: p.cloudOwnerId } : {}),
      role: p?.cloudRole ?? 'owner',
    });
  }
}

/**
 * Mirror a delete up to the cloud.
 *
 * The identity is resolved from the account's own listing rather than from the
 * local record, because the record is normally gone by the time this runs. A
 * shared project is filed locally under its `uid`, so that is the first thing
 * to look for; an owned one is filed under the row's id.
 *
 * `cloudDelete` decides what a delete *means*: the owner destroys the project,
 * anyone else gives up their membership.
 */
export async function deleteCloudProject(id: string, userId?: string): Promise<void> {
  if (!cloudBackendInstalled()) return;
  const meta = await cloudListMeta();
  const hit =
    meta.find((m) => m.uid === id) ??
    meta.find((m) => m.id === id && (m.ownerId ?? userId) === userId);
  if (!hit) return;
  await cloudDelete(hit.id, {
    ...(hit.uid ? { uid: hit.uid } : {}),
    ...(userId ? { signedInUser: userId } : {}),
  });
}

/**
 * Drop a row the sync pass reported as unrecoverable, and *only* the row.
 *
 * The blobs it names are supposed to be missing already, so there is nothing to
 * reclaim by collecting them — and if the report was wrong, collecting them is
 * what would turn a false alarm into the real thing.
 */
export async function forgetDamagedProject(id: string): Promise<void> {
  if (!cloudBackendInstalled()) return;
  await cloudDelete(id, { keepBlobs: true });
}
