// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
import { Button } from '@ziroeda/wx/controls.js';
import { registerAiBridge } from '@ziroeda/ai';
import { projectBridge } from '@ziroeda/ai/app_bridge.js';
import { showDoc } from '@ziroeda/ai/doc_viewer.js';
import type { Entry } from '../fs/filesystem.js';
import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { preloadBundle } from '../libraryPreload.js';
import { MenuBar, type Menu } from '@ziroeda/wx/menu_ui.js';
import { HomeLink } from '../ui/HomeLink.js';
import { AccountButton } from '../ui/AccountButton.js';
import { EncryptedIcon } from '../ui/EncryptedIcon.js';
import { URL_GET_INVOLVED } from '@ziroeda/common/tool/common_control.js';

/** The community chat the account menu offers (VITE_COMMUNITY_CHAT_URL); unset, no row. */
const COMMUNITY_CHAT_URL = import.meta.env.VITE_COMMUNITY_CHAT_URL || undefined;
/** The account workspace the account menu opens (VITE_WORKSPACE_URL); unset, no row. */
const WORKSPACE_URL = import.meta.env.VITE_WORKSPACE_URL || undefined;
import { adoptProjectKey, projectKeyFor } from '../cloud/session_keys.js';
import { RecoveryKeyDialog } from '../auth/RecoveryKeyDialog.js';
import { DeleteAccountDialog } from '../auth/DeleteAccountDialog.js';
import { ShareButton } from './ShareButton.js';
import { PRODUCT } from '@ziroeda/common/eda_base_frame_about_titles.js';
import { profilePhotoUrl } from '../auth/profile.js';
import {
  localIdForCloudUid,
  storageAvailable,
  listProjects,
  saveProject,
  loadProject,
  deleteProject,
  touchOpened,
  type ProjectMeta,
} from './projectStore.js';
import {
  chooserPlacesFor,
  projectsOnlyFileSystem,
  recentFileSystem,
} from '../fs/chooser_places.js';
import { useAuth } from '../auth/AuthProvider.js';
import { authEnabled } from '../auth/supabaseClient.js';
import { goToAuth } from '../auth/explore.js';
import {
  GithubOpenCancelled,
  GithubOpenError,
  githubIdFor,
  githubLinkView,
  githubSpecFromId,
  githubSpecFromUrl,
  isGithubId,
  openGithubProject,
} from './github_source.js';
import { SingleChoiceDialog } from '@ziroeda/common/dialogs/dialog_single_choice.js';
import { DisplayErrorMessage, DisplayInfoMessage, IsOK } from '@ziroeda/common/confirm.js';
import { ShowTextEntryModal } from '@ziroeda/common/dialogs/dialog_text_entry.js';
import {
  IMPORT_FORMATS,
  acceptFor,
  importProjectFiles,
  planImport,
  type ImportFormat,
} from './import_project.js';
import type { AuthStep } from '../nav/route.js';
import {
  pullProjectNow,
  syncAllProjects,
  pushProject,
  forgetDamagedProject,
  resolveKeepBoth,
  resolveKeepMine,
} from '../cloud/sync.js';
import type { SyncConflict } from '../cloud/sync.js';
import type { SyncResult } from '../cloud/sync.js';
import { cloudBackend, syncTemplates as syncUserTemplates } from '../cloud/cloudStore.js';
import {
  captureInviteFromUrl,
  openProjectLink,
  pendingInvite,
  pendingProjectLink,
  projectLinkIn,
  redeemPendingInvite,
  type ProjectRole,
} from '../cloud/invites.js';
import { ProgressDialog, nextPaint } from '@ziroeda/common/widgets/wx_progress_reporters.js';
import type { ProgressSnapshot } from '@ziroeda/common/widgets/progress_reporter_snapshot.js';
import {
  loadTemplates,
  createFromTemplate,
  templateSourceFiles,
  renameRel as renameTemplateRel,
  type TemplateMeta,
} from './templates.js';
import {
  deleteUserTemplate,
  duplicateTemplate,
  listUserTemplates,
  userTemplateFiles,
} from './user_templates.js';
import {
  demoAt,
  isListedDemo,
  launchDemoFrame,
  loadDemos,
  openDemo,
  type DemoMeta,
} from './demos.js';
import '@ziroeda/common/widgets/shell.css';
import type { PickedHomeFile } from './files.js';
import {
  EMPTY_PCB,
  copyProjectFiles,
  newProjectFiles,
  newProjectFolderName,
  sanitizeProjectName,
} from './new_project.js';
import {
  buildDirTree,
  deleteTreeEntries,
  isViewableTextFile,
  renameTreeEntry,
  treeIconFor,
  isHiddenFile,
  inArchiveAllowList,
  basename,
  type DirNode,
} from './project_tree.js';

export type { PickedHomeFile } from './files.js';
import { archiveEntries, zipArchive, expandArchive } from './project_archiver.js';
import {
  type Activation,
  activationForFile,
  browserViewableMime,
  projectFileContext,
  runActivation,
} from './file_activation.js';
import { ShowAboutDialog } from '@ziroeda/common/dialog_about/AboutDialog_main.js';
import { ABOUT_TITLES } from '@ziroeda/common/eda_base_frame_about_titles.js';
import { showHotkeyList } from '@ziroeda/common/hotkeys_basic.js';
import { TextViewerDialog } from './dialogs/dialog_text_viewer.js';
import { buildManagerMenus } from './menubar.js';
import { useMenuHotkeys } from '@ziroeda/common/tool/use_menu_hotkeys.js';
import { PreferencesDialog } from '../dialogs/PreferencesDialog.js';
import { settings } from '../prefs/settings.js';
import { useCommonSettings } from '../prefs/useSettings.js';
import { TemplateSelectorDialog } from './dialogs/dialog_template_selector.js';
import { type ChooserPlace, FileChooser } from '../fs/FileChooser.js';
import { listFileSystem } from '../fs/list_fs.js';
import { projectAt, projectStoreFileSystem, setCloudOnlyProjects } from '../fs/project_store_fs.js';
import { type CloudOnlyProject, cloudOnlyProjects } from '../cloud/catalog.js';
import {
  NEW_PROJECT_FOLDER_FILTERS,
  OPEN_PROJECT_FILTERS,
} from '@ziroeda/common/wildcards_and_files_ext.js';
import { normalize as normalizePath, segments } from '../fs/path.js';
import { EllipsizedField } from '@ziroeda/common/widgets/wx_ellipsized_static_text_ui.js';
import { managerTitle, projectStatusText } from './manager_frame.js';
import { type LauncherId, showPlayerRefusal } from './show_player.js';
import { MessageDialogOk } from '@ziroeda/common/dialogs/dialog_message.js';
import { INFO_CAPTION } from '@ziroeda/common/confirm_types.js';
import { KiStatusBar } from '@ziroeda/common/widgets/kistatusbar.js';
import { buttonTooltipFor, tooltipFor } from '@ziroeda/common/widgets/tooltip.js';
import { ProjectTreePane, mgrUrl } from './project_tree_pane.js';
import { type MgrAction, MGR_TOOLS, TILES, tileIcon } from './launcher_tiles.js';
import { learnEnabled, setLearn, useLearn } from '../learn/learn_flag.js';
import { WelcomeBanner } from './WelcomeBanner.js';
import { LocalHistoryPane } from './LocalHistoryPane.js';
import {
  deleteProjectHistory,
  listSnapshots,
  onHistoryChanged,
  recordSnapshot,
  restoreSnapshot,
} from './local_history_store.js';
import { RestoreLocalHistoryDialog } from '@ziroeda/common/dialogs/dialog_restore_local_history.js';
import {
  RESTORE_CAPTION,
  RESTORE_EXTENDED,
  RESTORE_NO_LABEL,
  RESTORE_YES_LABEL,
  restoreConfirmMessage,
  type Snapshot,
} from '@ziroeda/common/local_history.js';
import {
  MessageDialogYesNo,
  MessageDialogYesNoCancel,
} from '@ziroeda/common/dialogs/dialog_message.js';
import { formatSize } from '../fs/format.js';
import { useGithubProject } from '../github/use_github_project.js';

import {
  filesFromFileList,
  walkDirectoryHandle,
  walkDroppedEntries,
  type DirHandle,
  type DropEntry,
  type IngestFile,
  stripCommonFolder,
} from './project_picker.js';
import { projectFileText } from './files.js';
import { isToolingPath, readIngestFiles } from './project_picker.js';
import { deleteStoredProject, renameStoredProject } from './project_actions.js';
import { _ } from '@ziroeda/wx/translation.js';
import { useTranslations } from '@ziroeda/wx/translation_ui.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
const enc = new TextEncoder();

/** One project that would not sync, as reported by `syncAllProjects`. */
type SyncFailure = SyncResult['failures'][number];

// KiCad's own "default" template, seeded into the user template directory as
// `default/` with a lone default.kicad_pro and a meta/info.html. It is imported
// with the rest by tools/templates/import.mjs, so there is no synthetic entry
// here any more - it is a real template like every other one in the list.
const DEFAULT_TEMPLATE_ID = 'default';

/**
 * KiCad-style project manager: open a project folder, see its files in the
 * tree, then launch an editor on it, the same workflow as the desktop app's
 * project window. Until a project is opened, the tree shows open/select/drop
 * hints; bundled demos are under File > Open Demo Project.
 */
