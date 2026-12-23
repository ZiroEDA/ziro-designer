// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * [ours] The workspace bridge's wire format: what a page on another origin may ask this app for,
 * and the one decision that guards it - which origins may ask at all.
 *
 * ### Why a bridge exists
 *
 * A project's name, its file names and its share link are sealed with keys that exist only in
 * this origin: the master key is remembered on the device (`auth/device_key.ts`, an IndexedDB
 * `CryptoKey`) and the session lives in this origin's localStorage. A page served from anywhere
 * else - the account workspace at workspace.ziroeda.com - cannot open either. So it embeds
 * `bridge.html` from here in a hidden frame and asks it over `postMessage`; everything is
 * decrypted on this side, by the same code the project manager runs, and only answers cross.
 *
 * The bridge is the same pattern the course dock and the support chat use, turned around: there
 * this app hosts another origin's page, here another origin's page hosts this one.
 *
 * ### Why this file is pure
 *
 * No DOM, no `import.meta.env`, nothing from the store: the origin check is the security
 * boundary and the request parser is what stands between a message from another page and the
 * user's data, so both have to be reachable from `qa`'s tests. The caller passes the allowed
 * origins in.
 */

/** The protocol's version; a message carrying any other is not ours and is ignored. */
export const BRIDGE_PROTOCOL = 1;

/** What a project may be to the person asking: the cloud roles, as `cloud/catalog.ts` has them. */
export type BridgeRole = 'owner' | 'editor' | 'viewer';

/** A role a member can be given; owner is not one, there is exactly one per project. */
export type MemberRole = 'editor' | 'viewer';

/** One project as the workspace lists it. */
export interface BridgeProject {
  /** `projects.uid`, the identity a link and the designer's `/p/<uid>` address use. */
  uid: string;
  name: string;
  role: BridgeRole;
  /** The owner's account id; absent on a project that has never reached the cloud. */
  ownerId?: string;
  /** Milliseconds since the epoch; null when the cloud row did not say. */
  updatedAt: number | null;
  createdAt?: number;
  lastOpenedAt?: number;
  /** Whether this browser holds a copy; a project only in the account is pulled when opened. */
  onDevice: boolean;
  /** Whether the account holds a copy: false for work made signed out and never synced. */
  inCloud: boolean;
  /** Locked by its owner: the account takes no change to it until it is unlocked. */
  locked?: boolean;
  /** Archived by its owner: in the Archived list, and locked until it is unarchived. */
  archived?: boolean;
  /** The team it is in: every member of the team is a member of it. */
  team?: string;
  /** The folder it is in: one of its owner's, or of its team's. */
  folder?: string;
  fileCount?: number;
  /** Compressed size on this device. */
  bytes?: number;
}

export interface BridgeUser {
  id: string;
  email: string;
  /** An http(s) picture from the identity provider, or null (the common case). */
  photo: string | null;
  createdAt: string | null;
}

export interface BridgeSession {
  signedIn: boolean;
  /** `AuthProvider`'s key state: only `unlocked` can open sealed names. */
  keyState: 'absent' | 'loading' | 'none' | 'locked' | 'unlocked';
  user: BridgeUser | null;
}

export interface BridgeMember {
  userId: string;
  email: string;
  role: BridgeRole;
  joinedAt: string;
}

export interface BridgeSharing {
  /** Only the owner may change who is on the project, and how a link opens it. */
  isOwner: boolean;
  linkAccess: MemberRole | null;
  people: BridgeMember[];
  /** Invitations by address that nobody has redeemed yet. */
  pending: { token: string; email: string; role: string }[];
  /** The project's link, with its key in the fragment when this session can open the key. */
  link: string | null;
}

/**
 * One document of a project, drawn: the file it came from and its plot as SVG, or why it could
 * not be drawn.
 */
export interface BridgeDocument {
  file: string;
  svg: string | null;
  error?: string;
}

