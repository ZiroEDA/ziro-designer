// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
import { githubSpecFromId, isGithubId } from '../home/github_id.js';
import { type LayoutMode, MAX_TILES, type WindowKind, type WindowLayout } from './window_layout.js';

/**
 * What the address bar says, as data.
 *
 * The app had no addresses at all: every page was the bare domain, and which
 * project was open and which editor you were in lived only in the page's
 * memory. So a refresh could not put you back (it restored the *view* and then
 * opened whichever project was top of Recent), two tabs could not hold two
 * projects, Back left the app, and nothing could be linked to -- which is why
 * sharing had to invent `?p=` and carry it across a sign-in by hand.
 *
 * ### Why the path and not the fragment
 *
 * `#/p/<uid>` is what EasyEDA Pro does and it needs no server support, which is
 * a real advantage. It is not available to us: `detectSessionInUrl` reads the
 * auth fragment on load and then rewrites the address bar -- the bare `#` left
 * behind after signing in is that -- so a route kept there sits in territory
 * the auth client owns and clears.
 *
 * The path costs one rewrite rule on the host (`vercel.json`), without which
 * every deep link is a request for a file that does not exist.
 *
 * ### Why this file is pure
 *
 * No DOM, and deliberately **no `import.meta.env`**: reaching for it is exactly
 * what makes a module unreachable from `qa`'s typecheck, which is the boundary
 * `cloud/supabaseBackend.ts` documents and works around. The base path is
 * passed in by the caller, which is DOM-bound anyway. The shape is the one
 * `cloud/invites.ts` uses -- a pure parser plus a thin caller -- so the half
 * with decisions in it is testable.
 */

/** Which frame a project is open in. `manager` is the project window itself. */
export type ProjectView = 'manager' | 'schematic' | 'pcb' | 'symbols' | 'footprints';

/** The child frames a view can hold open; only the 3D viewer, so far. */
export type ChildFrame = '3d';

/**
 * [ours] How the frames on screen share the tab (nav/window_layout.ts), as an address carries
 * it: `?tile=side-pcb.schematic-42`. The path still names the frame in front; this names the
 * tiles beside it, so a link opens the arrangement and not only the one frame.
 */
export interface TileSpec {
  mode: Exclude<LayoutMode, 'single'>;
  tiles: WindowKind[];
  /** The dividers, as fractions of the tab (window_layout's `split`). */
  split: number[];
}

/** The standalone tools, which need no project. */
export type ToolName = 'calculator' | 'image-converter' | 'gerber' | 'drawing-sheet';

export type Route =
  | { kind: 'home' }
  | {
      kind: 'project';
      /**
       * `projects.uid` -- the one identity. Not the local IndexedDB id: that is
       * a name for a file in one browser, while this means the same project in
       * every account, which is what a link has to survive. Every project has
       * one from the moment it is created (`projectStore.newCloudUid`), so this
       * works signed out and before a first push.
       */
      uid: string;
      view: ProjectView;
      /** A project-relative file to open in that frame, KiCad's MAIL_* target. */
      file?: string;
      /**
       * A child frame of the view that is open over it, as a further path
       * segment: `/p/<uid>/pcb/3d` is `EDA_3D_VIEWER_FRAME`, the KIWAY_PLAYER
       * `PCB_BASE_FRAME::CreateAndShow3D_Frame` raises over the board editor.
       * It is the one frame of ours that is neither an editor nor a tool, and
       * it had no address: a reload from the 3D view landed on the board.
       */
      child?: ChildFrame;
      /** The frames tiled with the one in front, when they share the tab. */
      tile?: TileSpec;
    }
  | {
      kind: 'demo';
      id: string;
      /**
       * The frame open over the demo, and the 3D viewer over the board, the
       * same segments a project address has: `/demo/<id>/pcb/3d`. Absent is
       * the manager. A demo used to carry no frame at all, so a reload from
       * a demo's board editor came back in the manager.
       */
      view?: Exclude<ProjectView, 'manager'>;
      child?: ChildFrame;
      tile?: TileSpec;
    }
  | { kind: 'tool'; tool: ToolName }
  /**
   * The sign-in wall, whose step is part of the address like every other place
   * in the app.
   *
   * These are reachable signed out and are the only routes that are: everything
   * else is behind the gate. Where the visitor was *heading* is not encoded
   * here -- it is remembered by `AuthGate` and restored on success, because a
   * destination in the address would be a redirect parameter, and an open
   * redirect parameter is worth more to an attacker than it is to us.
   */
  | { kind: 'auth'; step: AuthStep };