export function HomePage({
  onOpenSchematic,
  onOpenProject,
  onProjectShown,
  flushEditors,
  askToSaveChanges = () => Promise.resolve(true),
  onProjectReloaded,
  onOpenPcb,
  onImportNonKicadBoard,
  onOpenSymbolEditor,
  onOpenFootprintEditor,
  onOpenCalculator,
  onOpenDrawingSheetEditor,
  onOpenImageConverter,
  onOpenGerberViewer,
  initialFiles,
  activePro,
  activeDemo,
  onDemoStateChange,
  onProjectIdChange,
  onCloseProject,
  openDemoRequest,
  onSwitchProject,
  onShowLibraryTable,
  projectWrites,
}: {
  onOpenSchematic: () => void;
  /** Every open editor's work into the store, settled once written (App's flushSaves). */
  flushEditors?: () => Promise<void>;
  /**
   * `SCH_EDIT_FRAME::AskToSaveChanges` (files-io.cpp:1711), before another project replaces the
   * open one: false when the user keeps what is open.
   */
  askToSaveChanges?: () => Promise<boolean>;
  /** A project's files changed in the store under the editors (a Git pull): they reload. */
  onProjectReloaded?: (files: PickedHomeFile[]) => void;
  /** The project the manager shows (its name), or null with none: before any editor opens it. */
  onProjectShown?: (name: string | null) => void;
  onOpenProject?: (
    files: PickedHomeFile[],
    startFile?: string,
    /** The demo this came from, when it is one: not saved until copied. */
    demo?: DemoMeta | null,
  ) => void;
  onOpenPcb?: (file: PickedHomeFile, files?: PickedHomeFile[]) => void;
  /**
   * Import Non-KiCad Project's board half: open the new project's board in the
   * board editor and mail it the foreign file to import into it
   * (`IMPORT_PROJ_HELPER::doImport` -> `MAIL_IMPORT_FILE`).
   */
  onImportNonKicadBoard?: (
    board: PickedHomeFile,
    files: PickedHomeFile[],
    foreign: { path: string; bytes: Uint8Array },
  ) => void;
  /** Launch the Symbol Editor (with the open project's libraries, if any).
   *  `startFile` is a `.kicad_sym` to open straight away (KiCad's MAIL_LIB_EDIT). */
  onOpenSymbolEditor?: (files?: PickedHomeFile[], startFile?: string) => void;
  /** Launch the Footprint Editor (with the open project's `.pretty` libraries, if any).
   *  `startFile` is a `.kicad_mod` to open straight away (KiCad's MAIL_FP_EDIT). */
  onOpenFootprintEditor?: (files?: PickedHomeFile[], startFile?: string) => void;
  /** Launch the Calculator Tools (standalone, no project needed). */
  onOpenCalculator?: () => void;
  /** Launch the Drawing Sheet Editor (pl_editor); a standalone tool. */
  onOpenDrawingSheetEditor?: (file?: PickedHomeFile) => void;
  /** Launch the Image Converter (bitmap2cmp); a standalone tool. */
  onOpenImageConverter?: () => void;
  /** Launch the Gerber Viewer (gerbview); a standalone tool.
   *  `file` is a gerber, gerber job or drill file to load straight away -
   *  KICAD_MANAGER_ACTIONS::viewGerbers, which upstream runs with the file. */
  onOpenGerberViewer?: (file?: PickedHomeFile) => void;
  /**
   * Which project is open, as its local key, or null when none is.
   *
   * App holds the FILES of the open project and was never told which project
   * they are -- and an address has to name one. This is the only side that
   * knows. Reported as soon as it is known rather than through each of the
   * launch callbacks, because every one of them opens the same project and
   * saying it four times invites the four to disagree.
   */
  onProjectIdChange?: (localId: string | null) => void;
  /** File > Close Project: the app closes it for every editor, not just the tree. */
  onCloseProject?: () => void;
  /**
   * `/demo/<id>` from the address bar, to open here.
   *
   * The other direction of `onDemoStateChange`, and it has to come this way
   * round: the demo list is fetched in this frame and `openDemoProject` is its
   * handler, so App can name a demo but cannot open one. The nonce is the shape
   * the symbol and footprint editors' open requests use -- leaving and coming
   * back to the same demo is a fresh request, not an unchanged prop.
   *
   * `view` is the frame the address named, and it has to come with the
   * request: a demo's files live in THIS frame and reach the app only when a
   * launcher hands them over, so raising an editor without running one leaves
   * it on the empty board it was warmed with. `/demo/<id>/pcb` opened an
   * untitled read-only board for exactly that reason.
   */
  openDemoRequest?: {
    id: string;
    nonce: number;
    view?: 'schematic' | 'pcb' | 'symbols' | 'footprints';
  } | null;
  /** A project already open in the app: keep it in the tree on return to home. */
  initialFiles?: PickedHomeFile[] | null;
  /** The active project's .kicad_pro (full name) when a folder holds several. */
  activePro?: string;
  /**
   * The demo the app currently has open, if any.
   *
   * This frame is an early return in `App` (`if (view === 'home')`), not a
   * hidden-but-mounted pane like the editors, so it UNMOUNTS on the way into an
   * editor and remounts on the way back with every piece of its state reset.
   * "This project is a demo" cannot live here, then: it was lost the first time
   * the user closed eeschema, and reopening it handed `App` a null demo, which
   * dropped [Read Only] from the title and took the infobar with it.
   */
  activeDemo?: DemoMeta | null;
  /**
   * ...and the same fact travelling back out.
   *
   * `activeDemo` alone is half a channel. Demo-ness is DISCOVERED here - File >
   * Open Demo Project runs in this frame - but every consequence of it lives in
   * `App`: the [Read Only] suffix, the infobar each editor renders, the gate on
   * saving. It used to reach App only through `onOpenProject`, which is the
   * SCHEMATIC launch path, so opening a demo and going straight to any other
   * editor left App believing it had an ordinary project: no strip, nothing
   * marking the edits as unsaveable. Reported as the symbol editor "losing the
   * read-only state", and the board and footprint editors had it too - it was
   * never lost, it was never sent.
   */
  onDemoStateChange?: (demo: DemoMeta | null) => void;
  /** Switch the active project (double-clicking another .kicad_pro in the tree). */
  onSwitchProject?: (proFullName: string) => void;
  /**
   * Preferences > Manage Symbol / Footprint Libraries: COMMON_CONTROL::ShowLibraryTable, which
   * puts the program's library table dialog up over this project (App's LibraryTableHost).
   */
  onShowLibraryTable?: (
    aKind: 'symbol' | 'footprint' | 'designBlock',
    aFiles: PickedHomeFile[] | null,
  ) => void;
  /** Files the program wrote into the open project (App's writeProjectFiles), newest batch. */
  projectWrites?: { files: { name: string; text: string }[]; nonce: number } | null;
}): JSX.Element {
  const { session, signOut, recoveryKeyMnemonic, keyState, deleteAccount } = useAuth();
  const [deletingAccount, setDeletingAccount] = useState(false);
  /** The recovery key, shown again from the account menu; null when closed. */
  const [shownRecoveryKey, setShownRecoveryKey] = useState<string | null>(null);
  // Guest-first: sign-in is offered, never pressed on anyone. Its one way in is the account
  // menu's row; no banner asks a signed-out person to back their work up - they know an account
  // exists. Signing in or up is the full page, in a new tab (#639); this one stays.
  const toAuth = (step: AuthStep): void => goToAuth(step);
  const dirInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  /** File > Import Non-KiCad Project's chooser, and the format it was opened for. */
  const importInputRef = useRef<HTMLInputElement>(null);
  const importFormatRef = useRef<ImportFormat | null>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  // The picked project's files (shown in the tree until the editor is launched).
  const [picked, setPicked] = useState<PickedHomeFile[] | null>(initialFiles ?? null);

  // The tree's file watcher: a file the program wrote into this project joins the tree, or
  // replaces the one of its name, as it lands.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the nonce is the event; the batch rides with it
  useEffect(() => {
    const batch = projectWrites?.files;
    if (!batch?.length) return;

    setPicked((prev) =>
      prev
        ? [
            ...prev.filter((f) => !batch.some((n) => n.name === f.name)),
            ...batch.map((f) => ({ ...f })),
          ]
        : prev,
    );
  }, [projectWrites?.nonce]);

  /**
   * `KICAD_MANAGER_FRAME`'s own preload — `CallAfter` on project open, both
   * faces at once (`kicad/kicad_manager_frame.cpp:540-548`):
   *
   *     schface->PreloadLibraries( &Kiway() );
   *     pcbface->PreloadLibraries( &Kiway() );
   *
   * The editors preload too, but upstream does not wait for one to be opened
   * and neither should this: without it the catalogue arrived only when the
   * user first entered eeschema, so the manager sat there fetching nothing and
   * the first schematic open paid for all of it.
   *
   * Keyed on the project's identity rather than on `picked`, which is a new
   * array on every edit; `ensureBundle` is idempotent, but re-running it per
   * keystroke would still churn the status bar.
   */
  // The project's identity, not its contents: `picked` is a new array on every
  // edit, and re-running the preload per keystroke would churn the status bar.
  const projectKey = useMemo(
    () => picked?.find((f) => f.name.toLowerCase().endsWith('.kicad_pro'))?.name ?? null,
    [picked],
  );
  useEffect(() => {
    if (!projectKey) return;
    void preloadBundle('symbols');
    void preloadBundle('footprints');
  }, [projectKey]);
  /**
   * Whether what is open came from the demo library.
   *
   * A demo is not the user's project: it is not written to the store, so
   * nothing it edits is kept until they save a copy of it, which is how KiCad
   * treats the demos in its read-only stock folder. Reset in `ingest`, the
   * funnel every open goes through, so it cannot survive into the next project
   * opened after a demo.
   */
  const [demoOpen, setDemoOpen] = useState(!!activeDemo);
  /** The open demo's manifest, so saving a copy can complete it. */
  const [demoSource, setDemoSource] = useState<DemoMeta | null>(activeDemo ?? null);
  // One effect rather than a call at each of the three places this state moves,
  // so a fourth cannot forget. On mount it reports back the value it was just
  // given, which React drops as an identical set.
  useEffect(() => {
    onDemoStateChange?.(demoOpen ? demoSource : null);
  }, [demoOpen, demoSource, onDemoStateChange]);
  // Saved projects (IndexedDB), the offline half of cloud persistence.
  const [saved, setSaved] = useState<ProjectMeta[]>([]);
  /**
   * The account's projects not on this device yet (cloud/catalog.ts): listed at once, fetched on
   * open. Shrinks as the background sync brings each one down - `saved` then holds it.
   */
  const [cloudOnly, setCloudOnly] = useState<CloudOnlyProject[]>([]);
  const cloudOnlyHere = useMemo(
    () => cloudOnly.filter((c) => !saved.some((p) => p.id === c.localId)),
    [cloudOnly, saved],
  );
  const cloudOnlyRef = useRef(cloudOnlyHere);
  cloudOnlyRef.current = cloudOnlyHere;
  useEffect(() => setCloudOnlyProjects(cloudOnlyHere), [cloudOnlyHere]);
  /** Open Recent's rows: this device's projects, then the account's others, never opened here. */
  const recentProjects = useMemo<ProjectMeta[]>(
    () => [
      ...saved,
      ...cloudOnlyHere.map((c) => ({
        id: c.localId,
        name: c.name,
        createdAt: c.updatedAt ?? 0,
        updatedAt: c.updatedAt ?? 0,
        fileCount: 0,
        bytes: 0,
      })),
    ],
    [saved, cloudOnlyHere],
  );
  /**
   * Whether `saved` has been read at least once. Before that, an empty list
   * means "not looked yet", not "nothing there" - and the two must be told
   * apart by whoever reads the open project's id off it (below).
   */
  const [savedLoaded, setSavedLoaded] = useState(false);
  // Expanded directory-tree folder paths (collapsed by default, like KiCad).
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // Selected tree row (single click). Double click opens, like KiCad's tree.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const selectPath = (path: string, additive: boolean): void =>
    setSelected((prev) => {
      if (!additive) return new Set([path]);
      const n = new Set(prev);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });
  // Whether the project root node is expanded (its twisty collapses the tree).
  const [rootOpen, setRootOpen] = useState(true);
  /**
   * Whether View > Panels > Local History is checked.
   *
   * Upstream persists it - the pane is an AUI pane and the perspective is
   * saved with the frame - so it is remembered rather than reset on every
   * load. Off by default, as an unopened AUI pane is.
   */
  const [historyShown, setHistoryShown] = useState<boolean>(
    () => settings.kicad.m_ShowHistoryPanel,
  );
  useEffect(() => {
    // `aui.show_history_panel` in kicad.json (KICAD_SETTINGS::m_ShowHistoryPanel).
    if (settings.kicad.m_ShowHistoryPanel === historyShown) return;
    settings.updateKicad((s) => {
      s.m_ShowHistoryPanel = historyShown;
    });
  }, [historyShown]);
  /** The snapshot "Restore Commit" was asked for, while its confirmation is up. */
  const [restoring, setRestoring] = useState<Snapshot | null>(null);
  /** DIALOG_RESTORE_LOCAL_HISTORY, the File-menu route to the same restore. */
  const [restoreListOpen, setRestoreListOpen] = useState(false);
  /** `LoadSnapshots`, kept so the File menu can honour `HistoryExists`. */
  const [history, setHistory] = useState<Snapshot[]>([]);

  // Chrome dialogs: About, read-only text viewer, Preferences.
  const [aboutOpen, setAboutOpen] = useState(false);
  /**
   * `DisplayInfoMessage`'s box (common/confirm.cpp:249-271) — one OK, the
   * information glyph, captioned "Information". What a launcher raises instead
   * of being greyed when there is no project to open in it.
   */
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  /**
   * ShowPlayer's refusal (show_player.ts). Upstream's DisplayInfoMessage has OK alone; here its
   * sentence keeps the two buttons it points at - File > New Project and Open Project - so the
   * way on is one click rather than a menu to find, and the close box dismisses it.
   */
  const [noProjectMessage, setNoProjectMessage] = useState<string | null>(null);
  /**
   * `KICAD_MANAGER_CONTROL::ShowPlayer`: refuse with a message box, or go.
   *
   * One function, because upstream has one — the launcher tile and the Tools
   * menu row are the same `TOOL_ACTION` reaching the same `ShowPlayer`, which
   * is why neither of them is greyed and both raise the same box.
   */
  const runLauncher = (id: LauncherId, launch: () => void): void => {
    const refusal = showPlayerRefusal(id, !!picked);
    if (refusal !== null) {
      setNoProjectMessage(refusal);
      return;
    }
    launch();
  };
  const [textView, setTextView] = useState<PickedHomeFile | null>(null);
  const [prefsOpen, setPrefsOpen] = useState(false);
  // Open Project puts up the file chooser — the same window every other
  // wxFileDialog call site will, over the account's tree rather than a disk.
  const [openPrjOpen, setOpenPrjOpen] = useState(false);
  // One instance for the life of the page: the chooser reloads on every
  // navigation, and a new object each render would restart that reload.
  const accountFs = useMemo(() => projectStoreFileSystem(), []);
  /**
   * The chooser's places sidebar.
   *
   * GTK's is Home / Desktop / Documents / Downloads / Other Locations, which
   * are places on a computer. Ours are the four the account actually has, and
   * three of them are listings rather than folders of the tree — the same split
   * GTK has between Documents and `recent:///`, so they arrive as read-only
   * `listFileSystem`s. Only "Projects" is the real tree, which is why it is the
   * one place a project can be created, renamed or deleted in.
   *
   * The icons are KiCad's own: BITMAPS::recent is what `Open Recent` carries
   * (kicad/menubar.cpp:73), open_project and open_project_demo are
   * KICAD_MANAGER_ACTIONS::openProject and ::openDemoProject
   * (kicad/tools/kicad_manager_actions.cpp:74 and :66), and
   * new_project_from_template is the template action's.
   */
  // The demo and template lists load asynchronously and are state further down.
  // A listing filesystem is built once — rebuilding it would restart the
  // chooser's reload on every render — so it reads the current lists through a
  // ref rather than closing over the value it was built with.
  const demosRef = useRef<readonly DemoMeta[]>([]);
  const templatesRef = useRef<readonly TemplateMeta[]>([]);
  // Recent owns only the order of its top level: its rows *are* the account's
  // projects, at the same paths, so everything below the root is the account's
  // tree and is delegated to it. That is what makes walking into a recent
  // project show its files instead of an empty folder.
  // The same Recent tree every other file dialog gets — it moved to
  // fs/chooser_places.ts when the editors stopped opening a sidebar-less
  // chooser, and one copy of it is the point.
  const recentFs = useMemo(() => recentFileSystem(accountFs), [accountFs]);
  // Every file dialog over the account's tree sees projects and nothing else --
  // Open Existing Project and New Project Folder here, and every editor's Open
  // and Save As through `OpenFileDialog`/`SaveAsDialog`. The shared folders are
  // still in the tree and still in the file manager, which is the window that
  // owns them; see `projectsOnlyFileSystem`.
  const openProjectFs = useMemo(() => projectsOnlyFileSystem(accountFs), [accountFs]);
  // Accepting in a place that browses its own tree cannot go to the account's
  // handler: `/simulation/amplifier_ac/amplifier_ac.kicad_pro` names a demo, and
  // `projectAt` reads the first segment as a project of the store, finds no
  // project called `simulation`, and returns null — the window closed and
  // nothing opened. Upstream has no such split to fall down: OpenDemoProject is
  // `openProject( PATHS::GetStockDemosPath() )`, the same dialog and the same
  // LoadProject as Open Project (kicad_manager_control.cpp:519). So each place
  // carries what accepting inside it means, through a ref for the same reason
  // its filesystem does: the places are built once and must not be rebuilt.
  const openDemoRef = useRef<(id: string) => void>(() => {});
  const openTemplateRef = useRef<(t: TemplateMeta) => void>(() => {});
  /**
   * The four shared rows, with the two the project manager accepts DIFFERENTLY.
   *
   * The rows themselves are the same everywhere — the same sidebar in every
   * dialog is the point. What changes here is what accepting one MEANS: in the
   * project manager a demo or a template is opened as a project, where in an
   * editor's Open the path is just a path to a file. That is the split
   * `ChooserPlace.onAccept` exists for, so the rows are taken as they come and
   * only the handler is attached.
   */
  /**
   * Open Existing Project's rows: the account's projects, and nothing else.
   *
   * Demos and Templates used to be rows here and are not any more — they are
   * served from the CDN, identical for every account and never writable, and
   * upstream does not put them in this window either: demos are reached through
   * `File > Open Demo Project` and templates through the template selector,
   * both separate windows. GTK's own sidebar in this dialog is the COMPUTER's
   * places plus the one shortcut `openProject` adds,
   * `dlg.AddShortcut( PATHS::GetDefaultUserProjectsPath() )`
   * (kicad/tools/kicad_manager_control.cpp:493).
   */
  const chooserPlaces = useMemo<readonly ChooserPlace[]>(
    () => chooserPlacesFor({ mode: 'open' }),
    [],
  );
  /**
   * Open Existing Project's places: the same rows, but double-clicking a project opens it rather
   * than walking into its folder (ChooserPlace.activateOpens). Reported: every project read as a
   * folder you had to enter to find its .kicad_pro, where a project list opens the project you
   * pick. Only this window: an editor's Open looks for a file, and walking in is how it finds one.
   */
  const openProjectPlaces = useMemo<readonly ChooserPlace[]>(
    () => chooserPlaces.map((p) => ({ ...p, activateOpens: true })),
    [chooserPlaces],
  );
  // New Project / New from Template (upstream v10: one template selector).
  const [templates, setTemplates] = useState<TemplateMeta[]>([]);
  // NewProject is two windows upstream: the template selector, then the
  // "New Project Folder" file dialog. `tplStep` is which one is up, and
  // `tplChosen` is what the first one returned - upstream keeps it in
  // `selectedTemplatePath` across the same gap.
  const [tplStep, setTplStep] = useState<'none' | 'template' | 'name'>('none');
  const [tplChosen, setTplChosen] = useState<TemplateMeta | null>(null);
  /** settings->m_RecentTemplates: template ids, newest first. */
  const [recentTemplates, setRecentTemplates] = useState<string[]>(() =>
    settings.kicad.m_RecentTemplates.filter((x): x is string => typeof x === 'string'),
  );
  useEffect(() => {
    // `template.recent_templates` in kicad.json.
    const cur = settings.kicad.m_RecentTemplates;
    if (cur.length === recentTemplates.length && cur.every((id, i) => id === recentTemplates[i]))
      return;
    settings.updateKicad((s) => {
      s.m_RecentTemplates = [...recentTemplates];
    });
  }, [recentTemplates]);
  /**
   * The project names already in use, lowercased.
   *
   * `ingest` reuses an existing record of the same name so that reopening a
   * folder updates it instead of piling up duplicates - which is right for
   * reopening and wrong for creating, where it silently replaced the project
   * that was already there. The selector refuses a taken name rather than
   * letting it reach that path.
   */
  // A project still only in the account counts too: a new one of the same name would meet it
  // the moment it downloads, and the account would hold two.
  const takenProjectNames = useMemo(
    () => new Set([...saved, ...cloudOnlyHere].map((p) => p.name.toLowerCase())),
    [saved, cloudOnlyHere],
  );
  /**
   * BuildTemplateList scans both roots every time, and RefreshTemplateList
   * re-runs it whenever the watcher sees the directories change. Duplicating or
   * deleting is that change here, so the list is rebuilt from both sources.
   */
  const refreshTemplates = useCallback(async (): Promise<void> => {
    const [bundled, mine] = await Promise.all([loadTemplates(), listUserTemplates()]);
    setTemplates([...bundled, ...mine]);
  }, []);
  useEffect(() => {
    void refreshTemplates();
  }, [refreshTemplates]);
  /** onDuplicateTemplate, once its wxTextEntryDialog has a name. */
  const duplicateTpl = async (source: TemplateMeta, newId: string): Promise<void> => {
    await duplicateTemplate(source, newId, async (t) => {
      const files =
        t.source === 'user' ? await userTemplateFiles(t.id) : await templateSourceFiles(t);
      return files.map((f) => ({ name: f.name, bytes: f.bytes! }));
    });
    await refreshTemplates();
  };
  // Bundled demo projects (File > Open Demo Project).
  const [demos, setDemos] = useState<DemoMeta[]>([]);
  useEffect(() => {
    void loadDemos().then(setDemos);
  }, []);
  // Keep the chooser's Demos and Templates places current. They are built once
  // and read these refs, so this is what makes a late-arriving list show up.
  useEffect(() => {
    demosRef.current = demos.filter(isListedDemo);
  }, [demos]);
  useEffect(() => {
    templatesRef.current = templates;
  }, [templates]);
  /**
   * Delete the cloud rows that cannot be recovered.
   *
   * Destructive, so it asks first and names what it is removing. What it deletes
   * is a row whose blobs are absent from storage and whose history holds no
   * intact version: it cannot be downloaded by this or any other client, and
   * keeping it costs the user the same error on every sign-in.
   */
  /**
   * Act on every conflict the pass reported, the way the person asked.
   *
   * One choice for all of them rather than one each: they arise together, from
   * one sync, and asking twice about the same decision is worse than assuming
   * it. Neither branch destroys anything -- `mine` pushes over the cloud,
   * `both` sets this machine's copy aside as its own project first.
   */
  const resolveConflicts = async (
    conflicts: SyncConflict[],
    how: 'mine' | 'both',
  ): Promise<void> => {
    if (!userId) return;
    setSyncState({ done: 0, total: conflicts.length });
    const failures: SyncFailure[] = [];
    for (const [i, c] of conflicts.entries()) {
      try {
        if (how === 'mine') await resolveKeepMine(userId, c.localId);
        else await resolveKeepBoth(userId, c.localId);
      } catch (e) {
        failures.push({
          id: c.localId,
          direction: how === 'mine' ? 'push' : 'pull',
          message: e instanceof Error ? e.message : String(e),
        });
      }
      setSyncState({ done: i + 1, total: conflicts.length });
    }
    refreshSaved();
    if (failures.length > 0) {
      setSyncState({ failures });
      return;
    }
    setSyncState({ healed: 0 });
    setTimeout(() => setSyncState(null), 2500);
  };

  const removeUnrecoverable = async (failures: SyncFailure[]): Promise<void> => {
    const doomed = failures.filter((f) => f.unrecoverable);
    if (doomed.length === 0) return;
    const ok = await IsOK(
      `Remove ${doomed.length} damaged project${doomed.length === 1 ? '' : 's'} from the cloud?\n\n` +
        'Their files are missing from storage and no earlier version is intact, so ' +
        'they cannot be opened on any device. Anything still on this device is left alone.',
    );
    if (!ok) return;
    const failed: string[] = [];
    for (const f of doomed) {
      try {
        // The row only: see `forgetDamagedProject`.
        await forgetDamagedProject(f.id);
      } catch (e) {
        failed.push(f.message);
        console.warn(`Could not remove damaged project ${f.id}:`, e);
      }
    }
    refreshSaved();
    setSyncState(
      failed.length > 0 ? { failures: failures.filter((f) => failed.includes(f.message)) } : null,
    );
  };

  /**
   * `KICAD_MANAGER_FRAME::ImportNonKiCadProject` from the files chosen
   * (home/import_project.ts decides; this does). The project is created
   * (`CreateNewProject`, no stub files) and opened, then each half goes to the
   * editor that imports it, as `IMPORT_PROJ_HELPER::ImportFiles` mails them.
   */
  const importNonKicad = async (aFormat: ImportFormat, aList: readonly File[]): Promise<void> => {
    const picked = await Promise.all(
      aList.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })),
    );
    const desc = IMPORT_FORMATS[aFormat];
    const plan = planImport(aFormat, picked, new Set(saved.map((p) => p.name)));
    if (!plan) {
      DisplayErrorMessage(
        wxFormat(_('None of the files chosen is of the type %s.'), desc.wildcard().label),
        `${desc.title}: choose the project file, together with the files it uses.`,
      );
      return;
    }
    if (plan.missing.length > 0) {
      DisplayErrorMessage(
        wxFormat(
          _('%s names files that were not chosen: %s.'),
          plan.input.name,
          plan.missing.join(', '),
        ),
        'Choose them together with the project file: a browser can only read the files it is given.',
      );
      return;
    }
    const files = importProjectFiles(plan);
    await ingest(
      files.map((f) => ({ name: f.name, bytesOf: async () => f.bytes! })),
      true,
    );
    // The schematic importers are not on this branch yet (eeschema/sch_io);
    // say what was and was not brought in rather than leave the sheet missing
    // without a word.
    if (plan.schematics.length > 0)
      DisplayErrorMessage(
        plan.board
          ? wxFormat(
              _('%s schematics cannot be imported yet, so only the board will be.'),
              desc.menuLabel.replace(/\.\.\.$/, ''),
            )
          : wxFormat(
              _('%s schematics cannot be imported yet.'),
              desc.menuLabel.replace(/\.\.\.$/, ''),
            ),
      );
    const board = files.find((f) => f.name.endsWith('.kicad_pcb'));
    if (plan.board && board)
      onImportNonKicadBoard?.(board, files, { path: plan.board.name, bytes: plan.board.bytes });
  };

  /** A repository with several projects: the chooser, and who is waiting on it. */
  /** The big files of a GitHub project, asked about before any is fetched. */
  const [githubLarge, setGithubLarge] = useState<{
    files: readonly { path: string; size: number }[];
    resolve: (answer: 'all' | 'skip' | null) => void;
  } | null>(null);
  const [githubChoice, setGithubChoice] = useState<{
    projects: readonly string[];
    resolve: (path: string | null) => void;
  } | null>(null);

  const openDemoProject = async (
    id: string,
    view?: 'schematic' | 'pcb' | 'symbols' | 'footprints',
  ): Promise<void> => {
    // A GitHub project is a demo whose id is its path (#640): the same road,
    // fetched from the repository instead of the demo corpus.
    const gh = isGithubId(id) ? githubSpecFromId(id) : null;
    const known = gh ? null : demos.find((x) => x.id === id);
    if (!gh && !known) return;
    if (!(await askToSaveChanges())) return;
    const what = gh ? `${gh.owner}/${gh.repo}` : known!.title;
    const title = gh ? 'Open from GitHub' : 'Download Demo';
    // Demos open as themselves and are not persisted — see the `ingest(…, false)`
    // below and the reason written there. So an opened demo shows up under
    // neither Projects nor Recent, both of which list the account's store;
    // keeping one is Save As. (This comment used to say the opposite — that a
    // demo persists "so it lands in Recent". It never did.) The files stream
    // from the hosted CDN, so show a download gauge while they arrive.
    //
    // The gauge shows a percentage and nothing else. The two paths count
    // different things - a bundle reports bytes, the per-file fallback reports
    // files - and both used to name the file in flight, so the line changed on
    // every one of 89 ticks and the card resized under it. A fraction is the
    // one thing both paths agree on, and the bar already carries it.
    const message = gh ? `Downloading ${what} from GitHub` : `Downloading demo: ${what}`;
    setLoading({ title, label: { message, value: 0 } });
    const progress = (done: number, total: number): void =>
      setLoading({ title, label: { message, value: done / total } });
    let files: PickedHomeFile[];
    let d: DemoMeta;
    try {
      if (gh)
        ({ files, meta: d } = await openGithubProject(
          gh,
          progress,
          undefined,
          (projects) => {
            // The download gauge comes down while the chooser is up - it sat
            // on top and covered the list - and goes back up once one is picked.
            setLoading(null);
            return new Promise((resolve) =>
              setGithubChoice({
                projects,
                resolve: (path) => {
                  if (path) setLoading({ title, label: { message, value: 0 } });
                  resolve(path);
                },
              }),
            );
          },
          (large) => {
            // The same hand-off as the chooser: the gauge comes down while the question is up.
            setLoading(null);
            return new Promise((resolve) =>
              setGithubLarge({
                files: large,
                resolve: (answer) => {
                  if (answer) setLoading({ title, label: { message, value: 0 } });
                  resolve(answer);
                },
              }),
            );
          },
        ));
      else {
        d = known!;
        files = await openDemo(d, progress);
      }
    } catch (e) {
      // A demo is fetched over the network. Without this the throw escaped an
      // async handler and the card simply did nothing when clicked. A GitHub
      // open says why in words (the rate limit and when to retry, no such
      // repository, no project in it): GithubOpenError's message is that.
      if (e instanceof GithubOpenCancelled) return;
      const why = e instanceof Error ? e.message : String(e);
      DisplayErrorMessage(
        e instanceof GithubOpenError
          ? why
          : wxFormat(_('Could not open %s: %s'), gh ? what : 'that demo', why),
      );
      return;
    } finally {
      setLoading(null);
    }
    if (files.length === 0) return;
    // Not persisted: a demo is something to look at and try, not a project in
    // the user's account, and copying every one they open into it (and then up
    // to their cloud storage, 46 MB for the CM5 carrier) is not what opening a
    // demo asks for. Editing still works; saving a copy is what keeps it.
    await ingest(
      files.map((f) => ({ name: f.name, bytesOf: async () => f.bytes! })),
      false,
    );
    setDemoOpen(true);
    // The 3D bodies and the datasheet are not fetched at all. They are 40.7 MB
    // of the CM5 carrier's 46 MB and nothing reads them to show a schematic or
    // a board, so downloading them in the background to look at a demo is the
    // same waste as downloading them up front, just less visible. They are
    // fetched when the user keeps the project, in `saveDemoCopy`.
    setDemoSource(d);
    // Reported now, not left to the effect above: the launcher below raises a
    // frame in this same batch, which unmounts this one before its effects
    // run. App then never learned a demo was open, so every return home
    // downloaded it again and replayed the frame the first address named.
    onDemoStateChange?.(d);

    // The frame the address named, launched over the demo now open. The files
    // are the ones just downloaded, not `picked`: `ingest` has only set that
    // state, and this render still sees the old value.
    if (view) {
      launchDemoFrame(files, d, view, {
        openPcb: (board, all) =>
          board
            ? onOpenPcb?.(board, all)
            : onOpenPcb?.({ name: 'untitled.kicad_pcb', text: EMPTY_PCB }),
        openSchematic: (all, demo) => onOpenProject?.(all, undefined, demo),
        openSymbolEditor: (all) => onOpenSymbolEditor?.(all),
        openFootprintEditor: (all) => onOpenFootprintEditor?.(all),
      });
    }
  };

  /**
   * `/demo/<id>`, opened.
   *
   * Waits for the list, because the manifest is fetched and an address applied
   * before it lands would find nothing -- this is the whole reason the route
   * parsed for a release before it did anything. `demos` is in the deps rather
   * than read once so the arrival of the list is itself what runs this.
   *
   * A demo the corpus does not have leaves the home screen up, the same answer
   * a project this browser does not hold gets. The address keeps saying which
   * demo was asked for, because that is still the truth about the link.
   */
  useEffect(() => {
    const id = openDemoRequest?.id;
    // A GitHub project needs no demo list; a demo waits for it.
    if (!id || (demos.length === 0 && !isGithubId(id))) return;
    if (demoSource?.id === id) return;
    void openDemoProject(id, openDemoRequest?.view);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openDemoRequest?.id, openDemoRequest?.nonce, demos]);
  /**
   * Project-tree pane width (px), draggable like KiCad's wxAUI sash.
   *
   * The first-run width **on screen is 250**, even though the settings file
   * says 200. Measured 2026-08-19 against a fresh `KICAD_CONFIG_HOME`: the pane
   * renders x34..x283 inclusive of its borders — 250 px — while
   * `10.0/kicad.json` holds `"left_frame_width": 200` both on first write and
   * on exit. The settings number never described what is drawn, so matching it
   * (as we did) made our pane visibly narrower than KiCad's.
   *
   * Why they differ: the pane is added with `.MinSize( m_leftWinWidth, -1 )`
   * (the 200 just loaded) and laid out, and only *then*
   *
   *     m_auimgr.Update();
   *     // "Now the actual m_projectTreePane size is set, give it a reasonable min width"
   *     m_auimgr.GetPane( m_projectTreePane ).MinSize( defaultLeftWinWidth, FromDIP( 80 ) );
   *
   * raises the minimum to 250 (kicad_manager_frame.cpp:272-274). The next
   * layout enforces it, so the user sees 250 and every later drag is floored
   * there. KICAD_MANAGER_FRAME opens with
   *
   *     const int defaultLeftWinWidth = FromDIP( 250 );
   *     m_leftWinWidth = defaultLeftWinWidth;   // "Default value"
   *
   * but then calls `LoadSettings( config() )` (line 216) *before* it builds the
   * pane (line 239), and LoadSettings ends `m_leftWinWidth =
   * settings->m_LeftWinWidth` — whose PARAM default is 200
   * (kicad_settings.cpp: `"appearance.left_frame_width", &m_LeftWinWidth, 200`).
   * So the 250 is overwritten before anything reads it, and only survives as the
   * pane's post-layout MinSize. Confirmed against the app: a fresh
   * KICAD_CONFIG_HOME writes `"left_frame_width": 200` on startup and saves the
   * same 200 back on exit.
   *
   * Every later run reads it back:
   *
   *     m_leftWinWidth = settings->m_LeftWinWidth;            // LoadSettings
   *     settings->m_LeftWinWidth = m_projectTreePane->GetSize().x;  // SaveSettings
   *
   * localStorage is this app's KICAD_SETTINGS.
   */
  const [panelWidth, setPanelWidth] = useState(() => {
    // Clamped to the sash's own range, so a hand-edited or stale value can
    // never leave the pane wider than the window or too narrow to hit. 250 is
    // the floor because that is the pane's post-layout MinSize upstream, which
    // is also what a first run renders (the file's own default is 200).
    const saved = settings.kicad.m_LeftWinWidth;
    if (Number.isFinite(saved) && saved >= 250 && saved <= 600) return saved;
    return 250;
  });
  /**
   * Height of the Local History pane, or null for the even split two panes get
   * when they share a dock row. AUI puts a draggable sash between them; this is
   * that sash's state.
   */
  const [historyHeight, setHistoryHeight] = useState<number | null>(null);
  const leftDockRef = useRef<HTMLDivElement>(null);
  const startHistoryResize = (e: React.MouseEvent): void => {
    e.preventDefault();
    const startY = e.clientY;
    const dock = leftDockRef.current;
    const startH = historyHeight ?? (dock ? (dock.clientHeight - 5) / 2 : 300);
    const onMove = (ev: MouseEvent): void => {
      const dockH = dock?.clientHeight ?? 0;
      // Both panes keep a floor, the way a dock refuses to collapse a pane.
      setHistoryHeight(Math.max(60, Math.min(dockH - 80, startH - (ev.clientY - startY))));
    };
    const onUp = (): void => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
    };
    document.body.style.cursor = 'row-resize';
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  // Non-null while opening/saving a project, drives KiCad's "Load Schematic"
  // style progress overlay (message + optional gauge) so the UI doesn't look
  // frozen mid-load.
  /**
   * The manager's WX_PROGRESS_REPORTER. KiCad's manager has none of these jobs
   * (a project there is a folder on disk), so the titles are ours, in the
   * imperative KiCad gives its own — "Load PCB", "Fetch Remote", "Download
   * Package" — and the dialog is the same one every editor puts up.
   */
  const [loading, setLoading] = useState<{
    title: string;
    label: string | ProgressSnapshot;
  } | null>(null);
  // Cloud sync status pill (non-blocking, bottom-right): transfers done/total
  // while projects reconcile on sign-in, then a brief "synced" confirmation.
  const [syncState, setSyncState] = useState<
    | { done: number; total: number }
    | { failures: SyncFailure[] }
    | { healed: number }
    | { conflicts: SyncConflict[] }
    | null
  >(null);
  // What became of a share link the reader followed. Null when they did not
  // follow one, which is nearly always.
  // The project a share link named, held across the reconcile that brings it
  // down. A ref rather than state: nothing renders from it, and a re-render
  // between the join and the open would drop it.
  const openAfterJoin = useRef<string | null>(null);
  /** What a followed link resolved to: the project, and the key it carried. */
  type Joined = { uid: string; key: Uint8Array | null };
  const [joinNotice, setJoinNotice] = useState<
    { kind: 'joined'; role: ProjectRole } | { kind: 'failed'; message: string } | null
  >(null);
  const refreshSaved = (): void => {
    if (storageAvailable())
      void listProjects().then(
        (list) => {
          setSaved(list);
          setSavedLoaded(true);
        },
        // Storage the browser refuses (a private window, site data blocked) or
        // fails inside (Firefox's "Internal error"): the storage probe already
        // puts that in the banner, so the list is simply empty, not an
        // unhandled rejection.
        () => setSavedLoaded(true),
      );
  };
  useEffect(refreshSaved, []);

  // A share link arriving as `?join=<token>`. Read on the first render, before
  // anything can navigate: `signInWithGoogle` redirects to the bare origin, so
  // a token still sitting in the URL when the reader signs in does not come
  // back. See `invites.ts` — this also takes it out of the address bar.
  //
  // Declared BEFORE the sign-in effect below, and that order matters: React
  // runs effects in declaration order, so when somebody who is already signed
  // in follows a link, the token is stashed in the same commit that the sync
  // effect reads it. Moving this after that one would silently lose the invite
  // for exactly the users for whom it should be the smoothest.
  useEffect(() => {
    captureInviteFromUrl();
  }, []);

  // Sign-in (or session restore): redeem any waiting share link, then pull the
  // user's cloud projects into the local store and push any local-only ones up,
  // then refresh the list.
  const userId = session?.user.id;
  // Another account's list must not outlive its sign-out.
  // biome-ignore lint/correctness/useExhaustiveDependencies: userId is the trigger; the setter is stable
  useEffect(() => {
    setCloudOnly([]);
  }, [userId]);
  useEffect(() => {
    if (!userId || !storageAvailable()) return;
    // Not until the account is open: an encrypted row cannot be read or
    // written without its key, and a sync that ran on a locked session would
    // report every project unreadable. `unlocked` is the one state with keys;
    // a build without auth reports `absent` and syncs in the clear.
    if (keyState !== 'unlocked' && keyState !== 'absent') return;
    let cancelled = false;
    // The account's whole list first - names from the rows, no files - so it shows while the
    // reconcile below is still downloading project by project.
    void cloudOnlyProjects(userId)
      .then((list) => {
        if (!cancelled) setCloudOnly(list);
      })
      .catch((e: unknown) => console.warn('Listing the account failed:', e));
    // Redeem first, and do not let a failure stop the sync. A bad link is the
    // reader's problem with that link; it says nothing about the twenty
    // projects they already have, and refusing to sync those because a
    // colleague's invite had expired would be absurd.
    //
    // Awaited rather than run alongside: redeeming is what makes the project
    // visible to this account, so a reconcile that started first would not see
    // it and the user would stare at a list without the project they clicked
    // a link to open.
    // Two ways in, and they are not variations of one thing.
    //
    // `?p=<uid>` is the ordinary one: the project's own address, worth whatever
    // its owner has set link sharing to. Nothing is spent, so following it
    // twice is simply following it twice.
    //
    // `?join=<token>` is an invitation addressed to a person, spent once. It
    // exists for "invite this colleague as an editor" and for links meant to
    // expire — not for everyday sharing, which is why all the stashing and
    // stripping it needs lives in `invites.ts` and nowhere near this path.
    // Somebody following a link is about to watch a manager that says "no
    // project loaded" for as long as the join and the download take, which on
    // a real project is seconds; that reads as the link having failed. The
    // manager's own WX_PROGRESS_REPORTER says what is happening instead, from
    // here until the project is on screen or the notice says why it is not.
    const followingLink =
      !!pendingInvite() || !!pendingProjectLink() || !!projectLinkIn(window.location.href);
    if (followingLink) {
      setLoading({ title: 'Open Project', label: _('Opening the shared project...') });
    }
    const doneFollowing = (): void => {
      if (followingLink && !cancelled) setLoading(null);
    };
    const joining = Promise.all([
      openProjectLink(cloudBackend()),
      redeemPendingInvite(cloudBackend()),
    ])
      .then(([viaLink, viaInvite]) => ({ joined: viaLink ?? viaInvite }))
      .then<Joined | null, Joined | null>(
        ({ joined }) => {
          if (joined && !cancelled) setJoinNotice({ kind: 'joined', role: joined.role });
          // Carried through the reconcile so the project can be opened once it
          // has actually arrived: joining makes it visible, the sync is what
          // brings it down, and opening it before that would find nothing.
          return joined ? { uid: joined.uid, key: joined.key } : null;
        },
        (e: unknown) => {
          // Worth a sentence rather than a console line: the person deliberately
          // followed a link and it did not work. The database answers every kind
          // of refusal with one message, deliberately, so this is all there is.
          if (!cancelled) {
            setJoinNotice({ kind: 'failed', message: e instanceof Error ? e.message : String(e) });
          }
          doneFollowing();
          return null;
        },
      );

    void joining
      .then(async (joined) => {
        // The link carried the project's key in its fragment (P3): wrap it
        // under this account's master key and keep it, so the project opens
        // here from now on without the owner's device ever being online.
        if (joined?.key && joined.uid && userId) {
          const be = cloudBackend();
          if (be) {
            await adoptProjectKey(be, userId, joined.uid, joined.key).catch((e) =>
              console.warn('project key not adopted:', e),
            );
          }
        }
        // Land in the project the link named.
        //
        // Following a link and being shown whatever this account had open last
        // is the whole failure this exists to prevent, and it reads as "some
        // random project opened" -- which is exactly what it is. Awaited after
        // the reconcile below rather than here, because the copy has to exist
        // locally first.
        //
        // Resolved by `uid`, because that is the only handle a link carries: a
        // shared project is filed locally under it, one of the reader's own
        // under the id their browser gave it, and only the store knows which.
        openAfterJoin.current = joined?.uid ?? null;
        return joined;
      })
      .then(() => {
        // Re-checked because the redeem was awaited: the account can have
        // changed, or the page moved on, while it was in flight, and starting a
        // whole reconcile for a session that is no longer current is work
        // nobody asked for. The empty result falls straight through the
        // `cancelled` guard below.
        if (cancelled)
          return { pushed: 0, pulled: 0, healed: 0, conflicts: [], failures: [] } as SyncResult;
        return syncAllProjects(userId, (done, total) => {
          // Refresh the list as projects land so pulled ones appear immediately,
          // not only after the whole reconcile finishes.
          if (!cancelled) {
            setSyncState({ done, total });
            if (done > 0) refreshSaved();
          }
        });
      })
      .then(async (r) => {
        if (cancelled) return;
        refreshSaved();
        // The project the link named, now that the reconcile has actually
        // brought it down. Before the failure branch below on purpose: another
        // project failing to sync is no reason to leave somebody who followed a
        // link staring at whichever project this account had open last.
        const landed = openAfterJoin.current;
        openAfterJoin.current = null;
        if (landed) {
          const local = await localIdForCloudUid(landed);
          if (local && !cancelled) await openStored(local);
        }
        doneFollowing();
        // Templates ride the same account, through the same blob store, but a
        // separate index object (templateSync.ts). Awaited after the projects
        // rather than beside them so a template failure cannot mask a project
        // one, and swallowed: a template that will not sync is worth a console
        // line, not a red banner over the user's projects.
        try {
          const t = await syncUserTemplates(userId);
          if (!cancelled && t.pulled > 0) await refreshTemplates();
        } catch (e) {
          console.warn('Template sync failed:', e);
        }
        // A failure has to stay on screen. The previous version logged to the
        // console and then showed the success tick regardless, so a sync in
        // which every project failed was indistinguishable from a clean one.
        if (r.failures.length > 0) {
          for (const f of r.failures) console.warn(`Cloud ${f.direction} failed:`, f.message);
          setSyncState({ failures: r.failures });
          return;
        }
        // A project that changed on both sides is waiting on a person, so it
        // outranks the success tick and does not fade: nothing has been copied
        // and nothing overwritten, and until it is resolved that project is not
        // syncing at all.
        if (r.conflicts.length > 0) {
          setSyncState({ conflicts: r.conflicts });
          return;
        }
        // `healed` is a repair, not a save: a cloud copy that could not be
        // downloaded by anything has been replaced with this machine's. Worth
        // saying, because the user has been watching those projects fail.
        setSyncState({ healed: r.healed });
        setTimeout(() => {
          if (!cancelled) setSyncState(null);
        }, 2500);
      })
      .catch((e: unknown) => {
        // The reconcile itself could not run (offline, or the project list was
        // unreadable). Individual transfer failures come back in `failures`.
        if (cancelled) return;
        const message = e instanceof Error ? e.message : String(e);
        console.warn('Cloud sync failed:', message);
        setSyncState({ failures: [{ id: '', direction: 'pull', message }] });
        doneFollowing();
      });
    return () => {
      cancelled = true;
      // The dialog must not outlive the effect that put it up: a sign-out or
      // an account change mid-download would otherwise leave it on screen
      // with nothing behind it to take it down.
      if (followingLink) setLoading(null);
    };
    // refreshTemplates is a useCallback with no dependencies of its own, so
    // naming it here is free: the effect still runs once per sign-in.
  }, [userId, refreshTemplates, keyState]);

  // Derive a project name from the .kicad_pro (else the root .kicad_sch, else folder).
  const projectNameOf = (files: PickedHomeFile[]): string => {
    const pro = files.find((f) => /\.kicad_pro$/i.test(f.name));
    const src =
      pro?.name ??
      files.find((f) => /\.kicad_sch$/i.test(f.name))?.name ??
      files[0]?.name ??
      'Project';
    return basename(src).replace(/\.(kicad_pro|kicad_sch|kicad_pcb)$/i, '');
  };

  // Read the contents of *every* picked file, not just the KiCad documents,
  // so the whole project (footprint/symbol libs, net/report/text files, etc.)
  // survives a save, archive, and reopen instead of collapsing to sch+pcb. The
  // storage layer gzips text ~10x, so keeping the libs is cheap. The project is
  // persisted to IndexedDB so it survives a reload with no login.
  const ingest = async (
    files: IngestFile[],
    persist = true,
    templateId?: string,
  ): Promise<string | null> => {
    if (!(await askToSaveChanges())) return null;
    setLoading({ title: _('Load Files'), label: { message: _('Reading files...'), value: 0 } });
    await nextPaint(); // show the overlay before the main thread gets busy
    try {
      // A picked or dropped FOLDER puts its own name on the front of every
      // path, and the project is then named for that same folder - so the
      // files land one level below the project root and Save As, which lists
      // the root, shows a folder and no documents. See `stripCommonFolder`.
      files = stripCommonFolder(files);
      let saved: string | null = null;
      setDemoOpen(false);
      setDemoSource(null);
      const { read, unreadable } = await readIngestFiles(files, (done) =>
        setLoading({
          title: _('Load Files'),
          label: { message: _('Reading files...'), value: done / files.length },
        }),
      );
      const out: PickedHomeFile[] = read.map((f) => ({
        name: f.name,
        text: projectFileText(f.bytes),
        bytes: f.bytes,
      }));
      if (unreadable.length > 0)
        DisplayErrorMessage(
          unreadable.map((u) => wxFormat(_("Error reading '%s': %s"), u.name, u.why)).join('\n'),
          'The browser could not read these files: they were moved or deleted after they were chosen, or they are online-only copies (OneDrive, Google Drive) not on this computer. Make them available offline, then choose them again.',
        );
      if (out.length === 0) return null;
      setPicked(out);
      if (persist && storageAvailable()) {
        try {
          // Persist every file's raw bytes (empty files carry nothing to reopen).
          const withBytes = out.filter((f) => f.bytes && f.bytes.length > 0);
          if (withBytes.length > 0) {
            setLoading({ title: _('Save Project'), label: _('Saving project...') });
            const name = projectNameOf(out);
            // Reuse an existing record of the same name so reopening a folder
            // updates it rather than piling up duplicates.
            const existing = (await listProjects()).find((p) => p.name === name);
            const pid = await saveProject(
              name,
              withBytes.map((f) => ({ name: f.name, bytes: f.bytes! })),
              existing?.id,
              templateId,
            );
            saved = pid;
            refreshSaved();
            // LOCAL_HISTORY::CommitSnapshot, which upstream runs from the same
            // place a save does. Declines by itself when nothing changed, so
            // reopening a folder does not add a row saying nothing happened.
            void recordSnapshot(
              pid,
              withBytes.map((f) => ({ name: f.name, bytes: f.bytes! })),
              'save',
              name,
            );
            // Mirror to the cloud when signed in (best-effort, non-blocking).
            if (userId)
              void pushProject(userId, pid, { onlyIfChanged: true }).catch((e) =>
                console.warn('Cloud push failed:', e),
              );
          }
        } catch {
          /* storage disabled (private mode), the app still works */
        }
      }
      return saved;
    } finally {
      setLoading(null);
    }
  };

  // File > New Project: create a blank project from scratch (the three files
  // KiCad writes, .kicad_pro, root .kicad_sch, .kicad_pcb), show it in the
  // manager tree, and persist it like an opened project. KiCad leaves the new
  // project in the manager; the user then launches an editor from a tile.
  // Signed out or in, a project is made and kept the same way: on this device, and in the account
  // as well once there is one (the sync pushes this device's projects up at sign-in).
  const openNewProjectDialog = (): void => {
    setTplStep('template');
  };

  // Upstream v10 NewProject flow: the template selector creates the project,
  // the built-in "Default" template scaffolds the three blank project files,
  // real templates copy their contents (renamed, like CreateProject).
  const createFromTpl = async (
    template: TemplateMeta,
    rawName: string,
    /**
     * onEditTemplate rather than OK: the project that comes out is bound to the
     * template, so every save is mirrored back into it (see setTemplateSink).
     * Only a user template can be edited - a bundled one is served read-only,
     * which is why upstream's label for those is "Open Template (Read-Only)".
     */
    editing = false,
  ): Promise<void> => {
    const name = sanitizeProjectName(rawName);
    if (!name) return;
    setTplStep('none');
    setExpanded(new Set());
    let files: PickedHomeFile[];
    if (template.id === DEFAULT_TEMPLATE_ID) {
      // The default template ships only a .kicad_pro; CreateNewProject is
      // what fills in the root sheet and the board beside it.
      files = newProjectFiles(name);
    } else if (template.source === 'user') {
      // A stored template's files are already the template's own; the same
      // CreateProject rename applies on the way into a project.
      const stored = await userTemplateFiles(template.id);
      files = stored.map((f) => ({
        ...f,
        name: `${name}/${renameTemplateRel(f.name, template.base, name)}`,
      }));
    } else {
      files = await createFromTemplate(template, name);
    }
    if (files.length === 0) return;
    await ingest(
      files.map((f) => ({ name: f.name, bytesOf: async () => f.bytes! })),
      true,
      editing && template.source === 'user' ? template.id : undefined,
    );
  };

  // The AI assistant's New Project: the same template selector path, by
  // template id. Through a ref, so the once-registered bridge sees this
  // render's templates and names.
  const aiOpenAfter = useRef<{ name: string; resolve: () => void } | null>(null);
  useEffect(() => {
    const wanted = aiOpenAfter.current;
    if (!wanted || !picked || !onOpenProject) return;
    const pro = picked.find((f) => f.name.endsWith('.kicad_pro'));
    if (!pro || basename(pro.name) !== `${wanted.name}.kicad_pro`) return;
    aiOpenAfter.current = null;
    onOpenProject(picked, undefined, null);
    wanted.resolve();
  }, [picked, onOpenProject]);
  const aiProjectRef = useRef({ templates, createFromTpl, takenProjectNames });
  aiProjectRef.current = { templates, createFromTpl, takenProjectNames };
  useEffect(
    () =>
      registerAiBridge(
        projectBridge({
          templates: async () =>
            aiProjectRef.current.templates.map((t) => ({
              id: t.id,
              title: t.title,
              description: t.description,
            })),
          create: async (rawName, templateId) => {
            const {
              templates: list,
              createFromTpl: create,
              takenProjectNames: taken,
            } = aiProjectRef.current;
            const template = list.find((t) => t.id === (templateId ?? DEFAULT_TEMPLATE_ID));
            if (!template) throw new Error(`no template "${templateId}"; see list_templates`);
            const name = sanitizeProjectName(rawName);
            if (!name) throw new Error(`"${rawName}" is not a usable project name`);
            // The selector refuses a taken name; so does this.
            if (taken.has(name.toLowerCase()))
              throw new Error(`a project named "${name}" already exists`);
            // Then open it in the editors, as the Schematic tile does, once
            // the manager has it (`picked`): until then no editor has a project.
            const opened = new Promise<void>((resolve) => {
              aiOpenAfter.current = { name, resolve };
            });
            await create(template, name);
            await Promise.race([opened, new Promise((r) => setTimeout(r, 8000))]);
            return name;
          },
        }),
      ),
    [],
  );

  // The two handlers the chooser's Demos and Templates places call. They are
  // written here rather than into the places themselves because the places are
  // built once, above, and these close over state that changes every render;
  // no dependency list, so the ref always holds this render's closure. Opening
  // a demo is `openDemoProject`, the same thing File > Open Demo Project does,
  // because upstream that menu item and this dialog are one function.
  // Each closes the window first, the way the account tree's onAccept does:
  // accepting dismisses the dialog whichever place it happened in.
  useEffect(() => {
    openDemoRef.current = (id) => {
      setOpenPrjOpen(false);
      void openDemoProject(id);
    };
    openTemplateRef.current = (t) => {
      setOpenPrjOpen(false);
      void createFromTpl(t, t.base || t.id, true);
    };
  });

  // File > Save As: copy the whole project under a new name and persist it.
  const saveAsProject = async (): Promise<void> => {
    if (!picked) return;
    // KICAD_MANAGER_CONTROL::SaveProjectAs asks for the new project's place ("Save Project To");
    // a browser project is named, not placed.
    const name = sanitizeProjectName(
      (await ShowTextEntryModal({
        message: _('Save project as:'),
        caption: _('Save Project To'),
        value: `${projName}-copy`,
      })) ?? '',
    );
    if (!name) return;
    const anyPath = (proFile?.name ?? picked[0]?.name ?? '').replace(/\\/g, '/');
    const firstSeg = anyPath.includes('/') ? `${anyPath.split('/')[0]}/` : '';
    const strip =
      firstSeg && picked.every((f) => f.name.replace(/\\/g, '/').startsWith(firstSeg))
        ? firstSeg
        : '';
    const files = copyProjectFiles(picked, strip, projName, name);
    await ingest(
      files.map((f) => ({ name: f.name, bytesOf: async () => f.bytes ?? enc.encode(f.text) })),
    );
  };

  // Reopen a project straight from IndexedDB, no folder picker needed.
  const openStored = async (
    id: string,
    /**
     * A project-relative path to activate once the project is open - the file
     * manager's "open this file", which lands in the editor that owns it
     * rather than in the manager. Upstream has no equivalent because it has no
     * such window: a file inside a project is reached from the project tree,
     * where activating it is `PROJECT_TREE_ITEM::Activate`. This runs that same
     * switch, on the same file, the moment the project it lives in is loaded.
     */
    activateRel?: string,
  ): Promise<PickedHomeFile[] | null> => {
    /** What was opened, for a caller that reloads the editors from it (a Git pull). */
    let openedFiles: PickedHomeFile[] | null = null;
    if (!(await askToSaveChanges())) return null;
    setLoading({ title: 'Open Project', label: _('Opening project...') });
    await nextPaint();
    /** Whether what failed was fetching it from the account, which leaves nothing in this browser. */
    let fromAccount = false;
    try {
      // Still only in the account: fetch this one now, ahead of the background sync (which
      // waits on this pull rather than repeating it).
      const remote = cloudOnlyRef.current.find((c) => c.localId === id);
      fromAccount = !!(remote && userId);
      if (remote && userId) {
        setLoading({
          title: 'Open Project',
          label: wxFormat(_('Downloading %s from your account...'), remote.name),
        });
        await pullProjectNow(userId, remote);
        fromAccount = false;
        setCloudOnly((prev) => prev.filter((c) => c.localId !== id));
      }
      const loaded = await loadProject(id);
      let opened: PickedHomeFile[] | null = null;
      if (loaded) {
        // A record imported before tooling folders were skipped still lists them; they stay in
        // the record (the bytes are the user's) but are not opened.
        opened = loaded.files
          .filter((f) => !isToolingPath(f.name))
          .map((f) => ({ name: f.name, text: projectFileText(f.bytes), bytes: f.bytes }));
        setPicked(opened);
        openedFiles = opened;
      }
      await touchOpened(id); // resurface in Recent (ordered by last opened)
      refreshSaved();
      if (activateRel && opened) {
        // The stored names carry the project folder as their first segment,
        // the same prefix the tree strips; the chooser's path is relative to
        // it, so this is the file it named.
        const wanted = activateRel.replace(/^\/+/, '');
        const file = opened.find((f) => {
          const rel = f.name.replace(/\\/g, '/');
          return rel === wanted || rel.slice(rel.indexOf('/') + 1) === wanted;
        });
        // The project's own .kicad_pro is the project, not a file in it; it is
        // already open, which is Activate's `id == root` case - nothing to do.
        if (file && !/\.kicad_pro$/i.test(file.name))
          activateFile(file, opened, wanted, `${loaded?.meta.name ?? ''}.kicad_pro`);
      }
    } catch (e) {
      // Without this the throw escaped an async click handler: the overlay
      // cleared, nothing opened, and nothing said why — the user clicks their
      // project, sees a flicker, and is stuck with no way to tell whether they
      // mis-clicked or their work is gone.
      //
      // A corrupt gzip blob, an IndexedDB read that fails, a decode error: all
      // reach here, and all leave the project in place, so retrying or
      // exporting it is still possible. Saying so is the whole fix.
      DisplayErrorMessage(
        `Could not open this project: ${e instanceof Error ? e.message : String(e)}\n\n` +
          (fromAccount
            ? 'It is still in your account — nothing has been deleted. Check the connection and open it again.'
            : 'It is still saved in this browser — nothing has been deleted.'),
      );
    } finally {
      setLoading(null);
    }
    return openedFiles;
  };

  /**
   * Rename a stored project. The store half has been written and tested since
   * the project store landed; nothing ever called it, because there was no way
   * to ask (#421).
   *
   * A trimmed-empty name is a cancel, not a rename to "": a project with no
   * name is unfindable in the list it lives in.
   */
  const renameStored = async (id: string, current: string): Promise<void> => {
    const next = (
      await ShowTextEntryModal({ message: '', caption: _('Rename Project'), value: current })
    )?.trim();
    if (!next || next === current) return;
    // The cloud copy carries the name too: project_actions sends it there.
    await renameStoredProject(id, next, userId ?? null);
    refreshSaved();
  };

  /**
   * Delete a stored project.
   *
   * This used to be a ✕ that appeared on hover over a recent-projects row and
   * deleted on the first click, with the cloud copy going too. In a dialog the
   * user is deliberately browsing, that is one stray click away from losing a
   * board, so it names what it is deleting and where from first.
   */
  const removeStored = async (id: string): Promise<void> => {
    const p = saved.find((x) => x.id === id);
    const where = userId ? 'this browser and your account' : 'this browser';
    if (!(await IsOK(`Delete "${p?.name ?? 'this project'}" from ${where}?`))) return;
    await deleteStoredProject(id, userId ?? null);
    refreshSaved();
  };

  /**
   * The two things the file chooser asks of the window that opened it, for
   * both project dialogs (Open Existing Project, New Project Folder): their
   * rows are the account's projects, so a row's Delete and Rename are a
   * PROJECT's.
   *
   * Deleting is the caller's because the sentence differs: signed in it leaves
   * the account, signed out only this browser. removeStored is what already
   * asks that question. A rename the tree has done still has to reach the
   * manager's list and the cloud copy, which carries the name and would bring
   * the old one back on the next device that syncs — the same two things
   * renameStored does after its own rename.
   */
  const deleteEntry = async (entry: Entry): Promise<void> => {
    // Returned, not fired: the chooser reloads its rows when this settles.
    const p = await projectAt(entry.path);
    if (p) await removeStored(p.id);
  };
  const renamedEntry = (_entry: Entry, path: string): void => {
    void projectAt(path).then((p) => {
      if (!p) return;
      refreshSaved();
      if (userId)
        void pushProject(userId, p.id).catch((err) => console.warn('Cloud rename failed:', err));
    });
  };

  const onPicked = async (list: FileList | null): Promise<void> => {
    if (!list || list.length === 0) return;
    await ingest(filesFromFileList(list));
  };

  // Open Project: KiCad opens the .kicad_pro and pulls in the whole project.
  // A browser cannot read a file's siblings, so the closest equivalent is the
  // directory picker (File System Access API), which grants the project folder
  // in one gesture. Chrome refuses that picker for "system" locations, the
  // Downloads folder, the profile root, Desktop, so anything but a plain user
  // cancel falls back to the classic webkitdirectory input, which has no such
  // blocklist. Multi-file selection and folder drag-and-drop cover the rest.
  const openProjectPicker = async (): Promise<void> => {
    const w = window as unknown as { showDirectoryPicker?: () => Promise<DirHandle> };
    if (w.showDirectoryPicker) {
      try {
        await ingest(await walkDirectoryHandle(await w.showDirectoryPicker()));
        return;
      } catch (e) {
        // AbortError = the user closed the dialog; anything else (blocked
        // folder, SecurityError, unsupported) gets the fallback input.
        if ((e as DOMException)?.name === 'AbortError') return;
      }
    }
    dirInputRef.current?.click();
  };

  // Folder drag-and-drop: walk the dropped directory entries (no blocklist,
  // works for Downloads/Desktop) and ingest every file found.
  const onDropProject = async (e: React.DragEvent): Promise<void> => {
    e.preventDefault();
    // A single dropped .zip routes through Unarchive (upstream accepts zip drops).
    const plain = [...e.dataTransfer.files];
    if (plain.length === 1 && /\.zip$/i.test(plain[0]!.name)) {
      const expanded = expandArchive(new Uint8Array(await plain[0]!.arrayBuffer()));
      if (expanded) {
        await ingest(expanded.map(({ name, data }) => ({ name, bytesOf: async () => data })));
        return;
      }
    }
    const entries = [...e.dataTransfer.items]
      .map((i) => i.webkitGetAsEntry() as unknown as DropEntry | null)
      .filter((x): x is DropEntry => !!x);
    await ingest(await walkDroppedEntries(entries));
  };

  // Archive Project: KiCad zips the whole project folder byte-exact under a
  // folder named for the project (see archive.ts). Here: collect, zip, download.
  const archiveProject = async (): Promise<void> => {
    if (!picked) return;
    const name = projectNameOf(picked);
    const entries = archiveEntries(picked, name);
    if (!entries) return;
    setLoading({ title: _('Archive Project'), label: _('Archiving project...') });
    await nextPaint(); // paint the overlay before zipSync blocks the main thread
    try {
      const blob = new Blob([zipArchive(entries)], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${name}.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setLoading(null);
    }
  };

  // Unarchive Project: expand a .zip in memory and feed its files through the
  // same ingest path as a folder open (so it lands in the tree and persists).
  const onUnarchive = async (list: FileList | null): Promise<void> => {
    const file = list?.[0];
    if (!file) return;
    const expanded = expandArchive(new Uint8Array(await file.arrayBuffer()));
    if (!expanded) return; /* not a valid zip */
    await ingest(expanded.map(({ name, data }) => ({ name, bytesOf: async () => data })));
  };

  const runMgrAction = (action: MgrAction): void => {
    switch (action) {
      case 'open':
        setOpenPrjOpen(true);
        break;
      case 'new':
        openNewProjectDialog();
        break;
      case 'archive':
        void archiveProject();
        break;
      case 'unarchive':
        zipInputRef.current?.click();
        break;
      case 'refresh':
        refreshSaved();
        break;
    }
  };

  // Drag the sash to resize the project-tree pane (clamped like KiCad's panes).
  const startResize = (e: React.MouseEvent): void => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = panelWidth;
    // 250 is the pane's MinSize, applied straight after the first layout:
    //   m_auimgr.GetPane( m_projectTreePane ).MinSize( defaultLeftWinWidth, ... )
    // The same 250 is what a first run renders (measured 2026-08-19 against a
    // fresh KICAD_CONFIG_HOME: pane x34..x283), so the floor and the opening
    // width agree — there is no asymmetry here, contrary to what this comment
    // used to claim.
    let width = startW;
    const onMove = (ev: MouseEvent): void => {
      width = Math.min(600, Math.max(250, startW + ev.clientX - startX));
      setPanelWidth(width);
    };
    const onUp = (): void => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      // KICAD_MANAGER_FRAME::SaveSettings writes the pane's width back on the
      // way out; written on mouse-up rather than every mousemove so a drag is
      // one store write, not a hundred. Not from inside a setPanelWidth
      // updater: React runs those during render, and the store's notify then
      // set state in other components mid-render ("Maximum update depth").
      settings.updateKicad((s) => {
        s.m_LeftWinWidth = width;
      });
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    document.body.style.cursor = 'col-resize';
  };

  // The active .kicad_pro anchors the tree (KiCad's active project); a folder
  // may hold several. Falls back to the first when none is marked active.
  const proFile = useMemo(
    () =>
      picked?.find((f) => f.name === activePro) ??
      picked?.find((f) => /\.kicad_pro$/i.test(f.name)) ??
      null,
    [picked, activePro],
  );

  // The project name drives KiCad's root-file detection (which schematic shows,
  // and the sort weight). Falls back to the root .kicad_sch / first file.
  const projName = useMemo(
    () => (proFile ? projectNameOf([proFile]) : picked ? projectNameOf(picked) : ''),
    [proFile, picked],
  );
  const projLower = projName.toLowerCase();
  /**
   * The stored record the open project is, which is what its history is keyed
   * on.
   *
   * Derived from the name rather than tracked, because that is already how the
   * store identifies a project: `ingest` reuses "an existing record of the same
   * name so reopening a folder updates it rather than piling up duplicates".
   * Anything else here would be a second answer to the same question.
   */
  const openProjectId = useMemo(
    () => (projName ? (saved.find((p) => p.name === projName)?.id ?? null) : null),
    [saved, projName],
  );
  const shownName = picked ? projName : null;
  useEffect(() => {
    onProjectShown?.(shownName);
  }, [onProjectShown, shownName]);

  // Told as soon as it is known, the same shape as `onDemoStateChange`: the
  // address has to name the open project, and this is the only side that knows
  // which one it is.
  useEffect(() => {
    // Not before the list has loaded. This component is mounted only while
    // the manager is the view, so coming back from an editor remounts it with
    // an empty list; reporting null then made the app forget the open
    // project for one render, the address fell to `/`, and came back to
    // `/p/<uid>` once the list arrived - the URL visibly following a state
    // that was momentarily wrong.
    if (!savedLoaded && projName) return;
    onProjectIdChange?.(openProjectId);
  }, [openProjectId, onProjectIdChange, savedLoaded, projName]);

  // `HistoryExists( Prj().GetProjectPath() )`, which the File menu's enable
  // condition asks for on every UI update (kicad/menubar.cpp:108-113). Read the
  // same way the pane reads it, and re-read on the same event, so the menu item
  // and the pane can never disagree about whether there is a history.
  useEffect(() => {
    if (!openProjectId) {
      setHistory([]);
      return;
    }
    let live = true;
    const read = (): void => {
      void listSnapshots(openProjectId).then((rows) => {
        if (live) setHistory(rows);
      });
    };
    read();
    const off = onHistoryChanged((id) => {
      if (id === openProjectId) read();
    });
    return () => {
      live = false;
      off();
    };
  }, [openProjectId]);

  // KiCad's getProjects(dir): the basenames of every .kicad_pro in the folder.
  // A folder may hold several projects (e.g. the ecc83 demo's ecc83-pp and
  // ecc83-pp_v2); the tree shows the root sheet of each, so this set, not just
  // the active project, decides which .kicad_sch are visible (subsheets hide).
  const projectNames = useMemo<ReadonlySet<string>>(
    () =>
      new Set(
        (picked ?? [])
          .filter((f) => /\.kicad_pro$/i.test(f.name))
          .map((f) =>
            basename(f.name)
              .replace(/\.kicad_pro$/i, '')
              .toLowerCase(),
          ),
      ),
    [picked],
  );
  // KiCad's tree root shows the full .kicad_pro filename (m_root = fn.GetFullName()).
  const rootLabel = proFile
    ? basename(proFile.name)
    : projName
      ? `${projName}.kicad_pro`
      : 'Project';

  const launchSchematic = (startFile?: string): void => {
    if (picked && onOpenProject) onOpenProject(picked, startFile, demoOpen ? demoSource : null);
    else onOpenSchematic();
  };

  const pcbFile = useMemo(
    () => picked?.find((f) => /\.kicad_pcb$/i.test(basename(f.name))) ?? null,
    [picked],
  );
  // Like standalone pcbnew: with no project, the PCB Editor opens a new empty
  // board (KiCad's default 2-layer stack with the full tech layer table).
  const launchPcb = (): void => {
    if (!onOpenPcb) return;
    // Carry the whole project so the board editor can jump to the schematic.
    if (pcbFile && picked) onOpenPcb(pcbFile, picked);
    else onOpenPcb({ name: 'untitled.kicad_pcb', text: EMPTY_PCB });
  };

  // The on-disk directory tree, sorted exactly like KiCad's project window
  // (dirs first, root files next, then case-insensitive by name). Footprint/3D
  // libraries stay inside collapsible folders instead of flooding the list.
  const stripPrefix = useMemo<string>(() => {
    if (!picked) return '';
    // The project folder is the .kicad_pro's own directory. Strip it so the
    // tree is flat under the project, robustly, even if some file (e.g. a
    // drawing sheet) doesn't share the prefix (it just shows at the root).
    const pro = proFile?.name.replace(/\\/g, '/');
    if (pro?.includes('/')) return pro.slice(0, pro.lastIndexOf('/') + 1);
    const anyPath = (picked[0]?.name ?? '').replace(/\\/g, '/');
    const firstSeg = anyPath.includes('/') ? `${anyPath.split('/')[0]}/` : '';
    return firstSeg && picked.every((f) => f.name.replace(/\\/g, '/').startsWith(firstSeg))
      ? firstSeg
      : '';
  }, [picked, proFile]);

  const dirRoot = useMemo<DirNode | null>(
    () => (picked ? buildDirTree(picked, stripPrefix, projLower) : null),
    [picked, stripPrefix, projLower],
  );

  // The tree-selected file, when it is a single text document our viewer can show.
  const fileAtPath = (path: string): PickedHomeFile | null =>
    picked?.find((x) => x.name.replace(/\\/g, '/') === stripPrefix + path) ?? null;

  // Download a project file to the browser's local storage (the file manager's
  // "Download…" action). Binary files use their bytes; text files their text.
  /**
   * `PROJECT_TREE_ITEM::Activate`, for one file of one project.
   *
   * The whole of what a double click means lives here, once. The project tree
   * calls it, and so does the file manager once it has the project open - which
   * is what upstream gets for free, because both of those would be the same
   * `Activate` on the same tree item. The branch is chosen by
   * `activationForFile` in `file_activation.ts`; this only says what each
   * branch *does* in this app.
   *
   * `files` is the project the file belongs to, because most of these editors
   * want the project and not only the file - the symbol editor wants its
   * libraries, the board editor wants the schematic to cross-probe to.
   * `treePath` is the project-relative path, which is what the text viewer and
   * the download both look a file up by.
   */
  const activateFile = (
    file: PickedHomeFile,
    files: PickedHomeFile[],
    treePath: string,
    projectFileName = rootLabel,
  ): void => {
    // A Markdown file (the project's DESIGN.md) opens rendered, as a document
    // is read; the tree's right-click menu keeps the plain-text viewer.
    if (/\.md$/i.test(file.name)) {
      showDoc({ title: basename(file.name), text: file.text });
      return;
    }
    runActivation(activationForFile(file.name, projectFileContext(file.name, projectFileName)), {
      loadProject: onSwitchProject ? () => onSwitchProject(file.name) : undefined,
      // One editor for all three schematic branches; see ActivationHandlers. The root sheet is
      // `editSchematic`, which raises the editor on whatever sheet it shows.
      editSchematic: (activation) =>
        launchSchematic(activation.kind === 'editSchematic' ? undefined : basename(file.name)),
      editPcb: onOpenPcb ? () => onOpenPcb(file, files) : undefined,
      editSymbol: onOpenSymbolEditor ? () => onOpenSymbolEditor(files, file.name) : undefined,
      editFootprint: onOpenFootprintEditor
        ? () => onOpenFootprintEditor(files, file.name)
        : undefined,
      editDrawingSheet: onOpenDrawingSheetEditor ? () => onOpenDrawingSheetEditor(file) : undefined,
      viewGerbers: onOpenGerberViewer ? () => onOpenGerberViewer(file) : undefined,
      handOff: (activation) => handOffFile(file, treePath, activation),
    });
  };

  /**
   * The four branches of `Activate` that end in the operating system:
   * `openTextEditor` (which runs `Pgm().GetTextEditor()`), `OpenPDF` (gestfich,
   * the system PDF viewer), `wxLaunchDefaultBrowser` and
   * `wxLaunchDefaultApplication`.
   *
   * None of the four exists in a browser tab - there is no configured editor,
   * no system viewer and no shell to hand a path to. What this build has is a
   * read-only text viewer, which the tree already offers on exactly the four
   * types the `openTextEditor` branch covers (`isViewableTextFile` is
   * txt/md/rpt/net), and the ability to put the bytes in front of the user.
   * So the text branch opens the viewer and the other three download, and
   * neither is described here as being what KiCad does.
   */
  /**
   * The branches `Activate` ends in the operating system with.
   *
   * A browser cannot run `Pgm().GetTextEditor()` or hand a path to gestfich,
   * but it is not helpless either: it IS the PDF viewer, the default browser
   * and the image viewer. So each branch is answered where the browser can
   * answer it - the text viewer for text, a tab for anything renderable - and
   * left alone where it cannot.
   *
   * Nothing downloads from here any more. Double-clicking a .kicad_pcb opens
   * the board; double-clicking a datasheet used to save it to disk, which is
   * not what activating a file means in any editor. The tree's context menu
   * keeps `Download...` for files the browser will not render.
   */
  const handOffFile = (file: PickedHomeFile, _treePath: string, activation: Activation): void => {
    if (activation.kind === 'openTextEditor') {
      setTextView(file);
      return;
    }
    const mime = browserViewableMime(file.name);
    if (!mime) return;
    const blob = file.bytes
      ? new Blob([file.bytes.buffer as ArrayBuffer], { type: mime })
      : new Blob([file.text], { type: mime });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener');
    // NOT revoked here: the new tab has not loaded from it yet, and revoking
    // in the same turn leaves it with a dead URL. The delay is longer than any
    // plausible load and the object dies with the page regardless.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const downloadFileAtPath = (path: string): void => {
    const f = fileAtPath(path);
    if (!f) return;
    const blob = f.bytes
      ? new Blob([f.bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' })
      : new Blob([f.text], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = f.name.split('/').pop() || 'file';
    a.click();
    URL.revokeObjectURL(url);
  };
  const selectedTextFile = useMemo<PickedHomeFile | null>(() => {
    if (!picked || selected.size !== 1) return null;
    const [path] = selected;
    const f = picked.find((x) => x.name.replace(/\\/g, '/') === stripPrefix + path);
    return f && isViewableTextFile(f.name) ? f : null;
  }, [picked, selected, stripPrefix]);

  // Tree file operations (upstream onRenameFile/onDeleteFile): apply the pure
  // list transform, then persist the changed project like any other ingest.
  const applyTreeOp = async (next: PickedHomeFile[] | null): Promise<void> => {
    if (!next) return;
    setSelected(new Set());
    await ingest(
      next.map((f) => ({
        name: f.name,
        bytesOf: async () => f.bytes ?? enc.encode(f.text),
      })),
    );
  };
  // PROJECT_TREE_PANE::onRenameFile: wxTextEntryDialog( msg, _( "Change filename" ), buffer ).
  const renamePath = async (path: string): Promise<void> => {
    const current = path.split('/').pop()!;
    const name = await ShowTextEntryModal({
      message: _("Change filename: '%s'").replace('%s', current),
      caption: _('Change filename'),
      value: current,
    });
    if (!name || !picked) return;
    const next = renameTreeEntry(picked, stripPrefix, path, name);
    if (!next) DisplayErrorMessage('That name is empty or already taken.');
    else void applyTreeOp(next);
  };
  const deletePaths = async (paths: Set<string>): Promise<void> => {
    if (!picked || paths.size === 0) return;
    const what = paths.size === 1 ? `'${[...paths][0]}'` : `${paths.size} items`;
    if (!(await IsOK(`Delete ${what} and their contents?`))) return;
    void applyTreeOp(deleteTreeEntries(picked, stripPrefix, paths));
  };

  const toggleDir = (path: string): void =>
    setExpanded((prev) => {
      const n = new Set(prev);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });

  // Menu bar transcribed from the upstream manager (see home/menubar.ts).
  const clearRecent = async (): Promise<void> => {
    if (
      !(await IsOK(
        'Remove all projects saved in this browser? Cloud copies are kept for signed-in accounts.',
      ))
    )
      return;
    for (const pr of saved) {
      await deleteProject(pr.id);
      await deleteProjectHistory(pr.id);
    }
    refreshSaved();
  };

  const common = useCommonSettings();
  // useCommonSettings re-renders on every settings change, so this one is seen too: closing the banner
  // here, or on another device once the account's copy arrives.
  // Only its close button puts it away for good; an open guide just stands in for it.
  const guideOpen = useLearn().open;
  const welcome = learnEnabled() && !guideOpen && !settings.learn.bannerClosed;
  /**
   * The Version Control submenu's commands and File > Open Project from GitHub...'s own repositories, over
   * GitHub (designer/src/github/). A demo is not the user's project: it has no submenu.
   */
  const github = useGithubProject({
    userId,
    projectId: demoOpen ? null : openProjectId,
    picked,
    projectName: projName,
    enableGit: common.git.enableGit,
    remoteIntervalMinutes: common.git.updatInterval,
    takenNames: takenProjectNames,
    setLoading,
    openStored: async (id) => {
      await openStored(id);
    },
    flushEditors: () => flushEditors?.() ?? Promise.resolve(),
    reloadOpenProject: async (id) => {
      const opened = await openStored(id);
      if (opened) onProjectReloaded?.(opened);
    },
    patchOpenFiles: (writes) =>
      setPicked((prev) =>
        prev
          ? [
              ...prev.filter((f) => !writes.some((w) => w.name === f.name)),
              ...writes.map((w) => ({
                name: w.name,
                text: projectFileText(w.bytes),
                bytes: w.bytes,
              })),
            ]
          : prev,
      ),
    onStoreWritten: (id) => {
      refreshSaved();
      if (userId)
        void pushProject(userId, id, { onlyIfChanged: true }).catch((e) =>
          console.warn('Cloud push failed:', e),
        );
    },
    // File > Open Project from GitHub...'s link (#640): the project read-only, as its `/gh/...`
    // address opens it - a schematic's or a board's link in that editor.
    openGithubLink: (value) => {
      const spec = githubSpecFromUrl(value);
      if (!spec) {
        DisplayErrorMessage(
          wxFormat(_('"%s" is not a link to a GitHub repository.'), value.trim()),
          'Paste the address of the repository from your browser, for example https://github.com/owner/repository',
        );
        return;
      }
      void openDemoProject(githubIdFor(spec), githubLinkView(spec));
    },
  });
  // `ShowChangedLanguage()`: the frame redraws when the language changes.
  useTranslations();
  const menus: Menu[] = buildManagerMenus({
    newProject: openNewProjectDialog,
    openProject: () => setOpenPrjOpen(true),
    selectProjectFiles: () => filesInputRef.current?.click(),
    // The chooser has to open inside the click, so `accept` is set and it is clicked right here.
    importNonKicadProject: (aFormat: ImportFormat) => {
      const input = importInputRef.current;
      if (!input) return;
      importFormatRef.current = aFormat;
      input.accept = acceptFor(aFormat);
      input.click();
    },
    openRecent: (id) => void openStored(id),
    clearRecent: () => void clearRecent(),
    closeProject: () =>
      void askToSaveChanges().then((aGoOn) => {
        if (!aGoOn) return;
        setPicked(null);
        onCloseProject?.();
      }),
    restoreLocalHistory: () => setRestoreListOpen(true),
    hasLocalHistory: history.length > 0,
    saveAs: () => void saveAsProject(),
    archiveProject: () => void archiveProject(),
    unarchiveProject: () => zipInputRef.current?.click(),
    refresh: refreshSaved,
    toggleLocalHistory: () => setHistoryShown((v) => !v),
    localHistoryShown: historyShown,
    openTextViewer: () => setTextView(selectedTextFile),
    // Tools > Schematic Editor and Tools > PCB Editor are the same actions the
    // tiles carry, so they take the same guard. `setupUIConditions` does not
    // list editSchematic or editPCB (kicad_manager_frame.cpp:493-497), so
    // neither row is ever greyed - ours had PCB Editor disabled without a
    // project, which is a condition upstream does not have.
    editSchematic: () => runLauncher('schematic', () => launchSchematic()),
    editSymbols: () => onOpenSymbolEditor?.(picked ?? undefined),
    editPcb: () => runLauncher('pcb', launchPcb),
    editFootprints: () => onOpenFootprintEditor?.(picked ?? undefined),
    openImageConverter: () => onOpenImageConverter?.(),
    openGerberViewer: () => onOpenGerberViewer?.(),
    openCalculator: () => onOpenCalculator?.(),
    openDrawingSheetEditor: () => onOpenDrawingSheetEditor?.(),
    openPreferences: () => setPrefsOpen(true),
    showLibraryTable: (aKind) => onShowLibraryTable?.(aKind, picked ?? null),
    showAbout: () => setAboutOpen(true),
    showHotkeys: showHotkeyList,
    openDemo: (id) => void openDemoProject(id),
    // `if( m_Git.enableGit ) fileMenu->Add( KICAD_MANAGER_ACTIONS::newFromRepository )`.
    openFromGithub: github.openFromGithub,
    hasProject: !!picked,
    hasTextFileSelected: !!selectedTextFile,
    recent: recentProjects,
    // COMMON_SETTINGS: how many rows Open Recent shows, and the checked
    // language row (EDA_BASE_FRAME::AddMenuLanguageList).
    fileHistorySize: common.system.file_history_size,
    language: common.system.language,
    setLanguage: (label) =>
      settings.updateCommon((c) => {
        c.system.language = label;
      }),
    demos: demos.filter(isListedDemo),
  });

  /**
   * The manager's accelerators, which are whatever its menu says they are —
   * now literally, rather than as an aspiration.
   *
   * What stood here was a 40-line `keydown` listener that re-stated every
   * combo `buildManagerMenus` had already written beside a row - and it had
   * already drifted once, which is on the record: Ctrl+G, Ctrl+Y and
   * Shift+Ctrl+S sat in the menu bound to nothing until someone noticed
   * Ctrl+G opening Chrome's find-next. The two rows the menu greys out with
   * no project picked were re-gated here by hand with `picked`, too. The
   * shared dispatcher reads the rows, so `disabled: !h.hasProject` is the
   * gate in one place and there is nothing left to keep in step.
   *
   * It also had no typing guard at all, so Ctrl+O fired while you were naming
   * a project. `menu_hotkeys.ts` has TOOL_DISPATCHER's rule.
   *
   * `preventDefault` here stops our own default; ui/browser_hotkeys.ts stops
   * the *browser's*, for these and for every other combo the app binds. Ctrl+N
   * is the exception that cannot be fixed from a page: it is
   * ACTIONS::newProject and it is also Chrome's new window, and the browser
   * does not yield it. See BROWSER_RESERVED.
   *
   * ACTIONS::listHotKeys is AS_GLOBAL and its Ctrl+F1 is answered once, by
   * HotkeyListHost above the app, as well as by the Help row here.
   */
  useMenuHotkeys(menus, 'home');

  return (
    <div className="ze-app">
      <input
        ref={dirInputRef}
        type="file"
        multiple
        style={{ display: 'none' }}
        // Non-standard but universally supported attribute: pick a whole folder.
        {...{ webkitdirectory: '' }}
        onChange={(e) => {
          void onPicked(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={importInputRef}
        type="file"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          // Copied first: a FileList is live, and clearing the value (so the
          // same file can be chosen again) empties it.
          const list = e.target.files ? [...e.target.files] : [];
          const format = importFormatRef.current;
          e.target.value = '';
          if (list.length > 0 && format) void importNonKicad(format, list);
        }}
      />
      <input
        ref={filesInputRef}
        type="file"
        multiple
        accept=".kicad_pro,.kicad_sch,.kicad_pcb,.kicad_dru,.kicad_prl,.kicad_wks,.kicad_sym,.md,.txt"
        style={{ display: 'none' }}
        onChange={(e) => {
          void onPicked(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={zipInputRef}
        type="file"
        accept=".zip"
        style={{ display: 'none' }}
        onChange={(e) => {
          void onUnarchive(e.target.files);
          e.target.value = '';
        }}
      />

      <MenuBar
        menus={menus}
        // The manager is home, so the mark is a label and not a way back: the
        // same component every launcher puts here, minus the click.
        leftSlot={<HomeLink />}
        // KICAD_MANAGER_FRAME's own title, whose no-project half is
        // "[no project loaded]" - see manager_frame.ts. The app name stands in
        // for "KiCad " + GetMajorMinorVersion(); everything else is upstream's.
        // A demo is this app's read-only project: its edits are never saved, so
        // it is the state Prj().IsReadOnly() reports and it carries the same
        // "[Read Only]" suffix. (Upstream's own source for that flag is a
        // LOCKFILE on the project directory, which a browser has no equivalent
        // of - "you cannot save to this" is the part that survives.)
        title={managerTitle(picked ? projName : null, PRODUCT, demoOpen)}
        // Share, then the account: top right, where a web app keeps the person signed in (the
        // user's call, 12-22; it was the foot of the left bar). An account is optional, so it
        // is the same button signed in or out - never a separate sign-in prompt.
        titleRight={
          <>
            {session && openProjectId && (
              <ShareButton projectId={openProjectId} projectName={projName || 'this project'} />
            )}
            {session ? (
              <AccountButton
                email={session.user.email ?? ''}
                photoUrl={profilePhotoUrl(session.user.user_metadata)}
                onSignOut={() => void signOut()}
                onRecoveryKey={() => {
                  void recoveryKeyMnemonic().then((words) => {
                    if (words) setShownRecoveryKey(words);
                  });
                }}
                onDeleteAccount={() => setDeletingAccount(true)}
                chatUrl={COMMUNITY_CHAT_URL}
                sourceUrl={URL_GET_INVOLVED}
                workspaceUrl={WORKSPACE_URL}
              />
            ) : (
              <AccountButton
                email={null}
                // A build without accounts (a self-hosted one, say) has nothing to sign in to.
                onSignIn={authEnabled ? () => toAuth('signin') : undefined}
                chatUrl={COMMUNITY_CHAT_URL}
                sourceUrl={URL_GET_INVOLVED}
                workspaceUrl={WORKSPACE_URL}
              />
            )}
          </>
        }
      />

      <div
        className="ze-home-body"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          // Always: an explorer's drop must not fall through to the browser,
          // which would navigate away to the dropped file.
          e.preventDefault();
          void onDropProject(e);
        }}
      >
        {/* far-left vertical toolbar */}
        <div className="ze-mgrbar">
          {MGR_TOOLS.map((t, i) =>
            t === 'sep' ? (
              <span key={`s${i}`} className="sep" />
            ) : (
              <button
                type="button"
                key={t.icon}
                data-guide={`manager-${t.action}`}
                data-tip={buttonTooltipFor(t.name, t.hotkey, t.tip)}
                aria-label={_(t.name)}
                disabled={(t.action === 'archive' || t.action === 'refresh') && !picked}
                onClick={() => runMgrAction(t.action)}
              >
                <img src={mgrUrl(t.icon)} alt="" />
              </button>
            ),
          )}
        </div>
        {/* The account's dialogs: the frame's, not the bar's - inside the bar, its icon-button
            rule (.ze-mgrbar button) took their buttons' frames and widths. */}
        {shownRecoveryKey && (
          <RecoveryKeyDialog words={shownRecoveryKey} onClose={() => setShownRecoveryKey(null)} />
        )}
        {deletingAccount && session && (
          <DeleteAccountDialog
            email={session.user.email ?? ''}
            onClose={() => setDeletingAccount(false)}
            onDelete={deleteAccount}
          />
        )}

        {/* The left dock. Upstream puts BOTH panes in it, same direction, same
            layer, same row:

              AddPane( m_projectTreePane, EDA_PANE()...Left().Layer( 1 ) )
              AddPane( m_historyPane,     EDA_PANE()...Left().Layer( 1 ).Position( 1 ) )

            (kicad_manager_frame.cpp:236-245). Panes sharing a row in a left dock
            stack vertically in Position order, so Local History sits *below*
            Project Files and shares its width — it is not a second column. Ours
            used to be a horizontal sibling rendered before the tree, which put
            it on the wrong side and the wrong axis. */}
        <div className="ze-leftdock" ref={leftDockRef} style={{ width: panelWidth }}>
          <ProjectTreePane
            picked={picked}
            dirRoot={dirRoot}
            rootLabel={rootLabel}
            projectNames={projectNames}
            // A project opened from GitHub is in a Git repository (#640).
            showAllSchematics={(!!demoSource && isGithubId(demoSource.id)) || !!github.link}
            versionControl={github.versionControl}
            onVersionControl={github.onVersionControl}
            gitBranch={common.git.enableGit ? github.link?.branch : null}
            gitStatus={github.gitStatus}
            width={panelWidth}
            expanded={expanded}
            onToggleDir={toggleDir}
            selected={selected}
            onSelect={selectPath}
            onRenamePath={renamePath}
            onDeletePaths={deletePaths}
            onViewTextPath={(path) => setTextView(fileAtPath(path))}
            onDownloadPath={(path) => downloadFileAtPath(path)}
            onDownloadProject={() => void archiveProject()}
            rootOpen={rootOpen}
            onToggleRoot={() => setRootOpen((o) => !o)}
            onActivate={(node) => {
              if (!node.file) return;
              activateFile(node.file, picked ?? [], node.path);
            }}
          />
          {/* Position( 1 ): second in the same dock row, so it sits under the
              tree. `.Hide()` at construction and shown only when the setting
              says so, which is what `historyShown` carries here. */}
          {historyShown && (
            <>
              <div
                className="ze-hsplitter"
                onMouseDown={startHistoryResize}
                title={_('Drag to resize')}
              />
              <LocalHistoryPane
                projectId={openProjectId}
                onRestore={setRestoring}
                onClose={() => setHistoryShown(false)}
                height={historyHeight}
              />
            </>
          )}
        </div>

        {/* draggable sash between the tree and the launchers (KiCad's wxAUI pane) */}
        <div className="ze-splitter" onMouseDown={startResize} title={_('Drag to resize')} />

        {/* launcher tiles (fixed) with the Recent Projects list scrolling below */}
        <div className="ze-home-center">
          {/* ZiroEDA only: the one line that offers a first board, until closed (WelcomeBanner.tsx).
          Over the centre pane only, beside the toolbar and the file tree, where the editors' own
          WX_INFOBAR sits; it moves the launchers down and covers nothing. */}
          {welcome && (
            <WelcomeBanner
              onStart={() => setLearn({ open: true, path: 'project' })}
              onClose={() =>
                settings.updateLearn((s) => {
                  s.bannerClosed = true;
                })
              }
            />
          )}
          <div className="ze-launchers">
            <div className="ze-tiles">
              {TILES.map((t) => {
                // Every tile is lit, always. `addLauncher`'s `enabled` defaults to
                // true and only the plugin manager is ever passed otherwise
                // (panel_kicad_launcher.cpp:104, 171-174), so what a launcher does
                // without a project is refuse - see show_player.ts - not go grey.
                const tip = tooltipFor(t.tip, t.hotkey);
                const launch =
                  t.id === 'pcb'
                    ? launchPcb
                    : t.id === 'symbols'
                      ? (): void => onOpenSymbolEditor?.(picked ?? undefined)
                      : t.id === 'footprints'
                        ? (): void => onOpenFootprintEditor?.(picked ?? undefined)
                        : t.id === 'calculator'
                          ? (): void => onOpenCalculator?.()
                          : t.id === 'drawingsheet'
                            ? (): void => onOpenDrawingSheetEditor?.()
                            : t.id === 'image'
                              ? (): void => onOpenImageConverter?.()
                              : t.id === 'gerber'
                                ? (): void => onOpenGerberViewer?.()
                                : (): void => launchSchematic();
                return (
                  <button
                    type="button"
                    key={t.id}
                    className="ze-launcher"
                    data-guide={`launcher-${t.id}`}
                    // The guard runs when the button is pressed, rather than
                    // deciding whether it can be pressed.
                    onClick={() => runLauncher(t.id as LauncherId, launch)}
                  >
                    {/* CreateLaunchers gives the tooltip to the button and to the
                      title label, and to neither the help line nor the row:
                        btn->SetToolTip( aAction.GetTooltip() );
                        label->SetToolTip( aAction.GetTooltip() );
                      That matters for placement as much as for coverage - the
                      box is centred under whatever carries it, so hanging it
                      off the whole 760px row put it half a screen from the
                      icon the pointer was actually on. */}
                    <span className="ico" data-tip={tip}>
                      {tileIcon(t.id)}
                    </span>
                    <span className="txt">
                      <span className="name" data-tip={tip}>
                        {_(t.name)}
                      </span>
                      <span className="desc">{_(t.desc)}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* KICAD_MANAGER_FRAME is an EDA_BASE_FRAME, not a draw frame: it calls
          CreateStatusBar( 2 ) (kicad/kicad_manager_frame.cpp:176) and gets its
          own two panes rather than EDA_DRAW_FRAME's eight, so it uses
          KiStatusBar's children form for the same bar chrome. */}
      <KiStatusBar>
        {/* KICAD_MANAGER_FRAME::PrintPrjInfo formats _( "Project: %s" ) with the
            project's full name and hands it to SetEllipsedTextField, which
            middle-ellipsizes it to the field. */}
        <EllipsizedField
          // PrintPrjInfo formats Prj().GetProjectFullName() - the whole path
          // to the .kicad_pro - and CloseProject clears the field rather than
          // writing a "no project" line, because KiCad has no such string.
          // The account's tree is the only filesystem here, so the full path
          // is the path in it: the same one the file chooser shows.
          // `showGitFeedback`: a Git command's outcome holds field 0 for eight seconds, then
          // PrintPrjInfo puts the project back.
          text={github.feedback ?? projectStatusText(picked && proFile ? `/${proFile.name}` : null)}
        />
        {/* KiCad's manager status bar has the project field and, on Windows
            only, a file-watcher one — there is no storage field, and this held
            a second one reading "Saved in browser · cloud sync on".
            `ui/SaveIndicator` is what says where the user's work is now, and it
            names that very string as the thing it replaced: a line that claims
            "saved" unconditionally is furniture, and it stayed reassuring while
            an hour of edits sat on one machine. It is quiet in the steady state
            and loud when a write fails, so nothing is lost by dropping this. */}
        <EncryptedIcon />
      </KiStatusBar>

      {openPrjOpen && (
        <FileChooser
          fs={openProjectFs}
          mode="open"
          title={_('Open Existing Project')}
          accept="Open"
          places={openProjectPlaces}
          // Recent is listed first but Open Project opens on the account's own
          // tree, the way upstream opens on defaultDir with Home lit.
          initialPlace="projects"
          // `AllProjectFilesWildcard | ProjectFileWildcard |
          // LegacyProjectFileWildcard` and NOTHING else
          // (kicad/tools/kicad_manager_control.cpp:486-488). We had KiCad's own
          // All-files row appended, on the reasoning that this window is the
          // account's only file manager - but the window is Open Existing
          // Project, upstream's combo has three entries, and a fourth is
          // visible the moment the two are put side by side.
          filters={OPEN_PROJECT_FILTERS}
          extra={
            <>
              {/* Where wxFileDialogCustomizeHook's controls sit upstream. Ours
                  are the two ways into a project that is not in the account
                  yet, which is the reason Open Project is a window and not a
                  list. */}
              <Button
                label={_('Open from Computer...')}
                onClick={() => {
                  setOpenPrjOpen(false);
                  void openProjectPicker();
                }}
              />
              <Button
                label={_('Select Files...')}
                title={_(
                  'If the browser blocks the folder (Downloads, Desktop...), select all the project files instead',
                )}
                onClick={() => {
                  setOpenPrjOpen(false);
                  filesInputRef.current?.click();
                }}
              />
            </>
          }
          onDelete={deleteEntry}
          onRenamed={renamedEntry}
          onAccept={(path) => {
            setOpenPrjOpen(false);
            void projectAt(path).then((p) => {
              if (!p) return;
              // Every file in this tree belongs to a project, so accepting one
              // opens that project - and then activates the file, which is
              // PROJECT_TREE_ITEM::Activate and lands in whichever editor owns
              // it. Accepting the project folder itself has no file to
              // activate and stops at the manager, which is what
              // KICAD_MANAGER_CONTROL::openProject does.
              const rel = segments(normalizePath(path)).slice(1).join('/');
              void openStored(p.id, rel || undefined);
            });
          }}
          onCancel={() => setOpenPrjOpen(false)}
        />
      )}

      {tplStep === 'template' && (
        <TemplateSelectorDialog
          templates={templates}
          recentTemplates={recentTemplates}
          onCancel={() => setTplStep('none')}
          onOk={(t) => {
            if (!t) {
              // KICAD_MANAGER_CONTROL::NewProject's own answer when the dialog
              // returns wxID_OK with no template chosen: wxMessageBox( ..., _( "Error" ),
              // wxOK | wxICON_ERROR ), the program's message box, never the browser's alert,
              // which stops the whole page until it is answered. The selector has already
              // ended (ShowModal returned) by then, and NewProject returns -1.
              setTplStep('none');
              DisplayErrorMessage(
                _('No project template was selected.  Cannot generate new project.'),
              );
              return;
            }
            // settings->m_RecentTemplates: erase the duplicate, insert at the
            // front, then `if( recentTemplates.size() > 5 ) resize( 5 )`. We had
            // been keeping 8, so the recent list grew three rows past KiCad's.
            // Upstream writes the MRU only once the project has actually been
            // created, after the file dialog; ours does the same, below.
            setTplChosen(t);
            setTplStep('name');
          }}
          // onEditTemplate: find the template's .kicad_pro and LoadProject it.
          // The original is read-only here, so what opens is a copy under the
          // template's own name - you can look at exactly what it contains, and
          // the template itself cannot be damaged.
          // Opened under the template's own basename, so CreateProject's rename
          // is a no-op and the files line up 1:1 with the template's - which is
          // what lets a save be mirrored straight back.
          onOpenTemplate={(t) => void createFromTpl(t, t.base || t.id, true)}
          onDuplicate={duplicateTpl}
          onDelete={async (t) => {
            await deleteUserTemplate(t.id);
            await refreshTemplates();
          }}
        />
      )}

      {/* NewProject's second window:

            wxString     default_dir = wxFileName( Prj().GetProjectFullName() ).GetPathWithSep();
            wxString     title = _( "New Project Folder" );
            wxFileDialog dlg( m_frame, title, default_dir, wxEmptyString,
                              FILEEXT::ProjectFileWildcard(),
                              wxFD_SAVE | wxFD_OVERWRITE_PROMPT );

          (kicad/tools/kicad_manager_control.cpp:281-285.) It is the same
          wxFileDialog Open Existing Project puts up, in save mode - so it is
          the same widget here too, and the project name is the filename typed
          into it rather than a field bolted onto the selector.

          Two things upstream has that this tree cannot carry, said rather than
          substituted for:

          * FILEDLG_NEW_PROJECT's "Create a new folder for the project"
            checkbox (kicad/widgets/filedlg_new_project.h). It decides between
            `<dir>/Blinky.kicad_pro` and `<dir>/Blinky/Blinky.kicad_pro`. Every
            project of the account *is* a folder at the tree's root - the store
            has no other shape for one - so the box could only ever be ticked.
            Left out rather than drawn as a control that does nothing.
          * The default directory. There is one directory a project can be
            created in, so the dialog opens at the root and stays there; a
            `default_dir` would have nowhere else to point. */}
      {tplStep === 'name' && tplChosen && (
        <FileChooser
          fs={openProjectFs}
          mode="save"
          title={_('New Project Folder')}
          // wxFD_SAVE, which is what GTK labels the accept button from.
          accept={_('Save')}
          // `wxEmptyString` is the defaultFile upstream passes: the name is
          // asked for, not proposed from the template.
          initialName=""
          // Only the account's own tree, which is the one place a project can
          // be created; Recent, Demos and Templates are read-only listings.
          places={[{ id: 'projects', label: _('Projects'), icon: 'open_project' }]}
          filters={NEW_PROJECT_FOLDER_FILTERS}
          onDelete={deleteEntry}
          onRenamed={renamedEntry}
          onCancel={() => setTplStep('none')}
          onAccept={(path) => {
            // The name half of what NewProject does to the returned path, and
            // the one name this window refuses -- see `newProjectFolderName`.
            const decided = newProjectFolderName(path);
            if (!decided) return;
            if ('refusal' in decided) {
              setInfoMessage(decided.refusal);
              return;
            }
            const { name } = decided;
            const t = tplChosen;
            void (async () => {
              // wxFD_OVERWRITE_PROMPT, then KIDIALOG's "Similar files already
              // exist in the destination folder." Both come down to the same
              // question here, because a project of this name already existing
              // is exactly what `ingest` would overwrite.
              if (
                takenProjectNames.has(name.toLowerCase()) &&
                !(await IsOK(
                  `A project named \u201c${name}\u201d already exists.  Do you want to replace it?`,
                ))
              ) {
                return;
              }
              // settings->m_RecentTemplates, written once the project is made.
              setRecentTemplates((prev) => [t.id, ...prev.filter((id) => id !== t.id)].slice(0, 5));
              void createFromTpl(t, name);
            })();
          }}
        />
      )}

      {/* KiCad's "Load Schematic" progress dialog, web-style. */}
      {aboutOpen && (
        <ShowAboutDialog title={ABOUT_TITLES.manager} onClose={() => setAboutOpen(false)} />
      )}
      {noProjectMessage !== null && (
        <MessageDialogYesNo
          caption={INFO_CAPTION}
          message={noProjectMessage}
          icon="information"
          defaultButton="yes"
          labels={{ yes: _('New Project...'), no: _('Open Project...') }}
          onResult={(aResult) => {
            setNoProjectMessage(null);
            if (aResult === 'yes') openNewProjectDialog();
            else setOpenPrjOpen(true);
          }}
          onClose={() => setNoProjectMessage(null)}
        />
      )}
      {infoMessage !== null && (
        <MessageDialogOk
          caption={INFO_CAPTION}
          message={infoMessage}
          icon="information"
          onClose={() => setInfoMessage(null)}
        />
      )}
      {textView && (
        <TextViewerDialog
          name={textView.name}
          text={textView.text}
          onClose={() => setTextView(null)}
        />
      )}
      {prefsOpen && <PreferencesDialog onClose={() => setPrefsOpen(false)} />}

      {githubLarge && (
        <MessageDialogYesNoCancel
          caption={_('Open Project from GitHub')}
          message={wxFormat(
            _(
              '%d files in this project are large (%s in all):\n\n%s\n\nDownload them too, or open the project without them?',
            ),
            githubLarge.files.length,
            formatSize(githubLarge.files.reduce((n, f) => n + f.size, 0)),
            githubLarge.files.map((f) => `${f.path} (${formatSize(f.size)})`).join('\n'),
          )}
          icon="question"
          defaultButton="yes"
          labels={{ yes: _('Download Them'), no: _('Skip Them') }}
          onResult={(r) => {
            githubLarge.resolve(r === 'yes' ? 'all' : r === 'no' ? 'skip' : null);
            setGithubLarge(null);
          }}
        />
      )}
      {github.dialogs}
      {githubChoice && (
        <SingleChoiceDialog
          caption={_('Open Project from GitHub')}
          message={_('This repository holds several KiCad projects. Open which one?')}
          choices={githubChoice.projects.map((p) => ({ value: p, label: p }))}
          onResult={(path) => {
            githubChoice.resolve(path);
            setGithubChoice(null);
          }}
        />
      )}

      {/* The outcome of following a share link. Its own pill rather than folded
          into the sync one: the reader deliberately clicked a link and is
          waiting to be told whether it worked, and a failure here ("that invite
          is no longer valid") is not a sync failure and must not be reported as
          one. Both stay until dismissed — a message about access that vanishes
          after two seconds is a message nobody reads. */}
      {joinNotice && (
        <div className={`ze-sync-pill${joinNotice.kind === 'failed' ? ' failed' : ' done'}`}>
          <span>
            {joinNotice.kind === 'joined'
              ? joinNotice.role === 'viewer'
                ? _('✓ Joined a shared project — you can view it, but not save changes to it')
                : _('✓ Joined a shared project — you can edit it')
              : `⚠ ${joinNotice.message}`}
          </span>
          <button type="button" className="ze-sync-dismiss" onClick={() => setJoinNotice(null)}>
            {_('Dismiss')}
          </button>
        </div>
      )}

      {/* Cloud-sync status (non-blocking): projects reconciling on sign-in.
          A failure stays until dismissed — it is the only signal the user gets
          that their work is not where they think it is. */}
      {syncState && (
        <div
          className={`ze-sync-pill${'healed' in syncState ? ' done' : ''}${
            'failures' in syncState || 'conflicts' in syncState ? ' failed' : ''
          }`}
        >
          {'conflicts' in syncState ? (
            <>
              <span>
                {syncState.conflicts.every((c) => c.reason === 'unreadable')
                  ? syncState.conflicts.length === 1
                    ? wxFormat(
                        _('The cloud copy of "%s" cannot be opened with your key.'),
                        syncState.conflicts[0]!.name,
                      )
                    : wxFormat(
                        _('The cloud copies of %s projects cannot be opened with your key.'),
                        syncState.conflicts.length,
                      )
                  : syncState.conflicts.length === 1
                    ? wxFormat(
                        _('"%s" changed here and on another device.'),
                        syncState.conflicts[0]!.name,
                      )
                    : wxFormat(
                        _('%s projects changed here and on another device.'),
                        syncState.conflicts.length,
                      )}{' '}
                {_('Nothing has been changed or copied.')}
              </span>
              {/* Two choices, and neither destroys anything. There is
                  deliberately no "take the cloud's and discard mine": that is
                  the one outcome that loses work, and a status pill is not
                  where it belongs. */}
              <button
                type="button"
                className="ze-sync-dismiss"
                onClick={() => void resolveConflicts(syncState.conflicts, 'mine')}
              >
                {_('Keep mine')}
              </button>
              {/* "Keep both" takes the cloud copy as well, which an unreadable
                  one cannot be. */}
              {syncState.conflicts.some((c) => c.reason !== 'unreadable') && (
                <button
                  type="button"
                  className="ze-sync-dismiss"
                  onClick={() => void resolveConflicts(syncState.conflicts, 'both')}
                >
                  {_('Keep both')}
                </button>
              )}
            </>
          ) : 'healed' in syncState ? (
            <>
              {_('✓ Projects synced')}
              {syncState.healed > 0 &&
                ` (${syncState.healed} damaged cloud ${
                  syncState.healed === 1 ? 'copy' : 'copies'
                } restored from this device)`}
            </>
          ) : 'failures' in syncState ? (
            <>
              <span>
                ⚠ {syncState.failures.length}{' '}
                {syncState.failures.length === 1 ? 'project' : 'projects'} {_('did not sync:')}{' '}
                {syncState.failures[0]!.message}
              </span>
              {/* A damaged copy that cannot be recovered reports the same thing
                  on every sign-in, forever. Dismiss only silences it until the
                  next one, so there is also a way to be rid of it: the rows are
                  provably unreadable and have no recoverable version, so
                  removing them loses nothing that still exists. */}
              {syncState.failures.some((f) => f.unrecoverable) && (
                <button
                  type="button"
                  className="ze-sync-dismiss"
                  onClick={() => void removeUnrecoverable(syncState.failures)}
                >
                  {_('Remove damaged')}
                </button>
              )}
              <button type="button" className="ze-sync-dismiss" onClick={() => setSyncState(null)}>
                {_('Dismiss')}
              </button>
            </>
          ) : (
            <>
              <span className="ze-spinner" />
              {_('Syncing cloud projects...')} {syncState.done} of {syncState.total}
            </>
          )}
        </div>
      )}

      {/* DIALOG_RESTORE_LOCAL_HISTORY. `ShowRestoreDialog` returns without
          showing anything when the history is empty (common/local_history.cpp:
          2386-2392); the File item is disabled in that case, so this cannot be
          reached with nothing to list. Choosing a row hands it to the same
          confirmation the pane's context menu raises. */}
      {restoreListOpen && (
        <RestoreLocalHistoryDialog
          snapshots={history}
          onResult={(s) => {
            setRestoreListOpen(false);
            if (s) setRestoring(s);
          }}
        />
      )}

      {/* `RestoreCommit`'s own confirmation (common/local_history.cpp:2252-2270).
          Cancel is the default button - `wxNO_DEFAULT` - so Enter never runs the
          destructive answer, and nothing has been written when it is chosen. */}
      {restoring && openProjectId && (
        <MessageDialogYesNo
          caption={RESTORE_CAPTION}
          message={restoreConfirmMessage(restoring.at)}
          extendedMessage={RESTORE_EXTENDED}
          icon="question"
          defaultButton="no"
          labels={{ yes: RESTORE_YES_LABEL, no: RESTORE_NO_LABEL }}
          onResult={(r) => {
            const snapshot = restoring;
            setRestoring(null);
            if (r !== 'yes') return;
            void (async () => {
              setLoading({ title: _('Restore Project'), label: 'Restoring...' });
              await nextPaint();
              try {
                const files = await restoreSnapshot(openProjectId, snapshot.id);
                if (!files) {
                  await DisplayInfoMessage('That version is no longer available.');
                  return;
                }
                // Upstream reopens its editors on the restored files
                // (kicad_manager_frame.cpp:1530-1532); re-reading the project is
                // this app's version of that, and it also refreshes the tree.
                await openStored(openProjectId);
              } finally {
                setLoading(null);
              }
            })();
          }}
        />
      )}

      <ProgressDialog title={loading?.title ?? ''} label={loading?.label ?? null} />
    </div>
  );
}