/** A project's pictures: its root schematic and its board (preview.ts). */
export interface BridgePreview {
  schematic: BridgeDocument | null;
  board: BridgeDocument | null;
}

/** A project as one zip, for the workspace to save. */
export interface BridgeDownload {
  name: string;
  bytes: Uint8Array;
}

/** A project in its owner's Recycle Bin. */
export interface BridgeBinned {
  uid: string;
  name: string;
  /** When it was binned. */
  deletedAt: number;
  updatedAt: number | null;
}

/** What Delete did: binned (restorable from the Recycle Bin), or removed for good. */
export interface BridgeDeleted {
  binned: boolean;
}

/**
 * The account's own library folders, as the designer's file manager names them (USER_DIRS):
 * symbol libraries, footprint libraries, 3D models, design blocks. Templates is a folder too,
 * but not a library.
 */
export const LIBRARY_KINDS = ['symbols', 'footprints', 'models3d', 'designBlocks'] as const;
export type LibraryKind = (typeof LIBRARY_KINDS)[number];

/** One entry at the top of a library folder: a `.kicad_sym` file, a `.pretty` folder, ... */
export interface BridgeLibraryEntry {
  name: string;
  folder: boolean;
  /** What a folder holds directly - footprints in a `.pretty`, blocks in a `.kicad_blocks`. */
  items: number | null;
  /** Every file under it, uncompressed. */
  bytes: number;
  modified: number;
}

/**
 * One part in a library folder - a symbol, a footprint, a 3D model, a design block - as the
 * workspace lists it: EasyEDA's rows are components, not library files.
 */
export interface BridgePart {
  /** The library it is in: `Mine.kicad_sym`, `Mine.pretty`, `Mine.kicad_blocks`; a 3D model's folder. */
  lib: string;
  name: string;
  /** The file it is read from (a design block: its folder). */
  file: string;
  modified: number;
  bytes: number;
  /** A symbol derived from another. */
  extends?: string;
  /** A design block's drawings. */
  schematic?: boolean;
  board?: boolean;
}

/** A team the signed-in user is on, with its people. */
export interface BridgeTeam {
  id: string;
  name: string;
  intro: string;
  ownerId: string;
  ownerEmail: string;
  /** The signed-in user's role on it. */
  role: 'owner' | 'editor' | 'viewer';
  createdAt: number;
  /** Its picture, a png, jpeg or webp data address; null for none. */
  avatar: string | null;
  people: {
    userId: string;
    email: string;
    role: 'owner' | 'editor' | 'viewer';
    joinedAt: number;
  }[];
}

/**
 * A folder: EasyEDA's Personal Folders (team null, the signed-in user's own) and Team Folders,
 * one level deep, holding projects.
 */
export interface BridgeFolder {
  id: string;
  name: string;
  description: string;
  /** The team it is in; null for a personal folder. */
  team: string | null;
  /** Who made it. */
  ownerId: string;
  /** Whether the signed-in user may rename or delete it: its maker, or the team's owner. */
  canEdit: boolean;
  createdAt: number;
  updatedAt: number;
}

/** An invitation to a team, addressed to the signed-in account. */
export interface BridgeTeamInvite {
  teamId: string;
  teamName: string;
  invitedBy: string | null;
  role: MemberRole;
}

/** A part as a request names it. */
export interface BridgePartRef {
  lib: string;
  name: string;
}