/**
 * The steps of signing in, as they appear in a path.
 *
 * `recover` is the forgotten-password path, and it is the ONLY one: there is no
 * reset-by-email, because an email would let you back into the account while
 * leaving the data locked -- the key that opens a project is derived from the
 * password you have forgotten. The recovery key is the only thing that can
 * reach the master key, which is why it is shown once at sign-up and why losing
 * both it and the password is unrecoverable by anyone, us included.
 */
export type AuthStep = 'signup' | 'signin' | 'verify' | 'recover' | 'recovery-key';

/** The frame names as they appear in a path, and the view each one means. */
const VIEW_SEGMENTS: Record<string, ProjectView> = {
  schematic: 'schematic',
  pcb: 'pcb',
  symbols: 'symbols',
  footprints: 'footprints',
};

const AUTH_SEGMENTS: Record<string, AuthStep> = {
  signup: 'signup',
  signin: 'signin',
  verify: 'verify',
  recover: 'recover',
  // Signed in, keys not in this tab: the password opens them. A restored
  // session lands here, and so does a second tab.
  // Shown once, right after the keys are made, before anything else.
  'recovery-key': 'recovery-key',
};

const TOOL_SEGMENTS: Record<string, ToolName> = {
  calculator: 'calculator',
  'image-converter': 'image-converter',
  gerber: 'gerber',
  'drawing-sheet': 'drawing-sheet',
};

const SEGMENT_FOR_VIEW: Record<ProjectView, string> = {
  manager: '',
  schematic: 'schematic',
  pcb: 'pcb',
  symbols: 'symbols',
  footprints: 'footprints',
};

/** A project uid, shape-checked the way `cloud/invites.ts` checks one. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A demo id, as `designer/public/demos/index.json` writes them -- short slugs
 * like `ecc83`. Checked rather than trusted: it goes into a URL for a fetch.
 */
const DEMO_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

/**
 * The query parameters the router owns, and therefore the ones `routeHref`
 * writes rather than carries.
 *
 * `f` is the route's own. `p` is the share link this replaces, kept working but
 * never re-emitted. `join` is an invitation token, which `cloud/invites.ts`
 * strips from the address on purpose -- carrying it forward would put a secret
 * back into every URL the app writes.
 */
const OWNED_PARAMS = ['p', 'f', 'join', 'tile'];

/**
 * The words a `?tile=` uses: the mode, and the frames a link can name (`3d` is the board's 3D
 * viewer). The two library browsers are left out: they are short-lived windows over another
 * frame, and a link opens neither.
 * Every character is one URLSearchParams writes as itself, so the address stays readable.
 */
const TILE_MODE_WORDS: Record<string, TileSpec['mode']> = {
  side: 'columns',
  stack: 'rows',
  grid: 'grid',
};
const TILE_WORD_FOR_MODE: Record<TileSpec['mode'], string> = {
  columns: 'side',
  rows: 'stack',
  grid: 'grid',
};
const TILE_FRAMES: readonly WindowKind[] = [
  'schematic',
  'pcb',
  'symbols',
  'footprints',
  'gerber',
  'calculator',
  'image',
  'drawingsheet',
  '3d',
];

/**
 * `<mode>-<frame>.<frame>[...][-<percent>[.<percent>]]`, or undefined for anything else: a
 * link with a mangled `?tile=` still opens its frame, alone.
 */
export function parseTile(aValue: string | null): TileSpec | undefined {
  if (!aValue) return undefined;
  const [modeWord, frames, splits, extra] = aValue.split('-');
  const mode = modeWord ? TILE_MODE_WORDS[modeWord] : undefined;
  if (!mode || !frames || extra !== undefined) return undefined;
  const tiles = frames.split('.') as WindowKind[];
  const min = mode === 'grid' ? 3 : 2;
  if (
    tiles.length < min ||
    tiles.length > MAX_TILES[mode] ||
    new Set(tiles).size !== tiles.length ||
    !tiles.every((t) => TILE_FRAMES.includes(t))
  )
    return undefined;
  const want = mode === 'grid' ? 2 : tiles.length - 1;
  let split: number[];
  if (splits === undefined) {
    split =
      mode === 'grid' ? [0.5, 0.5] : Array.from({ length: want }, (_, i) => (i + 1) / tiles.length);
  } else {
    const pct = splits.split('.').map((x) => (/^\d{1,2}$/.test(x) ? Number(x) : Number.NaN));
    if (pct.length !== want || pct.some((x) => !(x >= 1 && x <= 99))) return undefined;
    // Columns and rows: each divider after the last.
    if (mode !== 'grid' && pct.some((x, i) => i > 0 && x <= pct[i - 1]!)) return undefined;
    split = pct.map((x) => x / 100);
  }
  return { mode, tiles, split };
}

