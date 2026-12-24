// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * [ours] Who is on a project and how its link opens it, read and changed - the half of the Share
 * panel (`home/ShareButton.tsx`) that is not a panel.
 *
 * Out of the component because a second caller needs exactly these steps: the account workspace
 * asks for them through `workspace_bridge/`. Two copies of "remove a member" would be two
 * chances to forget the key rotation, and a member removed without it keeps a key that still
 * opens every later version of the project.
 */
import { cloudBackend, rotateProjectKey } from './cloudStore.js';
import { projectKeyFor, sessionUnlocked, sessionUserId } from './session_keys.js';
import { invitationsStillWaiting } from '../home/share_rows.js';

export type MemberRole = 'viewer' | 'editor';

export interface SharingPerson {
  user_id: string;
  email: string;
  role: string;
  joined_at: string;
}

export interface SharingState {
  linkAccess: MemberRole | null;
  people: SharingPerson[];
  /** Invitations by address that nobody has redeemed yet. */
  pending: { token: string; email: string; role: string }[];
  /** The project key, when this session can open it: what a link carries in its fragment. */
  key: Uint8Array | null;
  /** Who owns it; null when the server shows this user no such project. */
  ownerId?: string | null;
}

/** Everything the panel shows, read fresh: the server decides, never a value held from before. */
export async function readSharing(uid: string): Promise<SharingState> {
  const be = cloudBackend();
  if (!be) return { linkAccess: null, people: [], pending: [], key: null };
  const [row, roster, invites] = await Promise.all([
    be.getProject('', uid),
    be.projectRoster ? be.projectRoster(uid) : Promise.resolve([]),
    be.pendingInvites ? be.pendingInvites(uid) : Promise.resolve([]),
  ]);
  return {
    ownerId: row?.user_id ?? null,
    linkAccess: row?.link_access ?? null,
    people: roster,
    pending: invitationsStillWaiting(invites, roster),
    key: sessionUnlocked() ? await projectKeyFor(be, sessionUserId(), uid) : null,
  };
}

/**
 * Everyone who keeps the key after a change, with the public key it is sealed to.
 *
 * Whoever leaves must not keep the key, and a link turned off must open nothing: both rotate
 * the project key, re-wrapping the file keys (never the files) and re-sealing it for everyone
 * who stays.
 */
export async function remainingMembers(
  people: readonly SharingPerson[],
  except?: string,
): Promise<{ userId: string; publicKey: Uint8Array }[]> {
  const be = cloudBackend();
  if (!be?.publicKeysOf) return [];
  const ids = people.map((p) => p.user_id).filter((id) => id !== except && id !== sessionUserId());
  const keys = await be.publicKeysOf(ids);
  return ids.flatMap((userId) => {
    const publicKey = keys.get(userId);
    return publicKey ? [{ userId, publicKey }] : [];
  });
}

/** Take a member off, then rotate. Their key row goes first, so the new key never reaches them. */
export async function removeMemberAndRotate(
  uid: string,
  state: Pick<SharingState, 'people' | 'key'>,
  userId: string,
): Promise<void> {
  const be = cloudBackend();
  if (!be) return;
  await be.removeMember?.(uid, userId);
  await be.deleteProjectKey?.(uid, userId);
  if (state.key) await rotateProjectKey(uid, await remainingMembers(state.people, userId));
}

/** Change what the link opens; off, or narrowed to viewing, rotates - every link out there carried the old key. */
export async function setLinkAccessAndRotate(
  uid: string,
  state: Pick<SharingState, 'people' | 'key'>,
  role: MemberRole | null,
): Promise<void> {
  const be = cloudBackend();
  if (!be) return;
  await be.setLinkAccess?.(uid, role);
  if (state.key && (role === null || role === 'viewer')) {
    await rotateProjectKey(uid, await remainingMembers(state.people));
  }
}
