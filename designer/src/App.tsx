// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
import { OUTPUT_DOWNLOADER } from './output_downloads.js';
import { FRAME_T } from '@ziroeda/common/frame_type.js';
import { AiDock, aiEnabled, registerAiBridge } from '@ziroeda/ai';
import { appBridge, designDocName } from '@ziroeda/ai/app_bridge.js';
import { MAIL_T } from '@ziroeda/common/mail_type.js';
import { FACE_T, KIWAY } from '@ziroeda/common/kiway.js';
import { cvpcbKiface } from './editors/pcb/cvpcb_kiface.js';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
  useSyncExternalStore,
  lazy,
  Suspense,
  type CSSProperties,
  type HTMLAttributes,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { flushSync } from 'react-dom';
import type { SYMBOL_EDITOR_REQUEST } from '@ziroeda/eeschema/symbol_editor/symbol_edit_frame_ui.js';
import { HomePage } from './home/HomePage.js';
import type { PickedFile } from '@ziroeda/eeschema/sch_edit_frame_ui.js';
import { placeEditorFiles } from './home/editor_files.js';
import { cloudRetryDelay } from './cloud/push_retry.js';
import { EMPTY_PCB } from './home/new_project.js';
import { DisplayErrorMessage, IsOK } from '@ziroeda/common/confirm.js';
import { ShowTextEntryModal } from '@ziroeda/common/dialogs/dialog_text_entry.js';
import { ProgressDialog } from '@ziroeda/common/widgets/wx_progress_reporters.js';
import { ProjectSyncProvider } from './sync/ProjectSyncProvider.js';
import type { EditorKind } from '@ziroeda/eeschema/browser/project_sync_transport.js';
import {
  storageAvailable,
  cloudIdentityOf,
  listEmptyFolders,
  listProjects,
  loadProject,
  localIdForCloudUid,
  saveProject,
  setEmptyFolders,
  updateProjectFiles,
} from './home/projectStore.js';
import { listSnapshots, readSnapshot, recordSnapshot } from './home/local_history_store.js';
import { saveSession, loadSession } from './home/session.js';
import { installFlushOnHide } from './home/flush_on_hide.js';
import { setRecoveryProvider } from './home/recovery.js';
import { recoverySnapshotFrom } from './home/recovery_source.js';
import { formatTitle, useDocumentTitle } from '@ziroeda/common/use_document_title.js';
import { pushProject } from './cloud/sync.js';
import { LockedProjectError } from './cloud/backend.js';
import {
  isProjectLocked,
  projectLocksGeneration,
  subscribeProjectLocks,
} from './cloud/project_lock.js';
import { stampActiveView } from './nav/active_view.js';
import { TileDividers, tileBox, WindowDock } from './nav/WindowDock.js';
import {
  arrange,
  isOnScreen,
  isTiled,
  type LayoutMode,
  moveDivider,
  SINGLE,
  tileRects,
  type WindowKind,
  type WindowLayout,
  withoutWindow,
  withWindow,
} from './nav/window_layout.js';
import { useRoute } from './nav/useRoute.js';
import {
  fileForFrame,
  type ProjectView,
  type Route,
  type TileSpec,
  tileSpecOf,
} from './nav/route.js';
import { installSettingsSync } from './cloud/settingsSync.js';
import type { DemoMeta } from './home/demos.js';
import { useAuth } from './auth/AuthProvider.js';
import { isGithubId } from './home/github_id.js';
import {
  reportCloudFailed,
  reportCloudOk,
  reportCloudPending,
  reportLocalFailed,
  reportLocalPending,
  reportSignedIn,
} from './home/save_state.js';
import { SaveIndicator } from './ui/SaveIndicator.js';
import { Infobar, ReadOnlyNotice } from '@ziroeda/common/widgets/wx_infobar.js';
import {
  applyUpdate,
  buildIsStale,
  reloadOntoNewBuild,
  serviceWorkerContainer,
  shouldApplyUpdateNow,
  subscribeUpdate,
  updateWaiting,
  userHasInteracted,
  watchForInteraction,
  watchForStaleBuild,
  watchForUpdate,
} from './sw_update.js';
import { installCommonAppearance } from './ui/common_appearance.js';
import { projectStoreFileSystem } from './fs/project_store_fs.js';
import {
  mountUserDesignBlocksFolder,
  mountUserFootprintsFolder,
  mountUserSymbolsFolder,
} from './fs/user_symbols_mount.js';
import { mountTeamLibraries } from './fs/team_libraries_mount.js';
import { settings } from './prefs/settings.js';
import { LoadGlobalDesignBlockTables } from '@ziroeda/common/design_block_library_adapter.js';
import { PgmOrNull } from '@ziroeda/common/pgm_base.js';
import { LIBRARY_TABLE_TYPE } from '@ziroeda/common/libraries/library_table.js';
import { mountUserLibraryTables } from './prefs/user_library_tables.js';
import { warmLibraryIndexes } from './libraryHosts.js';
import '@ziroeda/common/widgets/shell.css';
import { isBinaryBytes } from './home/files.js';
import { isToolingPath } from './home/project_picker.js';
import { _ } from '@ziroeda/wx/translation.js';
import { learnEnabled } from './learn/learn_flag.js';
import type { SIMULATOR_FRAME } from '@ziroeda/eeschema/sim/simulator_frame.js';
import type { LearnView } from './learn/learn_protocol.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';

/**
 * The editor frames load on demand, one chunk each.
 *
 * They used to be static imports, which put all eight of them into the entry
 * bundle: a visitor downloaded the schematic editor, the board editor, the
 * symbol and footprint editors, the gerber viewer, the calculator, the drawing
 * sheet editor and the image converter before the sign-in screen could paint,
 * whichever one they were coming to use. The 3D viewer (`pcb3d.js`) was already
 * split this way and is the pattern being followed here.
 *
 * The `*Mounted` flags below already gate each frame on first use and keep it
 * mounted afterwards, so the download happens exactly once, at the moment the
 * user first asks for that frame. Each frame gets its own `Suspense` boundary at
 * its render site rather than one boundary around all of them: a shared boundary
 * would unmount every already-open editor while a newly requested one loaded,
 * throwing away the parsed document each was holding.
 *
 * `PickedFile` is imported as a type above, which erases at build time and so
 * does not pull the schematic editor back into the entry chunk.
 */
/**
 * The window is `eeschema/sch_edit_frame_ui.tsx`; `SchematicEditorMount`
 * (`eeschema_app.tsx`) builds its `EESCHEMA_APP` and mounts it.
 */
const SchematicEditor = lazy(() =>
  import('./editors/schematic/eeschema_app.js').then((m) => ({ default: m.SchematicEditorMount })),
);
/**
 * `PcbEditor` takes `PCBNEW_APP` as a prop, built by `usePcbnewApp`, and both
 * load together: `pcbnew_app.tsx` pulls in the 3D viewer, the PCB canvas and
 * Preferences, so a static import of it here put all of that in the entry
 * chunk (5.5 MB, past the service worker's 2 MiB precache limit).
 */
const PcbEditorMount = lazy(() =>
  import('./editors/pcb/pcbnew_app.js').then((m) => ({ default: m.PcbEditorMount })),
);
/** Loaded only while the course is on: it reads the schematic, so it carries eeschema with it. */
const LearnGuide = lazy(() =>
  import('./learn/learn_guide.js').then((m) => ({ default: m.LearnGuide })),
);
const SymbolEditor = lazy(() =>
  import('./editors/symbol/symbol_edit_frame_app.js').then((m) => ({
    default: m.SymbolEditorMount,
  })),
);
const LibraryTableHost = lazy(() =>
  import('./widgets/library_table_host.js').then((m) => ({ default: m.LibraryTableHost })),
);
const FootprintEditor = lazy(() =>
  import('./editors/footprint/footprint_edit_frame_app.js').then((m) => ({
    default: m.FootprintEditor,
  })),
);
const CalculatorTools = lazy(() =>
  import('./editors/calculator/CalculatorTools.js').then((m) => ({ default: m.CalculatorTools })),
);
const DrawingSheetEditor = lazy(() =>
  import('./editors/drawingsheet/DrawingSheetEditor.js').then((m) => ({
    default: m.DrawingSheetEditor,
  })),
);
const ZiroPartDock = lazy(() =>
  import('./ziropart/ZiroPartDock.js').then((m) => ({
    default: m.ZiroPartDock,
  })),
);
const ImageConverter = lazy(() =>
  import('./editors/image/ImageConverter.js').then((m) => ({ default: m.ImageConverter })),
);
const GerberViewer = lazy(() =>
  import('./editors/gerbview/GerberViewer.js').then((m) => ({ default: m.GerberViewer })),
);
/** `SIMULATOR_FRAME` (`FRAME_SIMULATOR`), raised by `SCH_ACTIONS::showSimulator`. */
const Simulator = lazy(() =>
  import('./editors/schematic/simulator_frame_app.js').then((m) => ({ default: m.Simulator })),
);
/**
 * `SYMBOL_VIEWER_FRAME`, the Symbol Library Browser: a KIWAY player of its own (`FRAME_SCH_VIEWER`),
 * raised by `ACTIONS::showSymbolBrowser` from the schematic and symbol editors.
 */
const SymbolViewer = lazy(() =>
  import('./editors/schematic/symbol_viewer_frame_app.js').then((m) => ({
    default: m.SymbolViewer,
  })),
);
/**
 * `FOOTPRINT_VIEWER_FRAME`, the Footprint Library Browser: a KIWAY player of
 * its own (`FRAME_FOOTPRINT_VIEWER`), raised by `ACTIONS::showFootprintBrowser`
 * from the board and footprint editors.
 */
const FootprintViewer = lazy(() =>
  import('./editors/pcb/footprint_viewer_frame_app.js').then((m) => ({
    default: m.FootprintViewer,
  })),
);

/**
 * Warm the editor chunks once the launcher is up and the main thread is idle.
 *
 * Splitting the frames took the first load from 982 kB to 241 kB gzipped, but
 * moved the wait: clicking into the schematic editor then fetched 200 kB before
 * anything appeared, and on a cold cache that is a blank frame and a spinner
 * where there used to be none. The download is the same either way, so it
 * happens while the user is reading the launcher rather than while they are
 * waiting for a board.
 *
 * `requestIdleCallback` so it never competes with the launcher's own work, and
 * one at a time, in the order they are actually reached for. Failures are
 * ignored: this is a cache warm, and the real import will report anything that
 * matters.
 */