/** Every request, by operation. `args` is exactly what each one reads. */
export type BridgeRequest =
  | { op: 'session' }
  | { op: 'projects' }
  | { op: 'files'; uid: string }
  | { op: 'sharing'; uid: string }
  | { op: 'invite'; uid: string; email: string; role: MemberRole }
  | { op: 'setRole'; uid: string; userId: string; role: MemberRole }
  | { op: 'removeMember'; uid: string; userId: string }
  | { op: 'revokeInvite'; uid: string; token: string }
  | { op: 'setLinkAccess'; uid: string; access: MemberRole | null }
  | { op: 'rename'; uid: string; name: string }
  | { op: 'delete'; uid: string }
  | { op: 'create'; name: string }
  | { op: 'prepareOpen'; uid: string }
  | { op: 'preview'; uid: string }
  /**
   * The board as the 3D viewer draws it, tilted, `width` x `height` px: a project's picture. On
   * `background` (`#rrggbb`), the colour of the page it sits on, when the page gives one; on the
   * 3D frame's own background otherwise.
   */
  | { op: 'thumbnail'; uid: string; width: number; height: number; background?: string }
  | { op: 'download'; uid: string }
  | { op: 'library'; kind: LibraryKind }
  | { op: 'binned' }
  /** The Learn guide's progress: sections finished, by path, as bits. */
  | { op: 'learning' }
  | { op: 'restore'; uid: string }
  | { op: 'purge'; uid: string }
  | { op: 'lock'; uid: string; locked: boolean }
  | { op: 'archive'; uid: string; archived: boolean }
  | { op: 'teams' }
  | {
      op: 'teamCreate';
      name: string;
      intro: string;
      invites: { email: string; role: MemberRole }[];
    }
  | { op: 'teamUpdate'; id: string; name: string; intro: string; avatar?: string | null }
  | { op: 'teamDelete'; id: string }
  | { op: 'teamInvites'; id: string }
  | { op: 'teamInvite'; id: string; email: string; role: MemberRole }
  | { op: 'teamRevoke'; id: string; email: string }
  | { op: 'teamRole'; id: string; userId: string; role: MemberRole }
  | { op: 'teamRemove'; id: string; userId: string }
  | { op: 'teamAccept'; id: string }
  | { op: 'teamDecline'; id: string }
  | { op: 'projectTeam'; uids: string[]; team: string | null; folder?: string | null }
  | { op: 'folders' }
  | { op: 'folderCreate'; name: string; description: string; team: string | null }
  | { op: 'folderUpdate'; id: string; name: string; description: string }
  | { op: 'folderDelete'; id: string }
  | { op: 'projectFolder'; uids: string[]; folder: string | null }
  | { op: 'teamSync' }
  // A part op names a team (its id) to work on that team's library rather than the account's.
  | { op: 'parts'; kind: LibraryKind; team?: string }
  | { op: 'partImage'; kind: LibraryKind; part: BridgePartRef; team?: string }
  | { op: 'partDownload'; kind: LibraryKind; parts: BridgePartRef[]; team?: string }
  | { op: 'partDelete'; kind: LibraryKind; parts: BridgePartRef[]; team?: string }
  /** EasyEDA's Batch Transfer: parts out of the account's library into the team's. */
  | { op: 'partTransfer'; kind: LibraryKind; parts: BridgePartRef[]; team: string }
  | { op: 'signOut' };

export type BridgeOp = BridgeRequest['op'];

/** A request as it travels: the protocol tag and a correlation id around the request. */
export interface BridgeEnvelope {
  zw: typeof BRIDGE_PROTOCOL;
  id: number;
  request: BridgeRequest;
}

export type BridgeReply =
  | { zw: typeof BRIDGE_PROTOCOL; id: number; ok: true; value: unknown }
  | { zw: typeof BRIDGE_PROTOCOL; id: number; ok: false; error: string };

