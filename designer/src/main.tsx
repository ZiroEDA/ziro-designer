// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
import {
  InstallErrorPresenter,
  InstallInfoPresenter,
  InstallMessageDialogPresenter,
  InstallQuestionPresenter,
} from '@ziroeda/common/confirm_ui.js';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { AuthProvider } from './auth/AuthProvider.js';
import { AuthGate } from './auth/AuthGate.js';
import { ChatWidget } from './support/ChatWidget.js';
import { DesktopGate } from './mobile/DesktopGate.js';
import { ErrorBoundary } from './ui/ErrorBoundary.js';
import { StorageBanner } from './ui/StorageBanner.js';
import { TranslatedPageBar } from './ui/TranslatedPageBar.js';
import { TooltipLayer } from '@ziroeda/common/widgets/tooltip.js';
import { HotkeyListHost } from './ui/hotkey_list_host.js';
import { SENTRY, SetSentryBackend, SetSentryBuildInfo } from '@ziroeda/common/app_monitor.js';
import { GetBuildVersion, GetMajorMinorVersion } from '@ziroeda/common/build_version.js';
import { SENTRY_RELEASE, sentryBackend } from './telemetry/sentry_backend.js';
import { installGlobalErrorHandlers } from './telemetry/global_handlers.js';
import { installTranslateGuard } from './ui/translate_guard.js';
import { installUiZoom } from './ui/ui_zoom.js';
import { startUsageStats } from './telemetry/usage.js';
import { installOverlayScrollbars } from '@ziroeda/common/widgets/overlay_scrollbars.js';
import { installDialogSizeHints } from '@ziroeda/common/dialog_shim.js';
import { SetFileDialog, SetSaveFileDialog } from '@ziroeda/wx/filedlg.js';
import { InitPgm, languageReady } from './pgm_app.js';
import { wxInitAllImageHandlers } from '@ziroeda/wx/wx_image.js';
import { OpenFileDialog } from './fs/OpenFileDialog.js';
import { SaveAsDialog } from './fs/SaveAsDialog.js';
import { installOutlineFontProvider } from '@ziroeda/common/font/outline_fonts.js';
import { missingFeatures, unsupportedMessage } from './browser_support.js';
import { checkStorageHealth, setTemplateSink } from './home/projectStore.js';
import { updateUserTemplateFiles } from './home/user_templates.js';
import { authEnabled } from './auth/supabaseClient.js';
import { setCloudBackend } from './cloud/cloudStore.js';
import { supabaseBackend } from './cloud/supabaseBackend.js';

// `APP_MONITOR::SENTRY::Instance()->Init()`, as PGM_BASE::InitPgm starts it:
// before rendering, so a crash during the first paint is still reported. It
// does nothing when VITE_SENTRY_DSN is unset or the user has opted out.
SetSentryBackend(sentryBackend);
SetSentryBuildInfo({
  commitHash: SENTRY_RELEASE,
  majorMinor: GetMajorMinorVersion(),
  version: GetBuildVersion(),
});
SENTRY.Instance().Init();
// The error boundary only sees render and commit. Nearly everything here is a
// pointer handler, a key handler or an await — none of which reach a boundary,
// all of which were going to a console nobody reads.
installGlobalErrorHandlers();
// Before the first render: the browser's page translation must not break React's DOM updates.
installTranslateGuard();
// Before anything measures: a small screen opens zoomed out as far as the user
// would have taken it with Ctrl -, and every coordinate the page reads agrees.
installUiZoom();
// Anonymous usage counts (screens, active minutes, referrer). Nothing is sent
// without VITE_POSTHOG_KEY, with privacy.usage_stats off, or under DNT/GPC.
startUsageStats();
// KiCad's scrollbars are GTK3 overlay scrollbars: no layout cost, invisible
// until the pointer is inside that scrolled window, a 3 px indicator that
// thickens near the edge. shell.css turns the browser's permanent 15 px ones
// off; this draws GTK's. Installed at boot rather than per editor because every
// frame in KiCad gets them from the theme, not from its own code.
installOverlayScrollbars();
// `Fit()` once, then `SetSizeHints()` — the two lines every KiCad dialog ends
// with. `.ze-modal` ports the first as `width: max-content`, which keeps
// tracking the content forever, so a dialog moved under the user whenever its
// own text changed. Installed here rather than per dialog because in wx it
// comes from the dialog base class, not from the dialog.
installDialogSizeHints();
// PGM_BASE::InitPgm: the program object exists before any frame does.
InitPgm();
// DisplayErrorMessage (common/confirm.cpp): the modal error box common/ code raises.
InstallErrorPresenter();
InstallQuestionPresenter();
InstallInfoPresenter();
InstallMessageDialogPresenter();
// wxFileDialog, for the dialogs in common/ that open one (common/wx/filedlg.tsx).
// The chooser's `kind` is its own set of shared folders; common passes a string.
SetFileDialog((p) => (
  <OpenFileDialog {...p} kind={p.kind as Parameters<typeof OpenFileDialog>[0]['kind']} />
));
// ...and its wxFD_SAVE form, the Save As chooser every editor's Save As opens.
SetSaveFileDialog((p) => (
  <SaveAsDialog {...p} kind={p.kind as Parameters<typeof SaveAsDialog>[0]['kind']} />
));
// `textWidth` measures an outline face with the glyphs the renderer fills
// (#154); until a face has loaded both sides fall back to the stroke font.
installOutlineFontProvider();
// The bitmap font atlas every GAL canvas waits for (1.2 MB), fetched at boot
// rather than when the first editor mounts. An editor builds its canvas only
// once the atlas has landed, and until then its frame has none - the window in
// which Sentry REACT-1A and 1B crashed (11-04). Measured on production that
// day: the fetch began with the board editor and took 1.2 s of the 3 s before
// its canvas existed, on a fast line; on a school's shared Wi-Fi, many more.
// The service worker precaches the same file, so this adds no transfer, and it
// is a dynamic import so the cursor art behind gal_window stays out of this
// chunk. A failed fetch is forgotten by loadBitmapFontImage, so the editor's
// own call asks again.
void import('@ziroeda/common/gal/gal_window.js')
  .then((m) => m.loadBitmapFontImage())
  .catch(() => undefined);