function prefetchEditors(): () => void {
  const load: (() => Promise<unknown>)[] = [
    // The two library indexes go FIRST, ahead of any editor chunk. They are what
    // a chooser needs before it can draw a single row — 357 kB of symbol
    // libraries and 649 kB of footprint libraries — and until now nothing asked
    // for them until the moment a person opened the dialog and sat waiting for
    // them. An editor chunk that arrives a beat later costs nothing by
    // comparison, because the launcher is still on screen.
    //
    // `warmLibraryIndexes` only fills the cache; it does not touch
    // `libraryBase`, so a blip in the first seconds after load cannot silently
    // put the session on the bundled subset. See its own note.
    () => warmLibraryIndexes(),
    () => import('./editors/schematic/eeschema_app.js'),
    () => import('@ziroeda/pcbnew/pcb_edit_frame_ui.js'),
    () => import('./editors/symbol/symbol_edit_frame_app.js'),
    () => import('./editors/footprint/footprint_edit_frame_app.js'),
  ];
  let cancelled = false;
  let i = 0;
  const idle: (cb: () => void) => number =
    (globalThis as { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback ??
    ((cb) => setTimeout(cb, 300) as unknown as number);
  const next = (): void => {
    if (cancelled || i >= load.length) return;
    void load[i++]!()
      .catch(() => undefined)
      .then(() => idle(next));
  };
  idle(next);
  return () => {
    cancelled = true;
  };
}

/**
 * What shows while a frame's chunk is in flight: nothing.
 *
 * Launching eeschema from the manager, there is a beat between the click and
 * the frame appearing in which the process starts and no window exists yet;
 * KiCad draws nothing in it, and certainly not a "Loading the schematic
 * editor..." card — no such thing exists in the suite. This is that beat. In a
 * built app it is milliseconds, because every editor chunk is precached by the
 * service worker (vite.config.ts) and comes off disk; only the dev server,
 * which serves the editor as hundreds of unbundled modules, makes it long.
 * The face is the shell's own, so the beat is a dark frame, not a white flash.
 */
/**
 * What a frame shows while its code downloads, the first time it is asked for: the editor's
 * WX_PROGRESS_REPORTER dialog, never an empty window.
 */
const frameLoading = (aName: string): JSX.Element => (
  <div className="ze-app">
    <ProgressDialog title={aName} label={wxFormat(_('Loading the %s...'), aName)} />
  </div>
);

/**
 * How a frame is kept while another is shown.
 *
 * `display: none` was the obvious choice and the wrong one: an element with
 * no display has no layout, so every reveal laid the whole frame out again
 * — 240 ms for the board editor on this machine's GPU, with nothing else to
 * do. `content-visibility: hidden` skips the subtree's layout and paint just
 * as thoroughly, its contents take no events and are absent from `innerText`
 * and `checkVisibility()`, but the browser KEEPS the layout it last had, and
 * the reveal is 30-50 ms. (`visibility: hidden` measured the same on the
 * reveal but keeps the hidden frames in every layout pass, so it costs while
 * hidden.) Fixed at the viewport, behind everything, so the wrapper has a
 * size and no place in flow. Measured with qa/probes/reopen_timeline.mjs.
 */
const HIDDEN_FRAME: CSSProperties = {
  contentVisibility: 'hidden',
  position: 'fixed',
  inset: 0,
  zIndex: -1,
};
const frameStyle = (shown: boolean): CSSProperties =>
  shown ? { display: 'contents' } : HIDDEN_FRAME;
/**
 * A hidden frame is not re-rendered either.
 *
 * `content-visibility` stops the browser laying a hidden frame out; it does
 * nothing about React, which on every render of App reconciled all eight
 * editors — their props are inline lambdas, new each time — so a click on a
 * launcher cost the render of every frame that existed, ~500 ms with all of
 * them warm. React skips a child whose element is the very same object it was
 * handed last time, so while hidden this returns the element from the last
 * shown render: the subtree is left exactly as it is. The frame's own state
 * still renders itself; what it stops is the host pushing props into a frame
 * nobody can see. Those arrive, all at once, with the render that shows it —
 * which is when `shown` flips true and the editor reads its open.
 */
function Frozen({ shown, children }: { shown: boolean; children: JSX.Element }): JSX.Element {
  const last = useRef(children);
  if (shown) last.current = children;
  return last.current;
}

/**
 * The board a pcbnew frame is built on when the project has none yet: the
 * empty board `PCB_EDIT_FRAME` itself starts with. It lets the frame exist
 * before a project does — see `warmFrames` — and is replaced the moment a
 * project with a board is opened, as any other change of board is.
 */
const WARM_BOARD: PickedFile = { name: 'untitled.kicad_pcb', text: EMPTY_PCB };

/** The frames the manager's launchers open, in the order they are reached for. */
type FrameView =
  | 'schematic'
  | 'pcb'
  | 'symbols'
  | 'footprints'
  | 'gerber'
  | 'drawingsheet'
  | 'image'
  | 'calculator';
const WARM_ORDER: FrameView[] = [
  // The two editors a project opens into. The other six are built when first asked for, behind
  // the loading dialog: each warm canvas holds its GAL's memory for the life of the page, and
  // eight of them on the home page ran smaller machines out of memory.
  'schematic',
  'pcb',
];

/**
 * Build the frames of WARM_ORDER - the schematic and board editors - before they are asked for.
 *
 * With every chunk on disk, a first click on a launcher still paid for the
 * frame's construction — React's first render of a very large tree, its
 * layout, the WebGL context and shaders, the toolbar icons and the font
 * atlas that nothing requests until the frame first paints: 450-650 ms on
 * this machine's GPU (qa/probes/profile_editor_open.mjs). A second open of
 * the same frame is 30-50 ms, because the frame exists. So the frames are
 * made to exist early: mounted here, hidden, while the manager is on screen
 * and the thread is idle, one per idle slot. Only those two: a warm canvas
 * keeps its GAL's memory for as long as the page is open, and eight of them
 * ran smaller machines out of memory on the home page.
 *
 * This is safe only because of two things that were not true before: a
 * hidden frame does no work (`shown` gates the open in the schematic and
 * board editors, so a warm frame does not parse a project behind the
 * manager), and a launcher click on the open project is a raise, not a
 * re-open (`raiseOrOpen`), so the frame that was warmed is the one that is
 * shown. The symbol and footprint editors re-register the project's
 * library rows on the frame that exists when the project changes
 * (`SYMBOL_EDIT_FRAME::ProjectChanged` -> `SyncLibraries`); the remaining
 * four take no project and have nothing to redo.
 *
 * Idle callbacks with a deadline: a page that is never idle would otherwise
 * never warm, and two seconds after the manager paints is late enough for
 * it to have finished its own work.
 */
function warmFrames(mount: (v: FrameView) => void): () => void {
  const order = WARM_ORDER;
  const g = globalThis as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (h: number) => void;
  };
  const idle = (cb: () => void): number =>
    g.requestIdleCallback
      ? g.requestIdleCallback(cb, { timeout: 2000 })
      : (setTimeout(cb, 500) as unknown as number);
  const cancel = (h: number): void => {
    if (g.requestIdleCallback) g.cancelIdleCallback?.(h);
    else clearTimeout(h);
  };
  let handle = 0;
  let i = 0;
  const next = (): void => {
    if (i >= order.length) return;
    mount(order[i++]!);
    handle = idle(next);
  };
  handle = idle(next);
  return () => cancel(handle);
}

const dec = new TextDecoder();
const enc = new TextEncoder();

/**
 * How long edits settle before the project is pushed to the account.
 *
 * Longer than the local autosave deliberately. Local storage is where the
 * work is made safe and should happen as soon as the user stops typing; the
 * account copy is a second home, and one request per keystroke would be a poor
 * trade for a copy that is a few seconds fresher.
 */
const CLOUD_PUSH_IDLE_MS = 4000;

/**
 * How long edits settle before they are written to IndexedDB.
 *
 * This was 1.2 s, which was the *cloud* argument applied to the wrong store:
 * a network request per keystroke is worth avoiding, an IndexedDB write of the
 * files that changed is not. The editors already debounce on their own side
 * (900 ms in eeschema, 1 s in pcbnew) before anything reaches this queue, so
 * the 1.2 s sat on top of that and made the unrecoverable window 2.2 s wide.
 * Coalescing a burst is still worth something — a drag emits a change per
 * frame — so this is a short settle, not zero.
 */
const LOCAL_WRITE_IDLE_MS = 250;

// Non-text project files (plot / export outputs) that must stay raw bytes,
// decoding them as UTF-8 would corrupt them - by name, and by content for the
// ones with no telling extension (`isBinaryBytes`: KiCad's `.history` objects).
const BINARY_RE = /\.(png|jpe?g|gif|bmp|pdf|zip|step|stp|stl|wrl|glb)$/i;
const pickedFromStored = (f: { name: string; bytes: Uint8Array }): PickedFile =>
  BINARY_RE.test(f.name) || isBinaryBytes(f.bytes)
    ? { name: f.name, text: '', bytes: f.bytes }
    : { name: f.name, text: dec.decode(f.bytes) };
/**
 * A stored project's files as the editors are handed them: everything but tooling folders
 * (`.history`, `.git`), which a record imported before they were skipped still lists. They stay in
 * the record; they are not the design, and opening them is what ran tabs out of memory.
 */
const openedFromStored = (files: readonly { name: string; bytes: Uint8Array }[]): PickedFile[] =>
  files.filter((f) => !isToolingPath(f.name)).map(pickedFromStored);

const projectNameOf = (files: PickedFile[]): string => {
  const pro = files.find((f) => /\.kicad_pro$/i.test(f.name));
  const src =
    pro?.name ??
    files.find((f) => /\.kicad_sch$/i.test(f.name))?.name ??
    files[0]?.name ??
    _('Project');
  return pcbBasename(src).replace(/\.(kicad_pro|kicad_sch|kicad_pcb)$/i, '');
};

const pcbBasename = (p: string): string => p.split('/').pop()!.split('\\').pop()!;

// A project's basename (no extension), e.g. "proj/proj.kicad_pro" → "proj".
const projBaseOf = (proName: string): string => pcbBasename(proName).replace(/\.kicad_pro$/i, '');

// Does `fileName` belong to the project whose basename is `base`? KiCad's per-
// project files share the exact basename (proj.kicad_sch / proj.kicad_pcb), so
// the file basename starts with "base.", this keeps "proj" and "proj_v2" apart.
const inProject = (fileName: string, base: string): boolean =>
  pcbBasename(fileName).toLowerCase().startsWith(`${base.toLowerCase()}.`);

// The project's folder prefix (e.g. "proj/"), taken from the .kicad_pro's own
// directory, or '' when it sits at the root. New files added to the project
// carry this prefix so they land in the project folder like the other files.
const projectDirPrefix = (files: PickedFile[]): string => {
  const pro = files.find((f) => /\.kicad_pro$/i.test(f.name))?.name.replace(/\\/g, '/');
  return pro?.includes('/') ? pro.slice(0, pro.lastIndexOf('/') + 1) : '';
};

/**
 * Top-level app: KiCad's project manager, then the schematic, symbol and PCB
 * editors. Like KiCad, the editors share one open project and stay resident,
 * you cross-navigate between them (eeschema's "Open PCB" / "Symbol Editor",
 * pcbnew's "Open Schematic", the symbol editor's "Add symbol to schematic")
 * without reloading or losing state. Each is kept mounted once used and toggled
 * with CSS so heavy documents are parsed only once.
 */
export function App(): JSX.Element {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  // Read from inside debounced callbacks that must not be rebuilt on sign-in.
  const userIdRef = useRef<string | null>(userId);
  useEffect(() => {
    userIdRef.current = userId;
    reportSignedIn(!!userId);
  }, [userId]);

  // The user's global library tables, files in the settings path backed by their synced slices.
  useEffect(() => {
    const unmount = mountUserLibraryTables(settings);
    // The global design block table is the program's from the start (PGM_KICAD::OnPgmInit's
    // LoadGlobalTables); the symbol and footprint ones wait for their hosted index.
    if (PgmOrNull()) LoadGlobalDesignBlockTables();
    return unmount;
  }, []);

  // The account's Symbols, Footprints and Design Blocks folders, where a library saved or dropped into the
  // account lives and a table row names it from any project: one mount each for the app, read
  // again for each account.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the account is the trigger; the store follows it
  useEffect(() => {
    const unmounts: (() => void)[] = [];
    let cancelled = false;

    for (const [mount, what] of [
      [mountUserSymbolsFolder, 'Symbols'],
      [mountUserFootprintsFolder, 'Footprints'],
      [mountUserDesignBlocksFolder, 'Design Blocks'],
    ] as const) {
      mount(projectStoreFileSystem())
        .then((u) => {
          if (cancelled) u();
          else unmounts.push(u);
        })
        .catch((e: unknown) => console.warn(`${what} folder not mounted:`, e));
    }

    return () => {
      cancelled = true;
      for (const u of unmounts) u();
    };
  }, [userId]);

  // The libraries of the teams the user is on, where the editors reach them (`/Teams/<team>`),
  // and the one row of the user's own tables that names them: again for each account.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the account is the trigger; the settings are one object for the app
  useEffect(() => {
    let unmount: (() => void) | null = null;
    let cancelled = false;

    mountTeamLibraries(settings, userId).then(
      (u) => {
        if (cancelled) u();
        else unmount = u;
      },
      (e: unknown) => console.warn('Team libraries not mounted:', e),
    );

    return () => {
      cancelled = true;
      unmount?.();
    };
  }, [userId]);

  // Preferences follow the account, so signing in on another device restores
  // the same workspace. Here rather than in HomePage because settings belong to
  // the session, not to the project browser: a deep link that opens straight
  // into the schematic must still get the user's units.
  //
  // Signed out this installs nothing at all, which is what keeps an anonymous
  // session byte-for-byte what it was: localStorage written by the mutator,
  // read by the next page load, with nothing in between.
  useEffect(() => installSettingsSync(userId), [userId]);

  const [view, setView] = useState<
    | 'home'
    | 'schematic'
    | 'pcb'
    | 'symbols'
    | 'footprints'
    | 'calculator'
    | 'drawingsheet'
    | 'image'
    | 'gerber'
    | 'fpviewer'
    | 'symviewer'
    | 'simulator'
    | '3d'
  >('home');
  /**
   * The address bar, and the open project's identity -- the two halves of
   * having URLs at all.
   *
   * `openUid` is `projects.uid`, which App has never held: it holds the FILES
   * of the open project and was never told which project they are. The project
   * manager is the only side that knows, and says so through `onOpenProject`.
   */
  const { route, navigate } = useRoute();
  /**
   * `EDA_3D_VIEWER_FRAME` open over the board editor. The frame is the
   * editor's child and the editor owns showing it; App only holds the fact so
   * the address can carry it (`/p/<uid>/pcb/3d`) and apply it back.
   */
  const [pcb3dOpen, setPcb3dOpen] = useState(false);
  const [openUid, setOpenUid] = useState<string | null>(null);
  const [projectFiles, setProjectFiles] = useState<PickedFile[] | null>(null);
  /**
   * The text of every file an editor has handed up this session, keyed by the
   * project-relative name — the freshest copy of the project there is.
   *
   * Written as edits are QUEUED, not when they are flushed. It used to be
   * filled only by `flushSaves`, from whatever happened to be sitting in
   * `pendingWrite` at that instant; everything the debounce timer had already
   * written was cleared from that queue and never landed here. So the home
   * tree, and a reopen from it, served the file as it was OPENED and threw the
   * session's work away.
   *
   * Cleared by `openProjectFiles`, i.e. when a different project is opened.
   */
  const liveEdits = useRef<Map<string, string>>(new Map());
  /**
   * Bumped once per *deliberate* project open, and by nothing else.
   *
   * KiCad opens a project when something asks it to — `OpenProjectFiles` is an
   * action, not a binding to a data structure. Here the editors keyed their
   * "load the project" effect on the identity of the `projectFiles` array, so
   * every unrelated `setProjectFiles` — a plot output file, a Ctrl+S in the
   * board editor, an autosave mirrored back in — re-ran `loadProject` and
   * reverted the canvas to the file as opened, undo history and all. The
   * editor's 900 ms autosave then serialised that revert over the good copy in
   * IndexedDB, so the loss was permanent and silent.
   *
   * With the load keyed on this instead, `projectFiles` is free to carry the
   * current content, which is what makes a remount (a hot patch, a re-suspended
   * chunk) re-initialise from the user's work rather than from the file.
   */
  const [openNonce, setOpenNonce] = useState(0);
  /**
   * `MAIL_IMPORT_FILE` for the board editor: Import Non-KiCad Project's board,
   * delivered once per nonce (PcbEditor.importFileRequest).
   */
  const [importFileRequest, setImportFileRequest] = useState<{
    path: string;
    bytes: Uint8Array;
    nonce: number;
  } | null>(null);
  const closeSimulatorRef = useRef<() => void>(() => {});
  /** Open a project: replace the file set, drop the previous one's edits, and
   *  tell the editors this is an open and not just a state change. */
  const openProjectFiles = useCallback((files: PickedFile[] | null) => {
    liveEdits.current.clear();
    // "Simulator must be closed before loading another schematic" (files-io.cpp:1711)
    closeSimulatorRef.current();
    setProjectFiles(files);
    setOpenNonce((n) => n + 1);
  }, []);
  /**
   * The file set the manager was last handed — the open project with the
   * session's edits overlaid, exactly as `view === 'home'` builds it below.
   * What a launcher hands back is this same set, and `raiseOrOpen` recognises
   * it by comparing against this.
   */
  const shownFiles = useRef<PickedFile[] | null>(null);
  /**
   * A launcher click on the project that is already open is a RAISE, not an
   * open.
   *
   * In KiCad the manager's "Schematic Editor" button, with eeschema already
   * running on this project, brings its window to the front
   * (`KICAD_MANAGER_CONTROL::ShowPlayer`: `frame->Raise()`); nothing is
   * re-read. Here it did `openProjectFiles` every time: the session's edits
   * were dropped, `openNonce` moved, and every mounted editor parsed the whole
   * project again — the schematic reloading its sheets because the *board*
   * editor was asked for, and the other way round — with the undo history of
   * each thrown away. That, not the network, is what made an editor feel
   * slow to open once two of them had been visited, and it is what stands in
   * the way of building the frames before they are asked for.
   *
   * "Already open" is: the set the manager was given is the set it hands back
   * — same names, same text. Text is compared, not just names, so a file the
   * manager itself changed (an import over an existing name, a rename) is
   * still a real open. A different `startFile` on the same set is a sheet
   * change, not an open.
   */
  const raiseOrOpen = useCallback(
    (files: PickedFile[], start?: string | null): void => {
      const shown = shownFiles.current;
      const same =
        shown !== null &&
        shown.length === files.length &&
        files.every((f, i) => f.name === shown[i]!.name && f.text === shown[i]!.text);
      if (!same) {
        openProjectFiles(files);
        return;
      }
      if (!start) return;
      // A sub-sheet of the project the schematic editor already holds: `ExpressMail(
      // FRAME_SCH, MAIL_SCH_NAVIGATE_TO_SHEET, fullFileName )` (project_tree_item.cpp:292),
      // and the editor changes sheets. Mail to an editor not built yet is dropped; it opens on
      // `startFile` when shown; the reply is cleared for a sheet it cannot find, which opens.
      const packet = { value: start };
      kiwayRef.current?.ExpressMail(FRAME_T.FRAME_SCH, MAIL_T.MAIL_SCH_NAVIGATE_TO_SHEET, packet);
      if (packet.value === '') openProjectFiles(files);
    },
    [openProjectFiles],
  );
  // `.kicad_wks` saved into the open project this session (Drawing Sheet Editor
  // → Save to Project). Kept separate from projectFiles so adding one doesn't
  // reload/reset the mounted editors; offered as schematic Page Settings choices.
  const [sessionSheets, setSessionSheets] = useState<PickedFile[]>([]);
  const [startFile, setStartFile] = useState<string | null>(null);
  const startFileRef = useRef<string | null>(null);
  startFileRef.current = startFile;
  // The active project's .kicad_pro (full name) when a folder holds more than
  // one project (KiCad's active project). null → the first .kicad_pro. Double-
  // clicking another .kicad_pro switches it, re-scoping every editor's root.
  const [activePro, setActivePro] = useState<string | null>(null);
  // A board opened directly (no schematic project around it).
  const [standalonePcb, setStandalonePcb] = useState<PickedFile | null>(null);
  /**
   * The open project is a demo: nothing it edits is written anywhere.
   *
   * Autosave finds its record by project name, and a demo has none, so edits
   * were already going nowhere. What was missing is that the editor looked
   * exactly like one that was saving. This drives the banner and turns autosave
   * off explicitly, so "not saved" is a stated mode rather than a lookup that
   * happens to miss.
   */
  const [demoProject, setDemoProject] = useState(false);
  /** Manage Symbol / Footprint Libraries, raised through KIWAY::CreateKiWindow. */
  const [libTableDialog, setLibTableDialog] = useState<
    'symbol' | 'footprint' | 'designBlock' | null
  >(null);
  /**
   * The demo's manifest, when one is open.
   *
   * Its heavy files (3D bodies, datasheets) were never fetched: they are most
   * of a demo's bytes and none of what it takes to show one. Saving a copy is
   * the moment the user asks to keep it, and the moment they are worth
   * downloading.
   */
  const [demoSource, setDemoSource] = useState<DemoMeta | null>(null);
  /**
   * The demo the app is ON, as the address names it.
   *
   * Not the same fact as `demoSource`, and it cannot be: a demo arrives over
   * the network and the manifest only lands when the download finishes, while
   * the address says `/demo/<id>` from the first paint. Were the mirror reading
   * `demoSource` it would rewrite a freshly-opened deep link to `/` and then
   * open the demo at an address that no longer named it.
   *
   * Set from both ends — by an address being applied, and by the manager
   * reporting what File > Open Demo Project opened — so the two agree whichever
   * way round the demo was reached.
   */
  const [demoRoute, setDemoRoute] = useState<string | null>(null);
  /**
   * `/demo/<id>` handed to the frame that can act on it.
   *
   * Only the project manager can open a demo: it is the side that fetches the
   * list and holds `openDemoProject`. The nonce is the shape the symbol and
   * footprint editors' open requests already use, so re-visiting the same demo
   * (Back, then Forward) re-opens it rather than being swallowed as an
   * unchanged prop.
   */
  const [demoRequest, setDemoRequest] = useState<{
    id: string;
    nonce: number;
    /** The frame the address named, for the manager's launcher to open. */
    view?: 'schematic' | 'pcb' | 'symbols' | 'footprints';
  } | null>(null);
  /** Counts requests, so it outlives a request being cleared on delivery. */
  const demoRequestNonce = useRef(0);
  /** The frame a `/demo/<id>/<frame>` address named, until its files arrive. */
  const pendingDemoFrame = useRef<{
    id: string;
    view?: 'schematic' | 'pcb' | 'symbols' | 'footprints';
    child?: '3d';
    tile?: TileSpec;
  } | null>(null);
  // Fetch the editors in the background while the launcher is on screen, so
  // opening one is not the first time its code is asked for.
  useEffect(() => prefetchEditors(), []);
  const [schMounted, setSchMounted] = useState(false);
  const [pcbMounted, setPcbMounted] = useState(false);
  const [symMounted, setSymMounted] = useState(false);
  const [fpMounted, setFpMounted] = useState(false);
  const [calcMounted, setCalcMounted] = useState(false);
  const [dsMounted, setDsMounted] = useState(false);
  const [imgMounted, setImgMounted] = useState(false);
  const [gbMounted, setGbMounted] = useState(false);
  const [fpvMounted, setFpvMounted] = useState(false);
  const [symvMounted, setSymvMounted] = useState(false);
  const [simMounted, setSimMounted] = useState(false);
  /** The simulator while it is open: its window closes through `SIMULATOR_FRAME::Close()`. */
  const simFrameRef = useRef<SIMULATOR_FRAME | null>(null);
  /**
   * [ours] The window manager KiCad leaves to the desktop (nav/window_layout.ts): the frames the
   * user has opened, in the order they were opened, for the dock; how the ones on screen share
   * the tab; and the ones Ctrl+clicked in the dock for the next arrangement. Opened is not
   * mounted: the two big frames are built while the manager is up (`warmFrames`) and are not
   * open until the user opens them.
   */
  const [openWindows, setOpenWindows] = useState<WindowKind[]>([]);
  const [windowLayout, setWindowLayout] = useState<WindowLayout>(SINGLE);
  const [pickedWindows, setPickedWindows] = useState<WindowKind[]>([]);
  /** The frame last in front, whose tile a frame brought forward from elsewhere takes. */
  const frontRef = useRef<WindowKind | null>(null);
  /**
   * The frame that raised the Footprint Library Browser. Upstream it is a
   * top-level window over whichever frame opened it, so closing it shows that
   * frame again; here one frame is on screen at a time, so Close goes back to
   * the view it came from.
   */
  const fpvOpenerRef = useRef<typeof view>('home');
  /** The frame that raised the Symbol Library Browser, which its close returns to. */
  const symvOpenerRef = useRef<typeof view>('home');
  // "Add symbol to schematic": the symbol editor hands eeschema a symbol to place.
  // The file the project manager double-clicked into the footprint / symbol
  // editor (KiCad's MAIL_FP_EDIT / MAIL_LIB_EDIT). Re-sent with a fresh nonce
  // each activation so a resident editor re-opens on the newly-picked file.
  // The library file each editor was last opened on, for the address (`?f=`);
  // the editor itself is told by mail, below.
  const [fpFile, setFpFile] = useState<string | null>(null);
  const [symFile, setSymFile] = useState<string | null>(null);
  // The program's KIWAY (built further down), for the handlers above it.
  const kiwayRef = useRef<KIWAY | null>(null);
  /**
   * `PROJECT_TREE_ITEM::Activate` for a library file: open the editor, then
   * `ExpressMail( …, MAIL_LIB_EDIT / MAIL_FP_EDIT, fullFileName )`. KIWAY holds
   * the mail while an editor that was not running mounts.
   *
   * Sent from an effect, not from the click: in KiCad the project is loaded
   * before the manager mails the editor, and the editor resolves the file
   * through that project's library table. Here the click that opens the
   * project only queues its files, so an editor already built (the idle
   * warm-up builds them early) read the mail against the project it had
   * before - none, for a demo opened since - and refused a library the table
   * lists. The effect runs after the render that hands the editors the
   * project.
   */
  const [libEditMail, setLibEditMail] = useState<{
    kind: 'symbols' | 'footprints';
    file: string;
  } | null>(null);
  const expressLibEdit = useCallback((aKind: 'symbols' | 'footprints', aFile: string) => {
    setLibEditMail({ kind: aKind, file: aFile });
  }, []);
  useEffect(() => {
    if (!libEditMail) return;
    setLibEditMail(null);
    const kiway = kiwayRef.current;
    if (!kiway) return;
    const frame =
      libEditMail.kind === 'symbols'
        ? FRAME_T.FRAME_SCH_SYMBOL_EDITOR
        : FRAME_T.FRAME_FOOTPRINT_EDITOR;
    kiway.Player(frame);
    kiway.ExpressMail(
      frame,
      libEditMail.kind === 'symbols' ? MAIL_T.MAIL_LIB_EDIT : MAIL_T.MAIL_FP_EDIT,
      { value: libEditMail.file },
    );
  }, [libEditMail]);
  // A .kicad_wks the project manager double-clicked into the Drawing Sheet
  // Editor: its name + content, re-sent with a fresh nonce so a resident editor
  // re-opens on the newly-picked file.
  const [dsRequest, setDsRequest] = useState<{
    name: string;
    text: string;
    nonce: number;
  } | null>(null);
  // A gerber, gerber job or drill file the project manager activated into
  // GerbView - KICAD_MANAGER_ACTIONS::viewGerbers, which upstream runs with the
  // file as its parameter. Same shape and same reason as dsRequest above.
  const [gbRequest, setGbRequest] = useState<{
    name: string;
    text: string;
    nonce: number;
  } | null>(null);
  // Editors stay mounted (display toggled by CSS) but their global hotkey
  // handlers must only act for the visible frame, a keystroke in eeschema
  // must not drive the hidden board editor. Handlers read this stamp.
  useEffect(() => {
    stampActiveView(view);
  }, [view]);
  // Whatever brought a frame to the front - a launcher, the dock, a cross-probe, KIWAY - opened
  // it: it joins the dock. One that is not in the tiling is shown alone, over it, and the tiling
  // comes back with any of its frames (window_layout's isTiled).
  // The tiled frame last in front: the one a click on the dock's group brings back in front.
  const tileFrontRef = useRef<WindowKind | null>(null);
  useEffect(() => {
    if (view === 'home') return;
    frontRef.current = view;
    setOpenWindows((o) => (o.includes(view) ? o : [...o, view]));
  }, [view]);
  useEffect(() => {
    if (isTiled(windowLayout, view)) tileFrontRef.current = view as WindowKind;
  }, [view, windowLayout]);

  // `EDA_BASE_FRAME::CommonSettingsChanged`'s appearance half, for the settings
  // whose reader is the stylesheet rather than a module. Installed once, for
  // the app: upstream every frame re-reads them, and there is one document.
  useEffect(() => installCommonAppearance(document.documentElement), []);

  /** Mount the frame a view needs, which is what makes it exist at all. */
  const mountFor = useCallback((v: typeof view): void => {
    if (v === 'schematic') setSchMounted(true);
    else if (v === 'pcb') setPcbMounted(true);
    else if (v === 'symbols') setSymMounted(true);
    else if (v === 'footprints') setFpMounted(true);
    else if (v === 'calculator') setCalcMounted(true);
    else if (v === 'drawingsheet') setDsMounted(true);
    else if (v === 'image') setImgMounted(true);
    else if (v === 'gerber') setGbMounted(true);
    else if (v === 'fpviewer') setFpvMounted(true);
    else if (v === 'symviewer') setSymvMounted(true);
    else if (v === 'simulator') setSimMounted(true);
    // The 3D viewer is the board editor's child: building it is opening it over that frame.
    else if (v === '3d') {
      setPcbMounted(true);
      setPcb3dOpen(true);
    }
  }, []);
  // The two big frames, built while the manager is up. See `warmFrames`.
  useEffect(() => (view === 'home' ? warmFrames(mountFor) : undefined), [view, mountFor]);
  /** Raise the frame a demo address names over the demo now open. */
  /**
   * The arrangement an address names (`?tile=`), applied: its frames built, opened in the dock
   * and tiled. An address without one shows its frame alone - it means what it says, as Back to
   * an address from before the tiling must.
   */
  const applyTileRoute = useCallback(
    (aSpec: TileSpec | undefined) => {
      if (!aSpec) {
        setWindowLayout(SINGLE);
        return;
      }
      for (const k of aSpec.tiles) mountFor(k);
      setOpenWindows((o) => [...o, ...aSpec.tiles.filter((k) => !o.includes(k))]);
      setWindowLayout({ mode: aSpec.mode, tiles: aSpec.tiles, split: aSpec.split });
    },
    [mountFor],
  );
  const applyDemoFrame = useCallback(
    (
      v: 'schematic' | 'pcb' | 'symbols' | 'footprints' | undefined,
      child: '3d' | undefined,
      tile?: TileSpec,
    ) => {
      const target = v ?? 'home';
      const front3d = v === 'pcb' && child === '3d';
      mountFor(target);
      applyTileRoute(tile);
      setView(front3d ? '3d' : target);
      setPcb3dOpen(front3d || !!tile?.tiles.includes('3d'));
    },
    [mountFor, applyTileRoute],
  );
  /** The home frame telling us what it opened; see `onDemoStateChange` there. */
  const onDemoStateChange = useCallback(
    (demo: DemoMeta | null) => {
      setDemoProject(!!demo);
      setDemoSource(demo);
      if (demo) setDemoRoute(demo.id);
      // The request is mail, delivered once (KIWAY::ExpressMail). Left set, it
      // was re-read every time the manager mounted again - going home from the
      // demo's editor re-downloaded it and raised the editor straight back.
      // Either id: a GitHub open that settled on one project of several was
      // asked for as the repository (DemoMeta.requestedAs).
      const isThis = (id: string | undefined): boolean =>
        !!demo && (id === demo.id || (!!demo.requestedAs && id === demo.requestedAs));
      if (demo) setDemoRequest((r) => (isThis(r?.id) ? null : r));
      const pending = pendingDemoFrame.current;
      if (demo && pending && isThis(pending.id)) {
        pendingDemoFrame.current = null;
        applyDemoFrame(pending.view, pending.child, pending.tile);
      }
    },
    [applyDemoFrame],
  );

  /**
   * The address for the app's current state.
   *
   * A view the address cannot name -- an editor open on files with no project
   * behind them, a lone `.kicad_pcb` -- comes out as home rather than as a
   * project route that names nothing.
   */
  const routeForState = useCallback((): Route => {
    // The frames tiled with the one in front (`?tile=`), so a link opens the arrangement.
    const tile = tileSpecOf(windowLayout, view);
    if (view === 'calculator') return { kind: 'tool', tool: 'calculator' };
    if (view === 'drawingsheet') return { kind: 'tool', tool: 'drawing-sheet' };
    if (view === 'image') return { kind: 'tool', tool: 'image-converter' };
    if (view === 'gerber') return { kind: 'tool', tool: 'gerber' };
    const pv: ProjectView =
      view === 'schematic' || view === 'pcb' || view === 'symbols' || view === 'footprints'
        ? view
        : view === '3d'
          ? 'pcb'
          : 'manager';
    if (!openUid) {
      // A demo is not a project of the account: it is never written to the
      // store, so it has no uid for `/p/<uid>` to name. `/demo/<id>` is its
      // address, and it has to be written for the same reason the project's is
      // -- without it a reload of an open demo lands on the home screen. The
      // frame and the 3D viewer ride on it as they do on a project's.
      if (!demoRoute) return { kind: 'home' };
      return {
        kind: 'demo',
        id: demoRoute,
        ...(pv !== 'manager' ? { view: pv } : {}),
        ...(view === '3d' ? { child: '3d' as const } : {}),
        ...(tile ? { tile } : {}),
      };
    }
    // Per frame. One shared `startFile` went into the address whatever was on
    // screen, so walking from a sheet to the board wrote `?f=Amp.kicad_sch` on
    // the board's address -- a file pcbnew does not open.
    const file = fileForFrame(pv, {
      schematic: startFile,
      symbols: symFile,
      footprints: fpFile,
    });
    return {
      kind: 'project',
      uid: openUid,
      view: pv,
      ...(file ? { file } : {}),
      // the 3D viewer over the board editor, in front: `/pcb/3d`
      ...(view === '3d' ? { child: '3d' as const } : {}),
      ...(tile ? { tile } : {}),
    };
  }, [view, openUid, startFile, symFile, fpFile, demoRoute, windowLayout]);

  // Restore the last view on reload. The ADDRESS is asked first, and only when
  // it names nothing does this fall back to the old behaviour -- the saved view
  // plus the most-recently-opened project. That fallback is why a refresh could
  // land you in a different board's editor: it restored the view and then
  // opened whatever was top of Recent, because nothing recorded which project
  // you had been in. It stays for one release so a session already in progress
  // still restores.
  const [restoring, setRestoring] = useState(
    () => !!loadSession() || route.kind === 'project' || route.kind === 'demo',
  );
  const restored = useRef(false);

  /**
   * Open the project an address names, whatever this browser calls it locally.
   *
   * An address carries `uid` -- the one identity, which means the same project
   * in every account. The local store files a project under its own key, so the
   * two have to be joined up; `localIdForCloudUid` is that join.
   */
  /**
   * Which project the manager has open, as its local key, turned into the one
   * identity an address can carry.
   *
   * Stable, so the effect in the project manager that reports it does not fire
   * on every render of this component.
   */
  const onProjectIdChange = useCallback((localId: string | null) => {
    if (!localId) {
      setOpenUid(null);
      return;
    }
    // A project of the account is open, and a demo is never one of those --
    // it is ingested without being persisted. So whatever demo the address
    // named, this is not it, and `/p/<uid>` is now the truthful address.
    setDemoRoute(null);
    void cloudIdentityOf(localId).then(
      (c) => setOpenUid(c?.uid ?? null),
      () => setOpenUid(null),
    );
  }, []);

  const openByUid = useCallback(
    async (uid: string): Promise<boolean> => {
      const localId = await localIdForCloudUid(uid);
      const loaded = localId ? await loadProject(localId) : null;
      if (!loaded) return false;
      openProjectFiles(openedFromStored(loaded.files));
      setOpenUid(uid);
      return true;
    },
    [openProjectFiles],
  );

  /**
   * The address, applied.
   *
   * Runs on the first load and on Back and Forward. Without the second, the
   * address would change and the app would not, which is worse than having no
   * addresses at all.
   */
  const appliedRoute = useRef<string | null>(null);
  useEffect(() => {
    const key = JSON.stringify(route);
    if (appliedRoute.current === key) return;
    const first = !restored.current;
    restored.current = true;
    appliedRoute.current = key;

    void (async () => {
      try {
        if (!storageAvailable()) return;

        if (route.kind === 'project') {
          const already = route.uid === openUid;
          // A project this browser does not have -- someone else's link before
          // the sync has brought it down, or a project deleted since. Home,
          // rather than a frame with nothing in it.
          if (!already && !(await openByUid(route.uid))) return;
          const v =
            route.view === 'manager' ? 'home' : (route.view as Extract<typeof view, 'schematic'>);
          // `?f=` goes to the frame the address names, and only to that one.
          // The symbol and footprint editors are sent it as the project
          // manager sends a double-clicked library, KiCad's MAIL_LIB_EDIT and
          // MAIL_FP_EDIT.
          if (route.file) {
            if (route.view === 'symbols') setSymFile(route.file);
            else if (route.view === 'footprints') setFpFile(route.file);
            else setStartFile(route.file);
          }
          // `/pcb/3d` is the 3D viewer in front of the board; a tiling may hold it beside other
          // frames. Any other address closes it, the way a child frame closes when you leave
          // its parent.
          const front3d = route.view === 'pcb' && route.child === '3d';
          mountFor(v);
          applyTileRoute(route.tile);
          setView(front3d ? '3d' : v);
          if (route.file && (route.view === 'symbols' || route.view === 'footprints'))
            expressLibEdit(route.view, route.file);
          setPcb3dOpen(front3d || !!route.tile?.tiles.includes('3d'));
          return;
        }

        // `/demo/<id>`. The manager is the only side that can open one -- it
        // fetches the list and owns `openDemoProject` -- so this is a request
        // to it, and the address is recorded here so the mirror does not
        // rewrite it to `/` during the download.
        if (route.kind === 'demo') {
          setDemoRoute(route.id);
          // A demo is opened by the MANAGER -- `ingest` into its own state --
          // so this is a request to it. The project that was open is not this
          // address, so it goes, exactly as `/` makes it go: leaving its uid
          // set would have the mirror push `/p/<uid>` straight back over the
          // address just applied.
          setOpenUid(null);
          setStartFile(null);
          const frame = { view: route.view, child: route.child, tile: route.tile };
          if (demoSource?.id !== route.id) {
            // The frame the address names waits for the files; the manager
            // reports them through onDemoStateChange, which applies it.
            setView('home');
            pendingDemoFrame.current = { id: route.id, ...frame };
            openProjectFiles(null);
            // The frame goes WITH the request. A demo's files live in the
            // manager and reach the editors only when one of its launchers
            // hands them over, so raising a frame here and leaving the manager
            // to fetch could only ever show the empty board the frame was
            // warmed with - which is what `/demo/<id>/pcb` used to do.
            demoRequestNonce.current += 1;
            setDemoRequest(() => ({
              id: route.id,
              nonce: demoRequestNonce.current,
              ...(route.view ? { view: route.view } : {}),
            }));
          } else {
            applyDemoFrame(frame.view, frame.child, frame.tile);
          }
          return;
        }

        if (route.kind === 'tool') {
          const v =
            route.tool === 'drawing-sheet'
              ? 'drawingsheet'
              : route.tool === 'image-converter'
                ? 'image'
                : route.tool;
          mountFor(v);
          applyTileRoute(undefined);
          setView(v);
          return;
        }

        // Home. On the first load that is the cue to fall back to the saved
        // session; afterwards it is Back, and `/` means what it says -- nothing
        // open -- so the project is closed.
        //
        // It has to close. `/p/<uid>` is the truthful address for a project
        // open in the manager, so leaving it open here would have the mirror
        // push that address straight back and Back would bounce off `/`
        // forever. Closing is also what the address describes, and it is the
        // same thing File > Close Project does; the files are already saved.
        if (!first) {
          closeProjectRef.current();
          return;
        }
        const sess = loadSession();
        if (!sess) return;
        const list = await listProjects();
        const loaded = list[0] ? await loadProject(list[0].id) : null;
        if (!loaded) return;
        openProjectFiles(openedFromStored(loaded.files));
        setOpenUid((await cloudIdentityOf(list[0]!.id))?.uid ?? null);
        setStartFile(sess.startFile ?? null);
        mountFor(sess.view);
        setView(sess.view);
      } catch {
        /* fall back to home */
      } finally {
        setRestoring(false);
      }
    })();
  }, [
    route,
    openUid,
    openByUid,
    mountFor,
    openProjectFiles,
    demoSource?.id,
    applyDemoFrame,
    applyTileRoute,
    expressLibEdit,
  ]);

  /**
   * And the address mirrors the state.
   *
   * A mirror rather than the source, deliberately: `view` is set from seventeen
   * places across nine frames, and until this change App did not hold the
   * project's identity at all. Making the route the only writer would mean
   * rewriting all of that in one go, on a file another session is also editing.
   *
   * So state changes and the address follows; an address arriving from a link,
   * a reload or Back is applied by the effect above. The two cannot fight
   * because both sides compare ROUTES rather than strings, and `navigate`
   * checks against the address itself rather than a render's closure.
   */
  useEffect(() => {
    if (restoring) return;
    const next = routeForState();
    // Replace when only which file is open changed -- switching sheets should
    // not fill Back with one entry per sheet -- and push for a change of place,
    // so Back returns to the project manager rather than leaving the app. The
    // tiles are not a place either: arranging them, dragging a divider, or a
    // click that brings another tile forward replaces the entry.
    const before = appliedRoute.current ? (JSON.parse(appliedRoute.current) as Route) : null;
    const tileOf = (r: Route): string =>
      (r.kind === 'project' || r.kind === 'demo') && r.tile ? r.tile.tiles.join('.') : '';
    const samePlace =
      !!before &&
      ((before.kind === 'project' && next.kind === 'project' && before.uid === next.uid) ||
        (before.kind === 'demo' && next.kind === 'demo' && before.id === next.id)) &&
      ((before.view ?? '') === (next.view ?? '') || (tileOf(before) !== '' && tileOf(next) !== ''));
    appliedRoute.current = JSON.stringify(next);
    navigate(next, { replace: samePlace });
  }, [routeForState, restoring, navigate]);

  // Remember the current view (+ open sheet) so a reload can restore it.
  useEffect(() => {
    if (restoring) return;
    // The browser is a child window, not a place to reopen into: a reload
    // comes back to the frame that raised it.
    const opener =
      view === 'fpviewer'
        ? fpvOpenerRef.current
        : view === 'symviewer'
          ? symvOpenerRef.current
          : view === 'simulator'
            ? 'schematic'
            : view;
    const restorable =
      opener === 'fpviewer' || opener === 'symviewer'
        ? 'home'
        : opener === '3d'
          ? 'pcb'
          : opener === 'simulator'
            ? 'schematic'
            : opener;
    saveSession({ view: restorable, startFile });
  }, [view, startFile, restoring]);

  // Autosave: the schematic editor hands us its updated sheets (by basename).
  // Debounce-write just those files back to IndexedDB (preserving the rest), so
  // a reload restores your edits, without touching projectFiles (that would
  // remount/reset the live editor). Names come from the open project.
  const projectFilesRef = useRef(projectFiles);
  projectFilesRef.current = projectFiles;
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Pending autosave (file name → bytes), coalesced until the timer fires or a
  // flush forces it out.
  const pendingWrite = useRef<Map<string, Uint8Array>>(new Map());
  /**
   * Push the open project to the account, once edits have settled.
   *
   * On a longer timer than the local write on purpose: local storage is where
   * the work is made safe and wants to happen immediately, while the cloud copy
   * is a second home and is not worth a request per keystroke. The id is kept in
   * a ref so a burst of edits collapses into one push of the latest state.
   */
  const cloudTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cloudTarget = useRef<string | null>(null);
  /** Failed pushes in a row: the backoff before the next try (cloud/push_retry.ts). */
  const cloudFailures = useRef(0);
  const pushNow = useCallback(() => {
    const id = cloudTarget.current;
    const uid = userIdRef.current;
    if (!id || !uid) return;
    cloudTarget.current = null;
    reportCloudPending(true);
    void pushProject(uid, id, { onlyIfChanged: true }).then(
      () => {
        cloudFailures.current = 0;
        reportCloudOk();
      },
      (e: unknown) => {
        // Locked by its owner: not a failure, and nothing to retry until it is unlocked. The
        // editor's strip says why; the next save after an unlock pushes everything.
        if (e instanceof LockedProjectError) {
          reportCloudPending(false);
          return;
        }
        reportCloudFailed();
        console.warn('Cloud push failed:', e);
        // Try again by itself rather than wait for the next edit (U-12): a newer edit's push,
        // already scheduled, keeps its own target and timer.
        cloudFailures.current += 1;
        if (cloudTarget.current === null) {
          cloudTarget.current = id;
          clearTimeout(cloudTimer.current);
          cloudTimer.current = setTimeout(pushNow, cloudRetryDelay(cloudFailures.current));
        }
      },
    );
  }, []);
  // Back online with a push still owed: try it now, not at the end of the backoff.
  useEffect(() => {
    const onOnline = (): void => {
      if (!cloudTarget.current) return;
      clearTimeout(cloudTimer.current);
      pushNow();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [pushNow]);
  const scheduleCloudPush = useCallback(
    (id: string) => {
      if (!userIdRef.current) return; // signed out: local is the whole story
      cloudTarget.current = id;
      reportCloudPending(true);
      clearTimeout(cloudTimer.current);
      cloudTimer.current = setTimeout(pushNow, CLOUD_PUSH_IDLE_MS);
    },
    [pushNow],
  );

  /** Whether the queued local write contains anything this user authored. */
  const needsCloudPush = useRef(false);
  /** Write the queued edits to this device's store; settles when they are written. */
  const writePending = useCallback((): Promise<void> => {
    const cur = projectFilesRef.current;
    if (!cur || pendingWrite.current.size === 0 || !storageAvailable()) return Promise.resolve();
    const files = [...pendingWrite.current].map(([name, bytes]) => ({ name, bytes }));
    pendingWrite.current = new Map();
    return (async () => {
      try {
        const rec = (await listProjects()).find((p) => p.name === projectNameOf(cur));
        if (rec) {
          await updateProjectFiles(rec.id, files);
          reportLocalFailed(false);
          reportLocalPending(false);
          // The work is on this machine; now get it into the account. Until
          // this existed, `pushProject` ran when a project was opened or renamed
          // and nowhere else, so an editing session reached the cloud only if
          // the user happened to sign in again afterwards.
          if (needsCloudPush.current) scheduleCloudPush(rec.id);
          needsCloudPush.current = false;
        } else {
          // No record to write to: an unsaved demo, or a project that has not
          // been persisted. Not a failure, but not saved either.
          reportLocalPending(false);
        }
      } catch (e) {
        // Swallowed before, which is how a full or read-only origin looked
        // exactly like a successful save.
        reportLocalFailed(true);
        console.warn('Autosave failed:', e);
      }
    })();
  }, [scheduleCloudPush]);
  const onProjectChange = useCallback(
    (changed: PickedFile[], opts?: { push?: boolean }) => {
      const cur = projectFilesRef.current;
      if (!cur || !storageAvailable()) return;
      const fresh = new Map<string, string>();
      // A new sub-sheet's file joins the project rather than being dropped (editor_files.ts).
      const added: PickedFile[] = [];
      for (const f of placeEditorFiles(cur, changed)) {
        const full = f.name;
        if (f.added) added.push({ name: full, text: f.text });
        pendingWrite.current.set(full, enc.encode(f.text));
        // The in-memory project learns about the edit at the same moment the
        // write queue does. Anything that re-reads the project — the home tree,
        // a reopen, an editor remounting — then sees the work rather than the
        // file it was opened from.
        liveEdits.current.set(full, f.text);
        fresh.set(full, f.text);
      }
      if (fresh.size === 0) return;
      setProjectFiles((prev) => {
        if (!prev) return prev;
        // The editors reopen on openNonce/rootPro only, and projectMetaKey leaves .kicad_sch
        // files out, so a sheet joining the list reloads nothing.
        const joining = added.filter((a) => !prev.some((f) => f.name === a.name));
        // Same array back when nothing moved: the editors re-serialise
        // identical content on a sheet switch, and a new array for that would
        // be a render of every frame for no change at all.
        if (
          joining.length === 0 &&
          !prev.some((f) => fresh.has(f.name) && fresh.get(f.name) !== f.text)
        )
          return prev;
        return [
          ...prev.map((f) => {
            const text = fresh.get(f.name);
            return text === undefined || text === f.text ? f : { name: f.name, text };
          }),
          ...joining,
        ];
      });
      // A batch that is only a peer's work is saved here and goes no further:
      // see `pendingIsMine` in SchematicEditor. Sticky until the write runs, so
      // a local edit queued alongside one still reaches the account.
      if (opts?.push !== false) needsCloudPush.current = true;
      reportLocalPending(true);
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(writePending, LOCAL_WRITE_IDLE_MS);
    },
    [writePending],
  );
  /**
   * Every mounted editor's "serialise what you are holding, now" callback,
   * keyed by editor so one can replace its own without disturbing the others.
   *
   * There used to be a single slot and only eeschema was ever given it, so a
   * board edit had nothing that could force it out: `goHome`, `pagehide`,
   * `visibilitychange` and the crash-recovery zip all ran a flush that could
   * not reach pcbnew, and up to the board editor's own 1 s debounce of work was
   * unreachable at any instant.
   */
  const editorFlush = useRef<Map<string, () => void>>(new Map());
  const registerFlushFor = useCallback(
    (key: string) =>
      (fn: (() => void) | null): void => {
        if (fn) editorFlush.current.set(key, fn);
        else editorFlush.current.delete(key);
      },
    [],
  );
  const registerSchFlush = useMemo(() => registerFlushFor('schematic'), [registerFlushFor]);
  const registerPcbFlush = useMemo(() => registerFlushFor('pcb'), [registerFlushFor]);
  /** Ask every mounted editor to serialise now. One that throws must not stop
   *  the others: this runs on the page's last callback and on the crash path. */
  const flushEditors = useCallback(() => {
    for (const fn of [...editorFlush.current.values()]) {
      try {
        fn();
      } catch (e) {
        console.warn('Editor flush failed:', e);
      }
    }
  }, []);
  /**
   * Every editor's latest work into the store, now. Settles once it is written, which a Git
   * pull, commit or branch switch waits on: they read the project from the store, and an edit
   * still held by an editor would otherwise be neither committed nor protected from the pull.
   */
  const flushSaves = useCallback((): Promise<void> => {
    flushEditors(); // push each editor's latest serialization into the queue
    clearTimeout(saveTimer.current);
    for (const [name, bytes] of pendingWrite.current)
      liveEdits.current.set(name, dec.decode(bytes));
    const written = writePending();
    // And do not sit out the cloud timer: `hidden` is the last callback a page
    // is guaranteed, so a scheduled push that has not fired yet has to be given
    // its chance here or the session's last edits reach the account only if the
    // user comes back.
    clearTimeout(cloudTimer.current);
    pushNow();
    return written;
  }, [writePending, pushNow, flushEditors]);

  // Autosave is debounced. That is right while someone types and wrong at the
  // moment they leave: an edit followed within the window by a tab close, a
  // reload or a swipe to another app never reached storage. Leaving an editor
  // already flushed; leaving the page did not.
  useEffect(() => installFlushOnHide(flushSaves), [flushSaves]);

  // Persist project files to IndexedDB/cloud immediately (no autosave debounce),
  // used for discrete actions, drawing-sheet reference changes and Save to
  // Project, so a "go back and reopen" reads them straight back.
  /**
   * An editor's explicit Save — `LOCAL_HISTORY::CommitSnapshot`, which upstream
   * runs from the same place a save does.
   *
   * Until this existed, `commitSnapshot` had exactly ONE call site in the tree
   * (HomePage's open/import path), so every row in the Local History pane was a
   * project being opened and nothing a user did was ever recorded. An hour of
   * editing with Ctrl+S throughout produced no history at all, while the pane
   * looked like it was working.
   *
   * Two things this must get right, and both are why it is not folded into
   * `persistFilesNow`:
   *
   *  - the snapshot must be the WHOLE project, and it must be the CURRENT
   *    content. `persistFilesNow` is handed only the files that changed, and
   *    `projectFilesRef` holds the project as it was OPENED — nothing updates
   *    it as edits are saved. Snapshotting either would record a partial or a
   *    stale project, and because the store is content-addressed the result
   *    would look perfectly healthy. So the write is awaited and the record is
   *    then read back with `loadProject`, which is the one place the complete,
   *    current set exists.
   *  - it is the explicit-Save path ONLY. Autosave must not land here:
   *    `writePending` firing this would make every debounced write a 'save' row
   *    and destroy the distinction between "the user chose this point" and "the
   *    app wrote something". If autosave should record anything it is
   *    `kind: 'autosave'`, and that is a separate decision.
   */
  const saveProjectFiles = useCallback(async (files: PickedFile[]): Promise<void> => {
    const cur = projectFilesRef.current;
    if (!cur || files.length === 0 || !storageAvailable()) return;
    try {
      const rec = (await listProjects()).find((p) => p.name === projectNameOf(cur));
      if (!rec) return;
      await updateProjectFiles(
        rec.id,
        files.map((f) => ({ name: f.name, bytes: enc.encode(f.text) })),
      );
      // Only now is the project on disk the thing worth remembering.
      const loaded = await loadProject(rec.id);
      if (loaded) await recordSnapshot(rec.id, loaded.files, 'save', rec.name);
    } catch {
      /* storage disabled */
    }
  }, []);

  /**
   * The restore half of `SCH_EDITOR_CONTROL::Revert`
   * (eeschema/tools/sch_editor_control.cpp:487-491):
   *
   *     SCH_SCREENS screenList( schematic.Root() );
   *     for( … ) screen->SetContentModified( false );   // do not prompt
   *     m_frame->ReleaseFile();
   *     m_frame->OpenProjectFiles( { schematic.GetFileName() }, KICTL_REVERT );
   *
   * Upstream that is a re-read of the FILE, because KiCad touches disk only
   * when you press Save, so the file IS the last saved version. We autosave
   * continuously, so our equivalent of "the last version saved" is the newest
   * `kind: 'save'` Local History point — which is a real one only because saves
   * now record one (see saveProjectFiles). Reverting to the file here would be
   * a no-op that merely LOOKED destructive.
   *
   * Returns false when there is nothing to revert to, so the caller can say so
   * instead of silently doing nothing.
   *
   * Setting the project files is the `OpenProjectFiles` half: the editors
   * reload from `initialProject` whenever it changes.
   */
  const revertProject = useCallback(async (): Promise<boolean> => {
    const cur = projectFilesRef.current;
    if (!cur || !storageAvailable()) return false;
    try {
      const rec = (await listProjects()).find((p) => p.name === projectNameOf(cur));
      if (!rec) return false;
      const point = (await listSnapshots(rec.id)).find((s) => s.kind === 'save');
      if (!point) return false;
      const files = await readSnapshot(point.id);
      if (!files || files.length === 0) return false;
      await updateProjectFiles(rec.id, files);
      openProjectFiles(openedFromStored(files));
      return true;
    } catch {
      return false;
    }
  }, [openProjectFiles]);

  /** The open project's record in the store, found by name as persistFilesNow finds it. */
  const openProjectRecordId = useCallback(async (): Promise<string | null> => {
    const cur = projectFilesRef.current;
    if (!cur || !storageAvailable()) return null;
    return (await listProjects()).find((p) => p.name === projectNameOf(cur))?.id ?? null;
  }, []);

  /** A demo's empty folders: kept for the session, as its other edits are. */
  const demoEmptyFolders = useRef<string[]>([]);
  const openProjectName = projectFiles ? projectNameOf(projectFiles) : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another project is the trigger
  useEffect(() => {
    demoEmptyFolders.current = [];
  }, [openProjectName]);

  /** The open project's empty folders, by the names its files have. */
  const loadProjectEmptyFolders = useCallback(async (): Promise<readonly string[]> => {
    if (demoProject) return demoEmptyFolders.current;
    const id = await openProjectRecordId();
    return id ? listEmptyFolders(id) : [];
  }, [demoProject, openProjectRecordId]);

  /**
   * New, empty folders in the open project: a footprint library's `.pretty`, which
   * PCB_IO_KICAD_SEXPR::CreateLibrary makes before its first footprint.
   */
  const makeProjectFolders = useCallback(
    (folders: string[]) => {
      if (demoProject) {
        demoEmptyFolders.current = [...new Set([...demoEmptyFolders.current, ...folders])];
        return;
      }
      void (async () => {
        const id = await openProjectRecordId();
        if (!id) return;
        const empty = await listEmptyFolders(id);
        await setEmptyFolders(id, [...new Set([...empty, ...folders])]);
      })().catch(() => {
        /* storage disabled */
      });
    },
    [demoProject, openProjectRecordId],
  );

  const persistFilesNow = useCallback((files: PickedFile[]) => {
    const cur = projectFilesRef.current;
    if (!cur || files.length === 0 || !storageAvailable()) return;
    void (async () => {
      try {
        const rec = (await listProjects()).find((p) => p.name === projectNameOf(cur));
        if (rec)
          await updateProjectFiles(
            rec.id,
            files.map((f) => ({ name: f.name, bytes: enc.encode(f.text) })),
          );
      } catch {
        /* storage disabled */
      }
    })();
  }, []);

  /**
   * A library editor's write into the open project - a symbol or footprint library file, or
   * the library table naming it - where the editor's Save and Add Library write upstream: the
   * project's own folder. A demo takes it for the session only, as its other edits.
   */
  /**
   * The files the program wrote into the open project, for the project manager: KiCad's tree
   * watches the project folder (TREE_PROJECT_FRAME's file watcher), so a library a table dialog
   * brings in shows the moment it lands. The manager merges each batch into its tree.
   */
  const [projectWrites, setProjectWrites] = useState<{
    files: { name: string; text: string }[];
    nonce: number;
  } | null>(null);
  const writeProjectFiles = useCallback(
    (files: { name: string; text: string }[]) => {
      if (files.length === 0) return;
      setProjectFiles((prev) =>
        prev ? [...prev.filter((f) => !files.some((n) => n.name === f.name)), ...files] : prev,
      );
      setProjectWrites((w) => ({ files, nonce: (w?.nonce ?? 0) + 1 }));
      if (!demoProject) persistFilesNow(files);
    },
    [demoProject, persistFilesNow],
  );

  /**
   * Drawing Sheet Editor → Save / Save As: write the `.kicad_wks` where the
   * dialog said, which is one of exactly two folders (`chooserPlacesFor`).
   *
   * INTO THE OPEN PROJECT, the path's first segment naming it: the sheet joins
   * the session's file list so the schematic's Page Settings can select it, and
   * is persisted under the project's own folder prefix so it sits beside the
   * `.kicad_sch` rather than spawning a stray root entry.
   *
   * INTO A USER-DATA FOLDER — `/Templates/frame.kicad_wks`, which is where
   * pl_editor's own Save As opens (`PATHS::GetUserTemplatesPath()`,
   * pagelayout_editor/files.cpp:199) — through the account's filesystem, the
   * same one the chooser listed the folder with. That folder is not a project
   * and has no session file list; it is a sibling directory of them, and a
   * sheet there is shared across every board rather than belonging to one.
   *
   * This used to take a bare LEAF and always prefix it with the open project's
   * folder, so a sheet saved into Templates went into the board instead — and
   * with no project open the editor downloaded it, because this handler was not
   * even passed. Both are why the Templates row looked like it did nothing.
   */
  const onSaveToProject = useCallback(
    (path: string, text: string) => {
      const cur = projectFilesRef.current;
      const first = path.replace(/^\/+/, '').split('/')[0] ?? '';
      const mine = cur ? projectNameOf(cur) : null;
      if (cur && mine && (first === mine || !path.startsWith('/'))) {
        const name = path.includes('/') ? path.replace(/^\/+/, '') : projectDirPrefix(cur) + path;
        // The session list is keyed by the project-relative name, which is what
        // `projectDirPrefix` builds and what Page Settings reads.
        const rel = name.startsWith(`${mine}/`) ? name.slice(mine.length + 1) : name;
        const withPrefix = rel.includes('/') ? rel : projectDirPrefix(cur) + rel;
        setSessionSheets((prev) => [
          ...prev.filter((f) => f.name !== withPrefix),
          { name: withPrefix, text },
        ]);
        persistFilesNow([{ name: withPrefix, text }]);
        return;
      }
      void projectStoreFileSystem()
        .write(path, enc.encode(text))
        .catch((e) => console.warn('Save failed:', e));
    },
    [persistFilesNow],
  );

  // A generated output file (plot / drill / report / export) from an editor goes to the user's
  // computer as a download, the files of one run as one zip (output_downloads.ts). `relPath` may
  // name a folder ("gerbers/board-F_Cu.gbr"), kept inside the zip.
  const outputDownloader = useRef<OUTPUT_DOWNLOADER | null>(null);
  const onOutputFile = useCallback((relPath: string, bytes: Uint8Array, mime: string) => {
    outputDownloader.current ??= new OUTPUT_DOWNLOADER(() => {
      const cur = projectFilesRef.current;
      return cur ? projectNameOf(cur) : 'outputs';
    });
    outputDownloader.current.Add(relPath, bytes, mime);
  }, []);

  // The active project's .kicad_pro (full name), validated against the open
  // files; defaults to the first .kicad_pro. `activeBase` scopes every editor.
  const activeProName = useMemo(() => {
    if (!projectFiles) return null;
    const pros = projectFiles.filter((f) => /\.kicad_pro$/i.test(f.name)).map((f) => f.name);
    return (activePro && pros.includes(activePro) ? activePro : pros[0]) ?? null;
  }, [projectFiles, activePro]);
  const activeBase = activeProName ? projBaseOf(activeProName) : '';

  const pcbFile = useMemo<PickedFile | null>(() => {
    if (standalonePcb) return standalonePcb;
    if (!projectFiles) return null;
    const boards = projectFiles.filter((f) => /\.kicad_pcb$/i.test(f.name));
    // The active project's board, else any board (single-project projects).
    return boards.find((f) => activeBase && inProject(f.name, activeBase)) ?? boards[0] ?? null;
  }, [projectFiles, standalonePcb, activeBase]);
  /** What the pcbnew frame is built on: the project's board, else the empty one. */
  const boardFile: PickedFile = pcbFile ?? WARM_BOARD;
  const hasSchematic = useMemo(
    () => !!projectFiles?.some((f) => /\.kicad_sch$/i.test(f.name)),
    [projectFiles],
  );
  // The folder's identity (first .kicad_pro), stable across in-folder project
  // switches, so it keys the "new project opened" reset without self-firing.
  const folderName = useMemo(
    () =>
      projectFiles
        ? projectNameOf(projectFiles)
        : standalonePcb
          ? pcbBasename(standalonePcb.name).replace(/\.kicad_pcb$/i, '')
          : '',
    [projectFiles, standalonePcb],
  );
  // KiCad shows "<project>, <Editor>" in the window title; we put it in the
  // menu bar. With several projects in a folder, it names the active one.
  const projectName = activeBase || folderName;
  /** The project the manager shows before any editor has opened it (the Learn guide reads it). */
  const [homeProject, setHomeProject] = useState<string | null>(null);

  /**
   * Which editor to announce to other people on this project.
   *
   * `view` has more states than presence does — the calculator and the gerber
   * viewer are not places you can be *in a project* with somebody — so those
   * map to the schematic rather than inventing an `EditorKind` for a screen
   * nobody can collaborate on. See designer/src/sync/ProjectSyncProvider.tsx.
   */
  const syncView: EditorKind = useMemo(() => {
    if (view === 'pcb' || view === '3d') return 'pcb';
    if (view === 'symbols') return 'symbol';
    if (view === 'footprints') return 'footprint';
    return 'schematic';
  }, [view]);

  // The crash screen's "download your project before reloading" is the whole
  // point of `recovery.ts`, and nothing had ever registered a provider — so it
  // always found nothing and told the user *"No open project was in memory, so
  // nothing was lost"*, then offered to reload. That reassurance was false and
  // the reload discarded the work.
  useEffect(() => {
    setRecoveryProvider(() => {
      // Serialise whatever the open editor is holding first, so the zip is not
      // a debounce-window behind the crash. It writes to storage too, which on
      // this path is welcome; a throw here must not cost us the rest.
      try {
        flushEditors();
      } catch {
        /* the app is already broken; take what is already queued */
      }
      return recoverySnapshotFrom(
        projectName,
        projectFilesRef.current,
        liveEdits.current,
        pendingWrite.current,
      );
    });
    return () => setRecoveryProvider(null);
  }, [projectName, flushEditors]);

  // The views without an editor frame of their own name the tab from here;
  // each editor claims it through the same hook while it is the one on screen.
  useDocumentTitle('home', formatTitle(_('Project Manager'), projectName));
  useDocumentTitle('calculator', formatTitle('PCB Calculator'));
  useDocumentTitle('image', formatTitle(_('Image Converter')));

  // A different project folder drops any drawing sheets saved into the previous
  // one, and resets the active project to its default (first .kicad_pro).
  // biome-ignore lint/correctness/useExhaustiveDependencies: folderName is the trigger — the effect runs on a folder change and reads nothing from it
  useEffect(() => {
    setSessionSheets([]);
    setActivePro(null);
  }, [folderName]);

  // Switch the active project (double-clicking another .kicad_pro in the tree).
  // Like KiCad's PROJECT_TREE_ITEM::Activate → LoadProject: it only makes that
  // project active and re-roots the manager tree; it does NOT launch an editor.
  // Setting activePro re-scopes every editor's root for the next time one opens.
  const switchProject = useCallback((proFullName: string) => {
    setActivePro(proFullName);
  }, []);

  /**
   * Save a copy of the open demo, which is what turns it into the user's own
   * project: it gets a record, autosave starts writing to it, and the banner
   * goes away. Deliberately the same shape as KiCad's answer to editing a demo
   * in its read-only stock folder, save it somewhere of your own first.
   *
   * The whole open file set is written, including the 3D bodies that arrived
   * after the board did, so the copy is the demo and not the part of it that
   * had downloaded by the time the button was pressed.
   */
  const saveDemoCopy = useCallback(() => {
    const cur = projectFilesRef.current;
    if (!cur || cur.length === 0) return;
    const suggested = projectNameOf(cur);
    void (async () => {
      const name = (
        (await ShowTextEntryModal({
          message: _('Save a copy of this demo as:'),
          caption: _('Save a Copy'),
          value: suggested,
        })) ?? ''
      ).trim();
      if (!name) return;
      try {
        // Nothing to complete: a demo arrives whole now, so what is open IS
        // the whole demo. This used to fetch the 3D bodies and datasheets that
        // the open had skipped.
        const files = [...cur]
          .filter((f) => (f.bytes && f.bytes.length > 0) || f.text.length > 0)
          .map((f) => ({ name: f.name, bytes: f.bytes ?? enc.encode(f.text) }));
        await saveProject(name, files);
        // Only now: until the record exists there is nothing for autosave to
        // find, and clearing the banner first would claim edits were being kept
        // while they still were not.
        setDemoProject(false);
      } catch (e) {
        DisplayErrorMessage(`Could not save a copy: ${e instanceof Error ? e.message : String(e)}`);
      }
    })();
  }, []);

  /** KiCad shows "Schematic is read only." as a strip above the canvas; this is
   *  the same place and the same skin, plus the action that resolves it. */
  // "Save a copy" keeps it on this device, signed in or out; an account adds its own copy.
  // What it is, then the one fact that matters: a GitHub project (#640) says
  // which repository, a demo says it is one.
  const demoMessage =
    demoSource && isGithubId(demoSource.id)
      ? `${demoSource.title} from GitHub. Edits are not being saved.`
      : 'Demo project. Edits are not being saved.';
  // Locked by its owner in the Workspace (cloud/project_lock.ts): the database takes no change to
  // it, so edits stay on this device until it is unlocked. Said on the demo's strip, which is the
  // editor's own WX_INFOBAR - a project that takes no edits is the same fact to the person.
  useSyncExternalStore(subscribeProjectLocks, projectLocksGeneration);
  const lockedOpen = !demoProject && isProjectLocked(openUid);
  const demoNotice = lockedOpen ? (
    <ReadOnlyNotice
      message={_(
        'Project locked. Edits stay on this device until the owner unlocks it in the Workspace.',
      )}
    />
  ) : !demoProject ? null : (
    <ReadOnlyNotice message={demoMessage} actionLabel={_('Save a copy')} onAction={saveDemoCopy} />
  );

  // A new version, downloaded and waiting (sw_update.ts). On the launcher nothing is open, so it
  // takes over at once; over an editor it is offered on the editor's WX_INFOBAR strip, ahead of
  // the demo's own message, which comes back when this one is closed. A lazy chunk that will not
  // load means the same - a deploy took this build's files away - so it is offered too.
  const updateReady = useSyncExternalStore(
    subscribeUpdate,
    () => updateWaiting() !== null || buildIsStale(),
  );
  const flushSavesRef = useRef(flushSaves);
  flushSavesRef.current = flushSaves;
  const reloadPage = useCallback(() => {
    flushSavesRef.current();
    window.location.reload();
  }, []);
  useEffect(() => {
    const container = serviceWorkerContainer(navigator);
    watchForInteraction(window);
    watchForStaleBuild(window, container);
    if (container) watchForUpdate(container, reloadPage);
  }, [reloadPage]);
  useEffect(() => {
    if (!updateReady) return;
    const now = shouldApplyUpdateNow({
      onLauncher: view === 'home',
      interacted: userHasInteracted(),
      pageAgeMs: performance.now(),
    });
    if (now) applyUpdate();
  }, [updateReady, view]);
  const [updateClosed, setUpdateClosed] = useState(false);
  const updateNotice =
    updateReady && !updateClosed ? (
      <Infobar
        icon="information"
        message={_('A new version of ZiroEDA is available.')}
        actionLabel={_('Reload Now')}
        onAction={() => reloadOntoNewBuild(reloadPage)}
        closable
        onClose={() => setUpdateClosed(true)}
      />
    ) : null;
  const frameNotice = updateNotice ?? demoNotice;

  /** File > Close Project, for the whole app: the editors drop the project too,
   *  not only the manager's tree. */
  const closeProject = useCallback(() => {
    openProjectFiles(null);
    setOpenUid(null);
    setStartFile(null);
    setDemoRoute(null);
    setView('home');
  }, [openProjectFiles]);
  const closeProjectRef = useRef(closeProject);
  closeProjectRef.current = closeProject;

  const goHome = useCallback(() => {
    flushSaves(); // persist pending edits before the tree/reopen can read them
    setView('home');
  }, [flushSaves]);

  // ---- The window dock (nav/WindowDock.tsx) ----
  /**
   * A dock click. Going to another screen - the project manager, the tiling, or a frame shown
   * alone - slides it in from the side its icon is on, as a desktop slides between workspaces,
   * rather than swapping in place. The browser's view transition snapshots the screen being left,
   * so the frames need not be kept alive to move. Within the tiling on screen it only changes
   * which frame is in front, and moves nothing.
   */
  const showWindow = useCallback(
    (aKind: WindowKind | 'home') => {
      const go = (): void => {
        if (aKind === 'home') {
          goHome();
          return;
        }
        mountFor(aKind);
        setView(aKind);
      };
      const grouped =
        windowLayout.mode === 'single'
          ? []
          : windowLayout.tiles.filter((k) => openWindows.includes(k));
      const screenOf = (v: WindowKind | 'home'): string =>
        v === 'home' ? 'home' : grouped.length >= 2 && isTiled(windowLayout, v) ? 'tiles' : v;
      // The screens in the dock's order: the manager, the tiling, the frames standing alone.
      const screens = [
        'home',
        ...(grouped.length >= 2 ? ['tiles'] : []),
        ...openWindows.filter((k) => !(grouped.length >= 2 && grouped.includes(k))),
      ];
      const from = screens.indexOf(screenOf(view));
      const to = screens.indexOf(screenOf(aKind));
      const still =
        from === to ||
        from < 0 ||
        to < 0 ||
        typeof document.startViewTransition !== 'function' ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (still) {
        go();
        return;
      }
      const root = document.documentElement;
      root.dataset.slide = to > from ? 'left' : 'right';
      const t = document.startViewTransition(() => flushSync(go));
      void t.finished.finally(() => {
        delete root.dataset.slide;
      });
    },
    [goHome, mountFor, windowLayout, openWindows, view],
  );
  /**
   * The dock's x: the frame leaves the dock and the screen, the frames tiled beside it share the
   * tab, and the one in front passes to another open frame (the manager when none is left). Its
   * edits are flushed as on any trip home. The frame stays built, as a warm frame does, so it
   * opens again at once; the two library browsers are destroyed, as their own Close does.
   */
  const closeWindow = useCallback(
    (aKind: WindowKind) => {
      flushSaves();
      const rest = openWindows.filter((k) => k !== aKind);
      const layout = withoutWindow(windowLayout, aKind);
      setOpenWindows(rest);
      setWindowLayout(layout);
      setPickedWindows((p) => p.filter((k) => k !== aKind));
      if (aKind === 'fpviewer') setFpvMounted(false);
      if (aKind === 'symviewer') setSymvMounted(false);
      if (aKind === 'simulator') setSimMounted(false);
      if (aKind === '3d') setPcb3dOpen(false);
      if (view !== aKind) return;
      const next =
        layout.tiles[0] ?? windowLayout.tiles.find((k) => k !== aKind) ?? rest[rest.length - 1];
      if (next) setView(next);
      else setView('home');
    },
    [flushSaves, openWindows, windowLayout, view],
  );
  /** The schematic, closed once the simulator it was asked to close first is gone. */
  const [closeNext, setCloseNext] = useState<WindowKind | null>(null);
  useEffect(() => {
    if (!closeNext || simMounted) return;
    setCloseNext(null);
    closeWindow(closeNext);
  }, [closeNext, simMounted, closeWindow]);
  const onSimulatorFrame = useCallback((aFrame: SIMULATOR_FRAME | null) => {
    simFrameRef.current = aFrame;
  }, []);
  /** `SIMULATOR_FRAME`'s `Destroy()`: the schematic it belongs to is in front again. */
  const closeSimulator = useCallback(() => {
    setSimMounted(false);
    setOpenWindows((o) => o.filter((k) => k !== 'simulator'));
    setWindowLayout((l) => withoutWindow(l, 'simulator'));
    setPickedWindows((p) => p.filter((k) => k !== 'simulator'));
    setView((v) => (v === 'simulator' ? 'schematic' : v));
  }, []);
  closeSimulatorRef.current = closeSimulator;
  /** Close the simulator before its project goes: it may ask about the workbook. */
  const askToSaveChanges = useCallback(
    async (): Promise<boolean> => (await simFrameRef.current?.Close()) ?? true,
    [],
  );
  /**
   * The board editor opening or closing its 3D viewer (View > 3D Viewer, its own Escape and back
   * link). Opened, it is a window of its own: it joins the dock and comes to the front, the whole
   * tab, as a new window opens; the arrange menu adds it to a tiling when the user wants it there.
   */
  const onViewer3DOpenChange = useCallback((aOpen: boolean) => {
    setPcb3dOpen(aOpen);
    if (!aOpen) return;
    setOpenWindows((o) => (o.includes('3d') ? o : [...o, '3d']));
    setView('3d');
  }, []);
  // However it closed - its own Escape, the dock's x, Back to an address without it - the 3D
  // viewer leaves the dock and the tiles, and the board is in front again if it was.
  useEffect(() => {
    if (pcb3dOpen) return;
    setOpenWindows((o) => (o.includes('3d') ? o.filter((k) => k !== '3d') : o));
    setWindowLayout((l) => withoutWindow(l, '3d'));
    setPickedWindows((p) => (p.includes('3d') ? p.filter((k) => k !== '3d') : p));
    setView((v) => (v === '3d' ? 'pcb' : v));
  }, [pcb3dOpen]);
  /** A click on the dock's group: the tiling forward, with its frame last in front in front. */
  const showGroup = useCallback(() => {
    const last = tileFrontRef.current;
    const k = last && windowLayout.tiles.includes(last) ? last : windowLayout.tiles[0];
    if (k) showWindow(k);
  }, [windowLayout, showWindow]);
  /** The arrange menu's "Add to the layout", for the frame in front when it is shown alone. */
  const addToLayout = useCallback(() => {
    if (view !== 'home') setWindowLayout((l) => withWindow(l, view));
  }, [view]);
  const pickWindow = useCallback((aKind: WindowKind) => {
    setPickedWindows((p) => (p.includes(aKind) ? p.filter((k) => k !== aKind) : [...p, aKind]));
  }, []);
  const arrangeWindows = useCallback(
    (aMode: LayoutMode) => {
      const active = view !== 'home' ? view : frontRef.current;
      const layout = arrange(aMode, pickedWindows, active, openWindows);
      setWindowLayout(layout);
      setPickedWindows([]);
      for (const k of layout.tiles) mountFor(k);
      if (layout.mode !== 'single') {
        if (view === 'home' || !layout.tiles.includes(view)) setView(layout.tiles[0]!);
      } else if (view === 'home' && active) setView(active);
    },
    [view, pickedWindows, openWindows, mountFor],
  );
  /** Whether \a aKind is on screen: the frame in front, or one of the tiles beside it. */
  const onScreen = (aKind: WindowKind): boolean => isOnScreen(windowLayout, view, aKind);
  const tiled = isTiled(windowLayout, view);
  // The board editor is live while it or its 3D viewer is on screen: the viewer is its child,
  // drawn from its subtree, and a frozen board editor (Frozen) would never be told to show it.
  const pcbLive = onScreen('pcb') || onScreen('3d');
  const dockOpen = openWindows.length > 0;
  const rects = tiled ? tileRects(windowLayout) : [];
  /**
   * The wrapper a frame is kept in: hidden (frameStyle's reasons), the whole tab, or its tile.
   * A press anywhere in a tile brings that frame to the front, as a click raises a window, so the
   * keyboard (the activeView stamp) follows the frame being worked in.
   */
  const frameSlot = (
    aKind: WindowKind,
  ): HTMLAttributes<HTMLDivElement> & { 'data-window'?: string } => {
    // A press brings forward the frame it lands in: the 3D viewer, though it is drawn inside the
    // board editor's subtree, is a window of its own.
    const raise = (e: ReactPointerEvent): void => {
      const k = aKind === 'pcb' && (e.target as Element).closest('.ze-frame-3d') ? '3d' : aKind;
      if (view !== k) setView(k);
    };
    // The board editor while only its 3D viewer is on screen: hidden, but still the React parent
    // the viewer's presses bubble to (it is portaled to the page, out of this box).
    if (aKind === 'pcb' && !onScreen('pcb') && onScreen('3d'))
      return { style: frameStyle(false), onPointerDownCapture: tiled ? raise : undefined };
    if (!onScreen(aKind)) return { style: frameStyle(false) };
    if (!tiled) return { style: frameStyle(true) };
    const i = windowLayout.tiles.indexOf(aKind);
    return {
      // `first`: the top left tile, the one whose title bar keeps the ZiroEDA home link.
      // `data-window`: the box a dialog of this frame centres on (wx/dialog.tsx).
      'data-window': '',
      className: `ze-tile${view === aKind ? ' front' : ''}${i === 0 ? ' first' : ''}`,
      style: tileBox(rects[i]!),
      onPointerDownCapture: raise,
    };
  };
  // The dock takes the bottom of the tab and tiling makes #root the tiles' frame of reference
  // (nav/window_dock.css); the canvases resize to their new boxes on the resize event.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('ze-windock-open', dockOpen);
    root.classList.toggle('ze-windock-split', tiled);
    window.dispatchEvent(new Event('resize'));
  }, [dockOpen, tiled]);
  // The 3D viewer, portaled to the page (pcbnew_app.tsx), is a window of its own: placed over its
  // tile (an empty box in the tiling, measured) and kept out of sight while the board is in front
  // instead (nav/window_dock.css).
  const threeDTiled = tiled && windowLayout.tiles.includes('3d');
  const threeDBehind = pcb3dOpen && !onScreen('3d');
  const slot3dRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('ze-3d-tiled', threeDTiled);
    root.classList.toggle('ze-3d-behind', threeDBehind);
  }, [threeDTiled, threeDBehind]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new layout is the trigger to measure the slot again; the slot is read through its ref
  useLayoutEffect(() => {
    const el = slot3dRef.current;
    if (!threeDTiled || !el) return;
    const place = (): void => {
      const r = el.getBoundingClientRect();
      const st = document.documentElement.style;
      st.setProperty('--frame3d-left', `${r.left}px`);
      st.setProperty('--frame3d-top', `${r.top}px`);
      st.setProperty('--frame3d-width', `${r.width}px`);
      st.setProperty('--frame3d-height', `${r.height}px`);
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    window.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [threeDTiled, windowLayout]);
  /**
   * The program's KIWAY (`common/kiway.ts`), which frames call through
   * COMMON_CONTROL: an editor is a view here, and home is the project manager.
   */
  const kiway = useMemo<KIWAY>(() => {
    const PLAYER_VIEW: Partial<Record<FRAME_T, typeof view>> = {
      [FRAME_T.FRAME_SCH]: 'schematic',
      [FRAME_T.FRAME_SCH_SYMBOL_EDITOR]: 'symbols',
      [FRAME_T.FRAME_PCB_EDITOR]: 'pcb',
      [FRAME_T.FRAME_FOOTPRINT_EDITOR]: 'footprints',
      [FRAME_T.FRAME_GERBER]: 'gerber',
      [FRAME_T.FRAME_PL_EDITOR]: 'drawingsheet',
      [FRAME_T.FRAME_BM2CMP]: 'image',
      [FRAME_T.FRAME_CALC]: 'calculator',
      [FRAME_T.FRAME_FOOTPRINT_VIEWER]: 'fpviewer',
      [FRAME_T.FRAME_SCH_VIEWER]: 'symviewer',
      [FRAME_T.FRAME_SIMULATOR]: 'simulator',
    };

    return new KIWAY({
      OnKiCadExit: goHome,
      Player: (aFrameType) => {
        const v = PLAYER_VIEW[aFrameType];
        if (!v) return false;
        mountFor(v);
        setView((prev) => {
          if (v === 'fpviewer' && prev !== 'fpviewer') fpvOpenerRef.current = prev;
          if (v === 'symviewer' && prev !== 'symviewer') symvOpenerRef.current = prev;
          return v;
        });
        return true;
      },
      HasProjectManager: () => true,
      ShowProjectManager: goHome,
      // `CreateKiWindow( DIALOG_SCH_LIBRARY_TABLE / DIALOG_PCB_LIBRARY_TABLE /
      // DIALOG_DESIGN_BLOCK_LIBRARY_TABLE )`: the library
      // tables, which COMMON_CONTROL::ShowLibraryTable raises from any frame. Configure Paths
      // is not here (no disk to point a path at).
      CreateKiWindow: (aClassId) => {
        if (aClassId === FRAME_T.DIALOG_SCH_LIBRARY_TABLE) setLibTableDialog('symbol');
        else if (aClassId === FRAME_T.DIALOG_PCB_LIBRARY_TABLE) setLibTableDialog('footprint');
        else if (aClassId === FRAME_T.DIALOG_DESIGN_BLOCK_LIBRARY_TABLE)
          setLibTableDialog('designBlock');
        else return false;

        return true;
      },
      KiFACE: (aFaceId) => (aFaceId === FACE_T.FACE_CVPCB ? cvpcbKiface() : null),
    });
  }, [goHome, mountFor]);
  kiwayRef.current = kiway;
  const showPcb = useCallback(() => {
    setPcbMounted(true);
    setView('pcb');
  }, []);
  /**
   * The schematic's Switch to PCB Editor: `SCH_EDIT_FRAME::OnOpenPcbnew` (sch_edit_frame.cpp:1520)
   * opens the editor on the project's `<name>.kicad_pcb` whether or not it exists, and
   * `PCB_EDIT_FRAME::OpenProjectFiles` (pcbnew/files.cpp:548-555) asks before making it. Ours
   * did nothing at all for a project with no board. Yes: the empty board joins the project
   * under that name. No: the editor still comes up, on its blank board, as KiCad's does
   * (`OnOpenPcbnew` shows the frame after a refused open too).
   */
  const showPcbFromSchematic = useCallback(async () => {
    if (!pcbFile && activeProName) {
      const name = activeProName.replace(/\.kicad_pro$/i, '.kicad_pcb');
      if (await IsOK(wxFormat(_("PCB '%s' does not exist. Do you wish to create it?"), name))) {
        const board = { name, text: EMPTY_PCB };
        setProjectFiles((prev) => (prev ? [...prev, board] : prev));
        if (!demoProject) persistFilesNow([board]);
      }
    }
    showPcb();
  }, [pcbFile, activeProName, demoProject, persistFilesNow, showPcb]);
  const showSchematic = useCallback(() => {
    setSchMounted(true);
    setView('schematic');
  }, []);
  // Edit with Symbol Editor / Edit Library Symbol: the schematic hands the live placement (or
  // its library part) over, and the symbol editor opens it. The edit goes back through
  // `Kiway().Player( FRAME_SCH )->SaveSymbolToSchematic`, frame to frame.
  const [symbolEditorRequest, setSymbolEditorRequest] = useState<SYMBOL_EDITOR_REQUEST | null>(
    null,
  );

  const editSymbolInEditor = useCallback((req: Omit<SYMBOL_EDITOR_REQUEST, 'nonce'>) => {
    setSymMounted(true);
    setView('symbols');
    setSymbolEditorRequest((prev) => ({ ...req, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);

  const showSymbolEditor = useCallback(() => {
    setSymMounted(true);
    setView('symbols');
  }, []);
  const showFootprintEditor = useCallback(() => {
    setFpMounted(true);
    setView('footprints');
  }, []);
  const showCalculator = useCallback(() => {
    setCalcMounted(true);
    setView('calculator');
  }, []);

  // The AI assistant switches editors through the same openers the menus use,
  // and keeps the project's design doc (DESIGN.md beside the .kicad_pro).
  // Read through a ref, so the bridge registered once always calls this
  // render's openers and sees this render's view.
  const aiAppRef = useRef({
    showSchematic,
    showPcb,
    showSymbolEditor,
    showFootprintEditor,
    view,
    projectName,
    persistFilesNow,
    goHome,
  });
  aiAppRef.current = {
    showSchematic,
    showPcb,
    showSymbolEditor,
    showFootprintEditor,
    view,
    projectName,
    persistFilesNow,
    goHome,
  };
  useEffect(
    () =>
      registerAiBridge(
        appBridge({
          open: (editor) => {
            const r = aiAppRef.current;
            ({
              schematic: r.showSchematic,
              pcb: r.showPcb,
              symbol_editor: r.showSymbolEditor,
              footprint_editor: r.showFootprintEditor,
            })[editor]();
          },
          goHome: () => aiAppRef.current.goHome(),
          describe: () =>
            `On screen: ${aiAppRef.current.view}; project: ${aiAppRef.current.projectName || 'none'}.`,
          workspace: () => {
            const files = projectFilesRef.current;
            const pro = files?.find((f) => f.name.endsWith('.kicad_pro'));
            if (!files || !pro)
              return { project: null, onScreen: aiAppRef.current.view, files: [], designDoc: null };
            const doc = files.find((f) => f.name === designDocName(pro.name));
            return {
              project:
                aiAppRef.current.projectName ||
                pro.name.replace(/^.*\//, '').replace(/\.kicad_pro$/, ''),
              onScreen: aiAppRef.current.view,
              files: files.map((f) => f.name),
              designDoc: doc ? doc.text : null,
            };
          },
          writeDesignDoc: (text) => {
            const files = projectFilesRef.current;
            const pro = files?.find((f) => f.name.endsWith('.kicad_pro'));
            if (!files || !pro) throw new Error('no project is open');
            const file = { name: designDocName(pro.name), text };
            // Joins the project like any file an editor saves: the session's
            // list (the home tree shows it) and the project store.
            setProjectFiles((prev) =>
              prev
                ? prev.some((f) => f.name === file.name)
                  ? prev.map((f) => (f.name === file.name ? file : f))
                  : [...prev, file]
                : prev,
            );
            aiAppRef.current.persistFilesNow([file]);
          },
        }),
      ),
    [],
  );

  if (restoring) {
    return (
      <div className="ze-app" style={{ height: 'calc(100vh / var(--ui-zoom, 1))' }}>
        <ProgressDialog title={_('Restore Project')} label={_('Restoring your project...')} />
      </div>
    );
  }

  /**
   * The manager, when it is the view — rendered BESIDE the frames, not instead
   * of them.
   *
   * This used to `return <HomePage />` and never reach the frames below, so
   * going home unmounted every editor, and the "kept mounted once used" the
   * comment on this component promised held only between editors, never across
   * the manager. Every trip home and back therefore rebuilt the frame and
   * re-read the project, with the undo history gone — which is what made a
   * second open slow, and is the thing `raiseOrOpen` above cannot fix from
   * the outside. In KiCad the manager and the editor windows are all open at
   * once; the manager's button raises the one that exists.
   */
  let manager: JSX.Element | null = null;
  if (view === 'home') {
    // Keep the open project visible in the manager tree on return from an editor,
    // including any .kicad_wks saved into it this session (not yet in projectFiles).
    // Overlay flushed edits (liveEdits) so a reopen from the tree sees them, and
    // append any .kicad_wks saved into the project this session.
    const edited = projectFiles
      ? projectFiles.map((f) =>
          liveEdits.current.has(f.name)
            ? { name: f.name, text: liveEdits.current.get(f.name)! }
            : f,
        )
      : null;
    const base = edited ?? (standalonePcb ? [standalonePcb] : null);
    const openFiles =
      base && sessionSheets.length
        ? [...base, ...sessionSheets.filter((s) => !base.some((f) => f.name === s.name))]
        : base;
    shownFiles.current = openFiles;
    manager = (
      <HomePage
        initialFiles={openFiles}
        onProjectShown={setHomeProject}
        activePro={activeProName ?? undefined}
        activeDemo={demoSource}
        onSwitchProject={switchProject}
        projectWrites={projectWrites}
        onShowLibraryTable={(kind, files) => {
          // The tables write into the open project, so the manager's project is the one open.
          // With none, the dialog shows the global table alone.
          if (files) raiseOrOpen(files);
          setLibTableDialog(kind);
        }}
        onCloseProject={closeProject}
        onOpenSchematic={() => {
          openProjectFiles(null);
          setStandalonePcb(null);
          setStartFile(null);
          setSchMounted(true);
          setView('schematic');
        }}
        /* Demo-ness arrives the moment it is known, not when eeschema opens.
           `onOpenProject` still sets it - that path also carries the files -
           but it is no longer the ONLY way in, which is what left every other
           editor thinking a demo was an ordinary project. */
        onDemoStateChange={onDemoStateChange}
        onProjectIdChange={onProjectIdChange}
        /* `/demo/<id>`, applied. Only this frame has the demo list and the
           handler that opens one, so the address is delivered to it. */
        openDemoRequest={demoRequest}
        flushEditors={flushSaves}
        askToSaveChanges={askToSaveChanges}
        // A Git pull (or branch switch) rewrote this project's files in the store: the editors
        // that hold it reload, as KiCad's do from disk - not merely the manager's tree. Without it
        // the open schematic kept its pre-pull sheet and wrote it back over the pull at the next
        // save or tab switch (end-to-end test 11-19, bugs A and B).
        onProjectReloaded={(files) => {
          const cur = projectFilesRef.current;
          if (cur && projectNameOf(cur) === projectNameOf(files)) openProjectFiles(files);
        }}
        onOpenProject={(files, start, demo) => {
          raiseOrOpen(files, start);
          setDemoProject(!!demo);
          setDemoSource(demo ?? null);
          setStandalonePcb(null);
          setStartFile(start ?? null);
          setSchMounted(true);
          setView('schematic');
        }}
        onImportNonKicadBoard={(_board, files, foreign) => {
          // The new project's board, opened as any project board is, and the
          // foreign file mailed to it: `doImport( pcb, FRAME_PCB_EDITOR, type )`.
          raiseOrOpen(files);
          setStandalonePcb(null);
          setImportFileRequest((r) => ({ ...foreign, nonce: (r?.nonce ?? 0) + 1 }));
          setPcbMounted(true);
          setView('pcb');
        }}
        onOpenPcb={(file, files) => {
          if (files) {
            // The OPEN PROJECT's board (`onOpenPcb(pcbFile, picked)`), so
            // whatever the project is - a demo included - it still is. Clearing
            // the flag here is what stopped pcbnew ever showing the read-only
            // strip: demoNotice went null on the way in, so the bar the board
            // editor renders had nothing to render.
            raiseOrOpen(files);
            setStandalonePcb(null);
          } else {
            // A lone .kicad_pcb with no project behind it. Not a demo by
            // definition, whatever was open before.
            setDemoProject(false);
            setDemoSource(null);
            setStandalonePcb(file);
            openProjectFiles(null);
          }
          setPcbMounted(true);
          setView('pcb');
        }}
        onOpenSymbolEditor={(files, startFile) => {
          if (files) {
            // The OPEN PROJECT's symbols. Whatever the project is - a demo
            // included - it still is. Clearing the flag here is what lost
            // [Read Only] the moment a .kicad_sym was opened from the tree,
            // and with it the gate that stops a demo being edited. The board
            // editor had the same bug; the footprint editor never did.
            raiseOrOpen(files);
            setStandalonePcb(null);
          } else {
            // A lone .kicad_sym with no project behind it is not a demo.
            setDemoProject(false);
            setDemoSource(null);
          }
          setSymMounted(true);
          setView('symbols');
          setSymFile(startFile ?? null);
          if (startFile) expressLibEdit('symbols', startFile);
        }}
        onOpenFootprintEditor={(files, startFile) => {
          if (files) {
            raiseOrOpen(files);
            setStandalonePcb(null);
          }
          setFpMounted(true);
          setView('footprints');
          setFpFile(startFile ?? null);
          if (startFile) expressLibEdit('footprints', startFile);
        }}
        onOpenCalculator={() => {
          setCalcMounted(true);
          setView('calculator');
        }}
        onOpenDrawingSheetEditor={(file) => {
          setDsMounted(true);
          setView('drawingsheet');
          if (file)
            setDsRequest((prev) => ({
              name: file.name,
              text: file.text,
              nonce: (prev?.nonce ?? 0) + 1,
            }));
        }}
        onOpenImageConverter={() => {
          setImgMounted(true);
          setView('image');
        }}
        onOpenGerberViewer={(file) => {
          setGbMounted(true);
          setView('gerber');
          if (file)
            setGbRequest((prev) => ({
              name: file.name,
              text: file.text,
              nonce: (prev?.nonce ?? 0) + 1,
            }));
        }}
      />
    );
  }

  return (
    <ProjectSyncProvider projectName={projectName} projectUid={openUid} view={syncView}>
      {manager}
      {view !== 'home' && <SaveIndicator />}
      {(view === 'schematic' || view === 'pcb') && (
        <Suspense fallback={null}>
          <ZiroPartDock />
        </Suspense>
      )}
      {aiEnabled() && <AiDock />}
      {learnEnabled() && (
        <Suspense fallback={null}>
          <LearnGuide
            view={learnView(view)} // In the manager, the project it shows: an editor may still hold an earlier one.
            project={(view === 'home' ? homeProject : projectName || homeProject) || null}
          />
        </Suspense>
      )}
      {dockOpen && (
        <WindowDock
          open={openWindows}
          view={view}
          layout={windowLayout}
          picked={pickedWindows}
          onShow={showWindow}
          onClose={(aKind) => {
            // `SIMULATOR_FRAME::canCloseWindow` may ask about the workbook; its own `Destroy()`
            // then takes the window away.
            if (aKind === 'simulator' && simFrameRef.current) {
              showWindow(aKind);
              void simFrameRef.current.Close();
            } else if (aKind === 'schematic' && simFrameRef.current) {
              // `Kiway().PlayerClose( FRAME_SIMULATOR, false )`: can close the simulator?
              void simFrameRef.current.Close().then((aClosed) => {
                if (aClosed) setCloseNext(aKind);
              });
            } else closeWindow(aKind);
          }}
          onPick={pickWindow}
          onArrange={arrangeWindows}
          onAddToLayout={addToLayout}
          onShowGroup={showGroup}
        />
      )}
      {threeDTiled && (
        <div
          ref={slot3dRef}
          className={`ze-tile ze-tile-slot${view === '3d' ? ' front' : ''}`}
          style={tileBox(rects[windowLayout.tiles.indexOf('3d')]!)}
        />
      )}
      {tiled && (
        <TileDividers
          layout={windowLayout}
          onMove={(i, at) => setWindowLayout((l) => moveDivider(l, i, at))}
        />
      )}
      {schMounted && (
        <div {...frameSlot('schematic')}>
          <Frozen shown={onScreen('schematic')}>
            <Suspense fallback={frameLoading('Schematic Editor')}>
              <SchematicEditor
                onExitToHome={goHome}
                onShowPcb={() => void showPcbFromSchematic()}
                onEditSymbolInEditor={editSymbolInEditor}
                // Tools > Update Schematic from PCB with no board editor running: what an
                // off-screen PCB_EDIT_FRAME answers to MAIL_PCB_GET_NETLIST, read here so the
                // schematic editor never has to know the board model.
                readBoardNetlist={
                  pcbFile
                    ? async () => {
                        try {
                          // Pulled in on use rather than imported at the top of
                          // this file: statically, it put the whole .kicad_pcb
                          // parser into the entry chunk for every visitor,
                          // including the ones who never open a board.
                          const [{ ParseBoard }, { formatPcbNetlist }] = await Promise.all([
                            import('@ziroeda/pcbnew/pcb_io/kicad_sexpr/pcb_io_kicad_sexpr.js'),
                            import('@ziroeda/pcbnew/cross-probing.js'),
                          ]);
                          return formatPcbNetlist(ParseBoard(pcbFile.text));
                        } catch {
                          return null;
                        }
                      }
                    : undefined
                }
                hasBoard={!!pcbFile}
                onShowSymbolEditor={showSymbolEditor}
                onShowFootprintEditor={showFootprintEditor}
                onShowCalculator={showCalculator}
                initialProject={projectFiles}
                initialFile={startFile}
                rootPro={activeBase || undefined}
                onProjectChange={onProjectChange}
                // Whether edits actually reach storage. `onProjectChange` is always
                // passed but no-ops without an open project or without IndexedDB,
                // and the editor cannot see that from its side — so it is told,
                // rather than left to infer that its work is being saved.
                autosaveActive={!!projectFiles && storageAvailable() && !demoProject}
                onPersistFiles={persistFilesNow}
                // Explicit Save only — it records a Local History point, which
                // autosave must not. See saveProjectFiles.
                onSaveFiles={saveProjectFiles}
                onRevert={revertProject}
                onOutputFile={onOutputFile}
                registerAutosaveFlush={registerSchFlush}
                openNonce={openNonce}
                shown={onScreen('schematic')}
                extraSheetFiles={sessionSheets}
                projectName={projectName}
                readOnlyNotice={frameNotice}
                readOnly={!!demoProject}
                kiway={kiway}
              />
            </Suspense>
          </Frozen>
        </div>
      )}
      {pcbMounted && (
        <div {...frameSlot('pcb')}>
          <Frozen shown={pcbLive}>
            <Suspense fallback={frameLoading(_('PCB Editor'))}>
              <PcbEditorMount
                fileName={pcbBasename(boardFile.name)}
                text={boardFile.text}
                onExit={goHome}
                viewer3DOpen={pcb3dOpen}
                onViewer3DOpenChange={onViewer3DOpenChange}
                viewer3DActive={view === '3d'}
                onShowSchematic={hasSchematic ? showSchematic : undefined}
                onShowFootprintEditor={showFootprintEditor}
                onBoardChange={(text: string) => onProjectChange([{ name: boardFile.name, text }])}
                registerAutosaveFlush={registerPcbFlush}
                openNonce={openNonce}
                importFileRequest={importFileRequest}
                shown={pcbLive}
                onSaveBoard={(text: string) => {
                  const name = boardFile.name;
                  setProjectFiles((prev) =>
                    prev ? prev.map((f) => (f.name === name ? { ...f, text } : f)) : prev,
                  );
                  persistFilesNow([{ name, text }]);
                }}
                projectName={projectName}
                projectFiles={projectFiles ?? undefined}
                rootPro={activeBase || undefined}
                onPersistFiles={persistFilesNow}
                onOutputFile={onOutputFile}
                kiway={kiway}
                readOnlyNotice={frameNotice}
                readOnly={!!demoProject}
              />
            </Suspense>
          </Frozen>
        </div>
      )}
      {symMounted && (
        <div {...frameSlot('symbols')}>
          <Frozen shown={onScreen('symbols')}>
            <Suspense fallback={frameLoading(_('Symbol Editor'))}>
              <SymbolEditor
                onExitToHome={goHome}
                projectName={projectName}
                initialProject={projectFiles}
                kiway={kiway}
                request={symbolEditorRequest}
                onWriteProjectFiles={projectFiles ? writeProjectFiles : undefined}
                onOutputFile={onOutputFile}
                /* `SYMBOL_EDIT_FRAME::ShowInfoBarMessages` puts up "Library is
                 read-only.  Changes cannot be saved to this library." with a
                 "Create an editable copy" link. When a demo project is what
                 makes it read-only, the thing to copy is the PROJECT - one
                 editable symbol in a project that still is not saved would be
                 a worse answer than upstream's - so this is the project's own
                 strip, the same call pl_editor makes just above. */
                readOnlyNotice={updateNotice ?? (demoProject || lockedOpen ? demoNotice : null)}
              />
            </Suspense>
          </Frozen>
        </div>
      )}
      {fpMounted && (
        <div {...frameSlot('footprints')}>
          <Frozen shown={onScreen('footprints')}>
            <Suspense fallback={frameLoading(_('Footprint Editor'))}>
              <FootprintEditor
                onExitToHome={goHome}
                initialProject={projectFiles}
                kiway={kiway}
                onWriteProjectFiles={projectFiles ? writeProjectFiles : undefined}
                onMakeProjectFolders={projectFiles ? makeProjectFolders : undefined}
                onOutputFile={onOutputFile}
              />
            </Suspense>
          </Frozen>
        </div>
      )}
      {libTableDialog && (
        // Opened over whichever frame asked, from here, so under no frame's `.ze-app` - and the
        // shell's element rules are all under it: the grid's check boxes were the browser's blue
        // ones. A root of its own, with no box (`.ze-app-detached`).
        <div className="ze-app ze-app-detached">
          <Suspense fallback={null}>
            <LibraryTableHost
              kind={libTableDialog}
              projectFiles={projectFiles ?? null}
              onWrite={writeProjectFiles}
              loadEmptyFolders={loadProjectEmptyFolders}
              onMakeFolders={makeProjectFolders}
              onClose={() => {
                // InvokeEditDesignBlockLibTable's tail: "Trigger a load of any new block
                // libraries" (PreloadDesignBlockLibraries), and the frames that list them told.
                if (libTableDialog === 'designBlock') {
                  PgmOrNull()
                    ?.GetLibraryManager()
                    .Adapter(LIBRARY_TABLE_TYPE.DESIGN_BLOCK)
                    ?.AsyncLoad();
                  kiway.ExpressMail(FRAME_T.FRAME_SCH, MAIL_T.MAIL_RELOAD_LIB, { value: '' });
                  kiway.ExpressMail(FRAME_T.FRAME_PCB_EDITOR, MAIL_T.MAIL_RELOAD_LIB, {
                    value: '',
                  });
                }
                setLibTableDialog(null);
              }}
            />
          </Suspense>
        </div>
      )}
      {calcMounted && (
        <div {...frameSlot('calculator')}>
          <Frozen shown={onScreen('calculator')}>
            <Suspense fallback={frameLoading(_('Calculator Tools'))}>
              <CalculatorTools onExitToHome={goHome} />
            </Suspense>
          </Frozen>
        </div>
      )}
      {dsMounted && (
        <div {...frameSlot('drawingsheet')}>
          <Frozen shown={onScreen('drawingsheet')}>
            <Suspense fallback={frameLoading('Drawing Sheet Editor')}>
              <DrawingSheetEditor
                onExitToHome={goHome}
                kiway={kiway}
                projectName={projectName}
                /* Two cases, because this frame is reachable both ways.
                 WITH a project open, the thing to keep is the project, not the
                 sheet - the editor already saves sheet copies on its own - so
                 it gets the project's own strip and its Save a copy.
                 WITHOUT one, there is nothing to save a copy OF, so it is
                 upstream's bar verbatim: `_( "Layout file is read only." )`
                 after RemoveAllButtons() and AddCloseButton()
                 (pagelayout_editor/files.cpp:276-281) - message in KiCad's
                 words, close button and nothing else. */
                readOnlyNotice={
                  updateNotice ??
                  (lockedOpen ? (
                    demoNotice
                  ) : !demoProject ? null : projectFiles ? (
                    demoNotice
                  ) : (
                    <ReadOnlyNotice message={_('Layout file is read only.')} />
                  ))
                }
                // Always passed: a Save As into `/Templates` needs no open project,
                // and the editor's only other answer was a browser download.
                onSaveToProject={onSaveToProject}
                openRequest={dsRequest}
              />
            </Suspense>
          </Frozen>
        </div>
      )}
      {imgMounted && (
        <div {...frameSlot('image')}>
          <Frozen shown={onScreen('image')}>
            <Suspense fallback={frameLoading(_('Image Converter'))}>
              <ImageConverter onExitToHome={goHome} kiway={kiway} />
            </Suspense>
          </Frozen>
        </div>
      )}
      {fpvMounted && (
        <div {...frameSlot('fpviewer')}>
          <Frozen shown={onScreen('fpviewer')}>
            <Suspense fallback={frameLoading(_('Footprint Viewer'))}>
              <FootprintViewer
                kiway={kiway}
                onExitToHome={goHome}
                // `FOOTPRINT_VIEWER_FRAME::doCloseWindow` destroys the frame,
                // so the next open is a fresh one (and KIWAY hears it close).
                onClose={() => {
                  setFpvMounted(false);
                  setView(fpvOpenerRef.current === 'fpviewer' ? 'home' : fpvOpenerRef.current);
                }}
              />
            </Suspense>
          </Frozen>
        </div>
      )}
      {symvMounted && (
        <div {...frameSlot('symviewer')}>
          <Frozen shown={onScreen('symviewer')}>
            <Suspense fallback={frameLoading(_('Symbol Library Browser'))}>
              <SymbolViewer
                kiway={kiway}
                active={onScreen('symviewer')}
                onExitToHome={goHome}
                // `SYMBOL_VIEWER_FRAME::doCloseWindow` destroys the frame, so the next open is a
                // fresh one (and KIWAY hears it close).
                onClose={() => {
                  setSymvMounted(false);
                  setView(symvOpenerRef.current === 'symviewer' ? 'home' : symvOpenerRef.current);
                }}
              />
            </Suspense>
          </Frozen>
        </div>
      )}
      {simMounted && (
        <div {...frameSlot('simulator')}>
          <Frozen shown={onScreen('simulator')}>
            <Suspense fallback={frameLoading(_('Simulator'))}>
              <Simulator
                kiway={kiway}
                projectName={projectName}
                onFrame={onSimulatorFrame}
                onClose={closeSimulator}
                onExitToHome={goHome}
              />
            </Suspense>
          </Frozen>
        </div>
      )}
      {gbMounted && (
        <div {...frameSlot('gerber')}>
          <Frozen shown={onScreen('gerber')}>
            <Suspense fallback={frameLoading('Gerber Viewer')}>
              <GerberViewer
                onExitToHome={goHome}
                kiway={kiway}
                projectName={projectName}
                openRequest={gbRequest}
              />
            </Suspense>
          </Frozen>
        </div>
      )}
    </ProjectSyncProvider>
  );
}

/** The window in front, as the Learn guide reports it. */
function learnView(view: string): LearnView {
  switch (view) {
    case 'home':
    case 'schematic':
    case 'pcb':
      return view;
    case 'symbols':
      return 'symbol_editor';
    case 'footprints':
      return 'footprint_editor';
    default:
      return 'other';
  }
}