/** Sent unasked: once when the bridge is listening, and whenever the session changes. */
export interface BridgeEvent {
  zw: typeof BRIDGE_PROTOCOL;
  event: 'ready' | 'session';
  value: BridgeSession;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;

/**
 * Whether a message from `origin` may be answered.
 *
 * Exact match against the configured list - never a suffix or a prefix test, which is how
 * `https://workspace.ziroeda.com.evil.example` gets in. `loopback` admits any http loopback
 * origin and is for the dev server only: two local servers differ by port, and a port is not
 * something a remote page can choose for itself.
 *
 * `null` (a sandboxed frame, a `file:` page) is never allowed: it names no one.
 */
export function originAllowed(
  origin: string,
  allowed: readonly string[],
  loopback = false,
): boolean {
  if (!origin || origin === 'null') return false;
  if (allowed.includes(origin)) return true;
  return loopback && LOOPBACK.test(origin);
}

/**
 * The allowed origins from a comma-separated setting: trimmed, empty entries dropped, and
 * anything that is not a bare `scheme://host[:port]` refused, so a stray path or a trailing
 * slash cannot silently fail to match every message.
 */
export function parseOrigins(setting: string | undefined): string[] {
  if (!setting) return [];
  return setting
    .split(',')
    .map((s) => s.trim())
    .filter((s) => {
      if (!s) return false;
      try {
        return new URL(s).origin === s;
      } catch {
        return false;
      }
    });
}

const isStr = (v: unknown, max = 512): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max;
const isUid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
const isMemberRole = (v: unknown): v is MemberRole => v === 'editor' || v === 'viewer';

/**
 * A message from another page, as a request this bridge will run - or null.
 *
 * Every field is checked here, not in the handler, so that a handler can trust its arguments
 * and the whole attack surface is one function with tests. Unknown operations, extra shapes and
 * wrong types all come back null and are dropped without a reply: a page that sends garbage
 * learns nothing from the answer.
 */
export function parseEnvelope(data: unknown): BridgeEnvelope | null {
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Record<string, unknown>;
  if (d.zw !== BRIDGE_PROTOCOL) return null;
  if (typeof d.id !== 'number' || !Number.isSafeInteger(d.id)) return null;
  if (typeof d.request !== 'object' || d.request === null) return null;
  const r = d.request as Record<string, unknown>;
  const request = parseRequest(r);
  return request ? { zw: BRIDGE_PROTOCOL, id: d.id, request } : null;
}

const isEmail = (v: unknown): v is string => isStr(v, 320) && v.includes('@');
/** EasyEDA's team name: required, and short - the database holds it to 64. */
const isTeamName = (v: unknown): v is string =>
  typeof v === 'string' && v.trim().length > 0 && v.trim().length <= 64;
/** EasyEDA's Team Introduction: up to 200 characters, and may be empty. */
const isIntro = (v: unknown): v is string => typeof v === 'string' && v.length <= 200;
/** A folder's name, held to 64 like a team's; its description to 200, like an introduction. */
const isFolderName = isTeamName;
/**
 * A team's picture: what the page scaled down, as the database takes it - png, jpeg or webp, so
 * nothing in it can run - or null to take it away.
 */
export const AVATAR_MAX = 60000;
/** A picture's side: whole pixels, and small - a page asks for a thumbnail, not a poster. */
export const THUMB_SIDE_MAX = 1200;
const isHexColour = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const isSide = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 16 && v <= THUMB_SIDE_MAX;
const isAvatar = (v: unknown): v is string | null =>
  v === null ||
  (typeof v === 'string' &&
    v.length <= AVATAR_MAX &&
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(v));
const isUids = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length > 0 && v.length <= 200 && v.every(isUid);
const isInviteEntry = (v: unknown): boolean => {
  if (typeof v !== 'object' || v === null) return false;
  const { email, role } = v as Record<string, unknown>;
  return isEmail(email) && isMemberRole(role);
};

const isKind = (v: unknown): v is LibraryKind => (LIBRARY_KINDS as readonly unknown[]).includes(v);

/**
 * A part named by its library and name: plain names, never a path out of the folder - no
 * `..` segment, no leading slash, and a name without a slash of its own.
 */
/** One to 500 parts, as a batch names them. */
const isPartRefs = (v: unknown): boolean =>
  Array.isArray(v) && v.length > 0 && v.length <= 500 && v.every(isPartRef);
/** A part op's team: absent for the account's own library, else a team's id. */
const teamOk = (v: unknown): boolean => v === undefined || isUid(v);
const teamOf = (v: unknown): { team?: string } => (typeof v === 'string' ? { team: v } : {});

function isPartRef(v: unknown): v is BridgePartRef {
  if (typeof v !== 'object' || v === null) return false;
  const { lib, name } = v as Record<string, unknown>;
  return (
    // A 3D model straight in the folder has no library: an empty one.
    typeof lib === 'string' &&
    lib.length <= 400 &&
    isStr(name, 400) &&
    name.length > 0 &&
    !name.includes('/') &&
    !lib.startsWith('/') &&
    !lib.split('/').some((seg) => seg === '..' || seg === '.')
  );
}

function parseRequest(r: Record<string, unknown>): BridgeRequest | null {
  switch (r.op) {
    case 'session':
    case 'projects':
    case 'binned':
    case 'learning':
    case 'signOut':
      return { op: r.op };
    case 'files':
    case 'sharing':
    case 'delete':
    case 'prepareOpen':
    case 'preview':
    case 'download':
    case 'restore':
    case 'purge':
      return isUid(r.uid) ? { op: r.op, uid: r.uid } : null;
    case 'thumbnail':
      return isUid(r.uid) &&
        isSide(r.width) &&
        isSide(r.height) &&
        (r.background === undefined || isHexColour(r.background))
        ? {
            op: 'thumbnail',
            uid: r.uid,
            width: r.width,
            height: r.height,
            ...(r.background === undefined ? {} : { background: r.background }),
          }
        : null;
    case 'library':
      return (LIBRARY_KINDS as readonly unknown[]).includes(r.kind)
        ? { op: 'library', kind: r.kind as LibraryKind }
        : null;
    case 'invite':
      return isUid(r.uid) && isStr(r.email, 320) && r.email.includes('@') && isMemberRole(r.role)
        ? { op: 'invite', uid: r.uid, email: r.email.trim(), role: r.role }
        : null;
    case 'setRole':
      return isUid(r.uid) && isUid(r.userId) && isMemberRole(r.role)
        ? { op: 'setRole', uid: r.uid, userId: r.userId, role: r.role }
        : null;
    case 'removeMember':
      return isUid(r.uid) && isUid(r.userId)
        ? { op: 'removeMember', uid: r.uid, userId: r.userId }
        : null;
    case 'revokeInvite':
      return isUid(r.uid) && isStr(r.token, 256)
        ? { op: 'revokeInvite', uid: r.uid, token: r.token }
        : null;
    case 'setLinkAccess':
      return isUid(r.uid) && (r.access === null || isMemberRole(r.access))
        ? { op: 'setLinkAccess', uid: r.uid, access: r.access }
        : null;
    case 'rename':
      return isUid(r.uid) && isStr(r.name, 200) ? { op: 'rename', uid: r.uid, name: r.name } : null;
    case 'create':
      return isStr(r.name, 200) ? { op: 'create', name: r.name } : null;
    case 'lock':
      return isUid(r.uid) && typeof r.locked === 'boolean'
        ? { op: 'lock', uid: r.uid, locked: r.locked }
        : null;
    case 'archive':
      return isUid(r.uid) && typeof r.archived === 'boolean'
        ? { op: 'archive', uid: r.uid, archived: r.archived }
        : null;
    case 'teams':
    case 'teamSync':
      return { op: r.op };
    case 'teamCreate':
      return isTeamName(r.name) &&
        isIntro(r.intro) &&
        Array.isArray(r.invites) &&
        r.invites.length <= 50 &&
        r.invites.every(isInviteEntry)
        ? {
            op: 'teamCreate',
            name: r.name.trim(),
            intro: r.intro,
            invites: (r.invites as { email: string; role: MemberRole }[]).map((i) => ({
              email: i.email.trim(),
              role: i.role,
            })),
          }
        : null;
    case 'teamUpdate':
      return isUid(r.id) &&
        isTeamName(r.name) &&
        isIntro(r.intro) &&
        (r.avatar === undefined || isAvatar(r.avatar))
        ? {
            op: 'teamUpdate',
            id: r.id,
            name: r.name.trim(),
            intro: r.intro,
            ...(r.avatar !== undefined ? { avatar: r.avatar as string | null } : {}),
          }
        : null;
    case 'teamDelete':
    case 'teamInvites':
    case 'teamAccept':
    case 'teamDecline':
      return isUid(r.id) ? { op: r.op, id: r.id } : null;
    case 'teamInvite':
      return isUid(r.id) && isInviteEntry(r)
        ? {
            op: 'teamInvite',
            id: r.id,
            email: (r.email as string).trim(),
            role: r.role as MemberRole,
          }
        : null;
    case 'teamRevoke':
      return isUid(r.id) && isEmail(r.email)
        ? { op: 'teamRevoke', id: r.id, email: r.email }
        : null;
    case 'teamRole':
      return isUid(r.id) && isUid(r.userId) && isMemberRole(r.role)
        ? { op: 'teamRole', id: r.id, userId: r.userId, role: r.role }
        : null;
    case 'teamRemove':
      return isUid(r.id) && isUid(r.userId)
        ? { op: 'teamRemove', id: r.id, userId: r.userId }
        : null;
    case 'projectTeam':
      return isUids(r.uids) &&
        (r.team === null || isUid(r.team)) &&
        (r.folder === undefined || r.folder === null || (r.team !== null && isUid(r.folder)))
        ? {
            op: 'projectTeam',
            uids: [...r.uids],
            team: r.team as string | null,
            ...(r.folder !== undefined ? { folder: r.folder as string | null } : {}),
          }
        : null;
    case 'folders':
      return { op: 'folders' };
    case 'folderCreate':
      return isFolderName(r.name) && isIntro(r.description) && (r.team === null || isUid(r.team))
        ? {
            op: 'folderCreate',
            name: r.name.trim(),
            description: r.description,
            team: r.team as string | null,
          }
        : null;
    case 'folderUpdate':
      return isUid(r.id) && isFolderName(r.name) && isIntro(r.description)
        ? { op: 'folderUpdate', id: r.id, name: r.name.trim(), description: r.description }
        : null;
    case 'folderDelete':
      return isUid(r.id) ? { op: 'folderDelete', id: r.id } : null;
    case 'projectFolder':
      return isUids(r.uids) && (r.folder === null || isUid(r.folder))
        ? { op: 'projectFolder', uids: [...r.uids], folder: r.folder as string | null }
        : null;
    case 'parts':
      return isKind(r.kind) && teamOk(r.team)
        ? { op: 'parts', kind: r.kind, ...teamOf(r.team) }
        : null;
    case 'partImage':
      return isKind(r.kind) && isPartRef(r.part) && teamOk(r.team)
        ? {
            op: 'partImage',
            kind: r.kind,
            part: { lib: r.part.lib, name: r.part.name },
            ...teamOf(r.team),
          }
        : null;
    case 'partDownload':
    case 'partDelete':
      return isKind(r.kind) && isPartRefs(r.parts) && teamOk(r.team)
        ? {
            op: r.op,
            kind: r.kind,
            parts: (r.parts as BridgePartRef[]).map((p) => ({ lib: p.lib, name: p.name })),
            ...teamOf(r.team),
          }
        : null;
    case 'partTransfer':
      return isKind(r.kind) && isPartRefs(r.parts) && isUid(r.team)
        ? {
            op: 'partTransfer',
            kind: r.kind,
            parts: (r.parts as BridgePartRef[]).map((p) => ({ lib: p.lib, name: p.name })),
            team: r.team,
          }
        : null;
    default:
      return null;
  }
}
