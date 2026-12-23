// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * [ours] Teams: a group whose projects are shared with every member (20261223140000_teams.sql).
 *
 * The server keeps the memberships in step - joining a team makes you a member of its projects,
 * leaving takes that away at once. What it cannot do is hand out keys: every project is encrypted
 * to keys only its people hold. So the project owner's device does the rest whenever it can -
 * seals the project key to team members who have none, and makes a new key for a project
 * somebody has left, so nothing written afterwards opens with the one they kept.
 */
import type { CloudBackend } from './backend.js';
import { cloudBackend, rotateProjectKey } from './cloudStore.js';
import { remainingMembers } from './project_sharing.js';
import {
  projectKeyFor,
  sessionUnlocked,
  sessionUserId,
  shareProjectKeyWith,
} from './session_keys.js';

/** What a device did for its owner's team projects, for the log and the tests. */
export interface TeamKeyReport {
  sealed: number;
  rotated: number;
  /** Projects whose work stays for next time: locked, or the key could not be read. */
  deferred: number;
}

/**
 * Seal and rotate whatever the server says the signed-in owner's projects need. Each project
 * on its own: one that cannot be done now - locked, whose new key could not be written - stays
 * on the server's list and is done the next time.
 */
export async function syncTeamKeys(
  be: CloudBackend | null = cloudBackend(),
): Promise<TeamKeyReport> {
  const report: TeamKeyReport = { sealed: 0, rotated: 0, deferred: 0 };
  if (!be?.teamKeyWork || !sessionUnlocked()) return report;
  const me = sessionUserId();
  for (const w of await be.teamKeyWork()) {
    try {
      if (w.rotate) {
        // A new key for everybody still on the project - which seals it to the missing too.
        const people = be.projectRoster ? await be.projectRoster(w.project_uid) : [];
        await rotateProjectKey(w.project_uid, await remainingMembers(people));
        await be.clearKeyRotation?.(w.project_uid);
        report.rotated++;
        continue;
      }
      if (!w.missing.length || !be.publicKeysOf) continue;
      const key = await projectKeyFor(be, me, w.project_uid);
      if (!key) {
        report.deferred++;
        continue;
      }
      const keys = await be.publicKeysOf(w.missing);
      for (const userId of w.missing) {
        const publicKey = keys.get(userId);
        // Somebody who has never unlocked an account has no public key yet: next time.
        if (!publicKey) continue;
        await shareProjectKeyWith(be, w.project_uid, key, { userId, publicKey });
        report.sealed++;
      }
    } catch {
      report.deferred++;
    }
  }
  return report;
}

let lastRun = 0;
let running: Promise<TeamKeyReport> | null = null;

/**
 * {@link syncTeamKeys} from the sync loop: at most once a minute, never two at once, and never
 * failing the sync it rides along with.
 */
export function syncTeamKeysSoon(now = Date.now()): void {
  if (running || now - lastRun < 60_000) return;
  lastRun = now;
  running = syncTeamKeys()
    .catch(() => ({ sealed: 0, rotated: 0, deferred: 0 }))
    .finally(() => {
      running = null;
    });
}