/**
 * What an address can say of \a aLayout with \a aFront in front: the tiles a link can name, or
 * undefined when the tiles are not on screen (nothing tiled, or a frame shown alone in front of
 * them) or too little of it is nameable to be a tiling.
 */
export function tileSpecOf(aLayout: WindowLayout, aFront: string): TileSpec | undefined {
  // Only while the tiles are on screen: a frame shown alone over them is all a link shows.
  if (aLayout.mode === 'single' || !aLayout.tiles.includes(aFront as WindowKind)) return undefined;
  const tiles = aLayout.tiles.filter((t) => TILE_FRAMES.includes(t));
  if (tiles.length < 2) return undefined;
  const mode = aLayout.mode === 'grid' && tiles.length < 3 ? 'columns' : aLayout.mode;
  if (tiles.length === aLayout.tiles.length && mode === aLayout.mode)
    return { mode, tiles, split: aLayout.split };
  const split = mode === 'grid' ? [0.5, 0.5] : tiles.slice(1).map((_, i) => (i + 1) / tiles.length);
  return { mode, tiles, split };
}

/** The `?tile=` value for \a aSpec: the dividers as whole percents. */
export function formatTile(aSpec: TileSpec): string {
  const pct = aSpec.split.map((f) => Math.min(99, Math.max(1, Math.round(f * 100))));
  return `${TILE_WORD_FOR_MODE[aSpec.mode]}-${aSpec.tiles.join('.')}-${pct.join('.')}`;
}

export const HOME: Route = { kind: 'home' };

/** Strip the app's base path, so a deploy under a subpath parses the same. */
function withoutBase(pathname: string, base: string): string {
  const b = base.endsWith('/') ? base.slice(0, -1) : base;
  if (b && b !== '/' && pathname.startsWith(b)) return pathname.slice(b.length) || '/';
  return pathname;
}

/**
 * The route an address names.
 *
 * Anything unrecognised is `home` rather than an error: an address is user
 * input, it arrives from bookmarks and chat messages and typos, and the app
 * still has to start. A wrong path should land you on the home screen, not on a
 * blank page.
 */
export function parseRoute(href: string, base = '/'): Route {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return HOME;
  }

  // The share link this replaces. Recognised so that links already sent keep
  // working; `routeHref` never writes one back.
  const legacy = url.searchParams.get('p');
  if (legacy && UUID.test(legacy)) return { kind: 'project', uid: legacy, view: 'manager' };

  const parts = withoutBase(url.pathname, base).split('/').filter(Boolean);
  if (parts.length === 0) return HOME;

  const [head, second, third, fourth] = parts;

  if (head === 'p') {
    if (!second || !UUID.test(second)) return HOME;
    const view = third === undefined ? 'manager' : VIEW_SEGMENTS[third];
    if (!view) return HOME;
    const file = url.searchParams.get('f');
    // `/pcb/3d`: the 3D viewer is the board editor's child; any other fourth
    // segment names nothing.
    if (fourth !== undefined && !(fourth === '3d' && view === 'pcb')) return HOME;
    const tile = parseTile(url.searchParams.get('tile'));
    return {
      kind: 'project',
      uid: second,
      view,
      ...(file ? { file } : {}),
      ...(fourth === '3d' ? { child: '3d' as const } : {}),
      ...(tile ? { tile } : {}),
    };
  }

  if (head === 'demo') {
    if (!second || !DEMO_ID.test(second)) return HOME;
    if (third === undefined) return { kind: 'demo', id: second };
    const view = VIEW_SEGMENTS[third];
    if (!view || view === 'manager') return HOME;
    if (fourth !== undefined && !(fourth === '3d' && view === 'pcb')) return HOME;
    const tile = parseTile(url.searchParams.get('tile'));
    return {
      kind: 'demo',
      id: second,
      view,
      ...(fourth === '3d' ? { child: '3d' as const } : {}),
      ...(tile ? { tile } : {}),
    };
  }

  // `/gh/<owner>/<repo>[/tree/<ref>/<path>][/-/<frame>[/3d]]` (#640): a GitHub
  // project, which in the app is a demo whose id is this path. The frame sits
  // behind `/-/` because a path in a repository can be called `pcb` too.
  if (head === 'gh') {
    const dash = parts.indexOf('-');
    const where = dash < 0 ? parts : parts.slice(0, dash);
    const id = where.join('/');
    if (!githubSpecFromId(id)) return HOME;
    if (dash < 0) return { kind: 'demo', id };
    const [frame, child, extra] = parts.slice(dash + 1);
    const view = frame === undefined ? undefined : VIEW_SEGMENTS[frame];
    if (!view || view === 'manager' || extra !== undefined) return HOME;
    if (child !== undefined && !(child === '3d' && view === 'pcb')) return HOME;
    const tile = parseTile(url.searchParams.get('tile'));
    return {
      kind: 'demo',
      id,
      view,
      ...(child === '3d' ? { child: '3d' as const } : {}),
      ...(tile ? { tile } : {}),
    };
  }

  const step = AUTH_SEGMENTS[head!];
  if (step) return { kind: 'auth', step };

  const tool = TOOL_SEGMENTS[head!];
  return tool ? { kind: 'tool', tool } : HOME;
}