// The real storage test, at boot. storageAvailable() only proves the API
// exists; this proves a write/read/delete round-trip lands. Without it the
// first a user hears of a full or read-only origin is a save failing mid-edit,
// which is the case storageHealth.ts was written to catch — the function was
// documented as the boot check and nothing ever called it.
//
// Fire-and-forget on purpose: a rejection is already reported through the
// health layer, and a storage probe must never be able to stop the app booting.
void checkStorageHealth().catch(() => undefined);

// Edit Template opens a template as a project; this is what sends each save
// back into the template it came from, so editing a template edits the template
// rather than forking it. Installed here rather than imported by the project
// store, which would point that dependency backwards - see setTemplateSink.
setTemplateSink((templateId, files, projectName) =>
  updateUserTemplateFiles(templateId, files, projectName).then(() => undefined),
);

// The cloud store works against an interface so its failure paths are reachable
// from tests; this is where the real transport goes in. Without Supabase
// configured nothing is installed and every cloud call refuses loudly, which is
// correct: `sync.ts` gates on `authEnabled` and never makes one.
if (authEnabled) setCloudBackend(supabaseBackend());

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

// Before anything renders. An unsupported browser otherwise gets a white
// screen: a TypeError out of a file the user has never heard of, and nothing
// on the page to say whether the app is broken or their browser is. The crash
// screen cannot help, because the failure is usually before React mounts.
const missing = missingFeatures();
if (missing.length > 0) {
  root.textContent = unsupportedMessage(missing);
  root.setAttribute(
    'style',
    'padding:2rem;max-width:40rem;margin:0 auto;white-space:pre-wrap;line-height:1.5',
  );
} else {
  // Outermost first:
  //   ErrorBoundary, catches throws from every layer below, gate and auth alike.
  //   DesktopGate, a phone that can't run the editors is turned away before we
  //                   ask it to sign in (and before auth touches the network).
  //   StorageBanner, sibling of the auth tree, so a storage failure is shouted
  //                   about whether or not the user is signed in, but inside the
  //                   gate, so a turned-away phone isn't warned about an app it
  //                   is not running.
  // The image handlers InitPgm registered come first: an image decodes as its file is read, so
  // they are ready before any frame can open one. A handler that cannot load is reported and the
  // app comes up without it, as wx does with an image type it has no handler for.
  void wxInitAllImageHandlers()
    .catch((aError: unknown) => console.error('wxInitAllImageHandlers:', aError))
    // ...and the interface language, so the first frame is painted in it.
    .then(() => languageReady())
    .then(() => {
      createRoot(root).render(
        <StrictMode>
          <ErrorBoundary>
            <DesktopGate>
              <AuthProvider>
                <AuthGate>
                  <App />
                </AuthGate>
                {/* Inside AuthProvider so it can name the account on a
                  conversation, and OUTSIDE AuthGate so it is reachable on the
                  sign-in wall too -- somebody who cannot get in is exactly the
                  person who needs support, and the wall is where they are
                  stuck. It loads nothing itself: see support/ChatWidget.tsx for
                  why the vendor's script is kept in another origin. */}
                <ChatWidget />
              </AuthProvider>
              <StorageBanner />
              {/* Outside the auth tree, as the storage banner: a class reading the sign-in
                wall through the browser's translator is offered the interface's own. */}
              <TranslatedPageBar />
              {/* One tooltip layer for the whole document. It draws every tooltip
                in the app, including the ~460 plain `title` attributes across the
                editors and dialogs, by borrowing the attribute for the duration
                of the hover (see ui/Tooltip.tsx). Mounted here rather than inside
                App because App returns early for the restore screen and for the
                project manager, so a layer in its final return never reaches
                either of them. */}
              <TooltipLayer />
              {/* ACTIONS::listHotKeys is AS_GLOBAL: one dialog and one Ctrl+F1, above
              every frame, rather than a copy in each editor. */}
              <HotkeyListHost />
            </DesktopGate>
          </ErrorBoundary>
        </StrictMode>,
      );
    });
}