/**
 * The address for a route.
 *
 * `carry` is the search string the app is currently on, and everything in it
 * that the router does not own comes along: `?perf=1` is read by
 * `SchematicCanvas`, and losing it on the first navigation would break the
 * perf overlay in a way that looks like the overlay's fault.
 */
export function routeHref(route: Route, base = '/', carry = ''): string {
  const b = base.endsWith('/') ? base : `${base}/`;
  const params = new URLSearchParams(carry);
  for (const p of OWNED_PARAMS) params.delete(p);

  let path = '';
  if (route.kind === 'project') {
    const seg = SEGMENT_FOR_VIEW[route.view];
    path = seg ? `p/${route.uid}/${seg}` : `p/${route.uid}`;
    if (route.child) path += `/${route.child}`;
    if (route.file) params.set('f', route.file);
    if (route.tile) params.set('tile', formatTile(route.tile));
  } else if (route.kind === 'demo' && isGithubId(route.id)) {
    // A GitHub project's address is its own path; the frame behind `/-/`.
    path = route.id;
    if (route.view) path += `/-/${SEGMENT_FOR_VIEW[route.view]}`;
    if (route.child) path += `/${route.child}`;
    if (route.tile) params.set('tile', formatTile(route.tile));
  } else if (route.kind === 'demo') {
    path = `demo/${route.id}`;
    if (route.view) path += `/${SEGMENT_FOR_VIEW[route.view]}`;
    if (route.child) path += `/${route.child}`;
    if (route.tile) params.set('tile', formatTile(route.tile));
  } else if (route.kind === 'tool') {
    path = route.tool;
  } else if (route.kind === 'auth') {
    path = route.step;
  }

  const query = params.toString();
  return `${b}${path}${query ? `?${query}` : ''}`;
}

/**
 * Whether two routes name the same thing.
 *
 * Used to decide whether a navigation is worth a history entry at all -- React
 * re-renders far more often than the address changes, and pushing the address
 * you are already on fills the Back button with duplicates of one page.
 */
export function sameRoute(a: Route, b: Route): boolean {
  if (a.kind !== b.kind) return false;
  const tileOf = (r: { tile?: TileSpec }): string => (r.tile ? formatTile(r.tile) : '');
  if (a.kind === 'project' && b.kind === 'project') {
    return (
      a.uid === b.uid &&
      a.view === b.view &&
      (a.file ?? '') === (b.file ?? '') &&
      (a.child ?? '') === (b.child ?? '') &&
      tileOf(a) === tileOf(b)
    );
  }
  if (a.kind === 'demo' && b.kind === 'demo')
    return (
      a.id === b.id &&
      (a.view ?? '') === (b.view ?? '') &&
      (a.child ?? '') === (b.child ?? '') &&
      tileOf(a) === tileOf(b)
    );
  if (a.kind === 'tool' && b.kind === 'tool') return a.tool === b.tool;
  if (a.kind === 'auth' && b.kind === 'auth') return a.step === b.step;
  return true;
}

/**
 * The file each frame holds open, as App keeps them.
 *
 * Three separate pieces of state, because the three frames are launched
 * separately: `startFile` for eeschema's sheet, and the `{file, nonce}` open
 * requests the symbol and footprint editors take (KiCad's MAIL_LIB_EDIT and
 * MAIL_FP_EDIT, which carry a URI apiece).
 */
export interface FrameFiles {
  schematic?: string | null;
  symbols?: string | null;
  footprints?: string | null;
}

/**
 * Which of those `?f=` names, for the frame you are in.
 *
 * Per frame, and that is the whole point: one shared `startFile` was written
 * into the address whatever was on screen, so walking from a sheet to the board
 * left `/p/<uid>/pcb?f=Amp.kicad_sch` -- a file that frame does not open, and a
 * link that reopens to a different place than the one it was copied from.
 *
 * The board and the manager name no file: a project has one `.kicad_pcb`, and
 * the manager is the project itself.
 */
export function fileForFrame(view: ProjectView, files: FrameFiles): string | undefined {
  const f =
    view === 'schematic'
      ? files.schematic
      : view === 'symbols'
        ? files.symbols
        : view === 'footprints'
          ? files.footprints
          : null;
  return f || undefined;
}
