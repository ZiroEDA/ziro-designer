// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
import { Component, type ErrorInfo, type JSX, type ReactNode } from 'react';
import { downloadRecoveryZip, getRecoverySnapshot } from '../home/recovery.js';
import { SENTRY } from '@ziroeda/common/app_monitor.js';
import { HandleException } from '@ziroeda/common/pgm_base.js';
import { isChunkLoadError, staleCheckSettled } from '../sw_update.js';
import './errorBoundary.css';
import { _ } from '@ziroeda/wx/translation.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
  /** null = not attempted, true/false = the outcome of the last attempt. */
  saved: boolean | null;
  /** The error was a lazy chunk a deploy took away: this tab is an old version, not broken. */
  updated: boolean;
}

/**
 * Last-resort crash screen.
 *
 * React unmounts the whole tree when a render throws, so without a boundary any
 * error in an editor leaves a blank white page, with the user's unsaved work
 * still in memory and no way to reach it. That turns a recoverable bug into
 * lost work, which for an EDA tool is the worst failure we can ship.
 *
 * The primary action is therefore "download your project", not "reload":
 * reloading is what destroys the work. Saving is offered first, and the reload
 * button says so until they've taken it.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null, saved: null, updated: false };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // Always in the console for anyone with devtools open, whether or not the
    // user has allowed reports to leave the machine.
    console.error('[ziro] unhandled error', error, info.componentStack);
    // The component stack is not attached: it can embed props, and so project
    // data. The exception's own stack is what identifies the bug anyway.
    if (!isChunkLoadError(error)) {
      HandleException(error, true);
      return;
    }
    // A lazy chunk that failed because a deploy since this tab opened took it off the server is
    // not a crash: the tab is simply an old version, and the card says so instead of reporting
    // it (Sentry JAVASCRIPT-REACT-3, -1E, -10: tabs up to two weeks old). A chunk that failed
    // on the build still being served is reported as before.
    void staleCheckSettled().then((aStale) => {
      if (aStale) this.setState({ updated: true });
      else HandleException(error, true);
    });
  }

  private onSave = (): void => {
    this.setState({ saved: downloadRecoveryZip() });
  };

  override render(): JSX.Element {
    const { error, saved, updated } = this.state;
    if (!error) return <>{this.props.children}</>;

    const snap = getRecoverySnapshot();

    return (
      <div className="ze-crash">
        <div className="ze-crash-card">
          <h1 className="ze-crash-title">
            {updated
              ? _('A new version of ZiroEDA is available')
              : _('ZiroEDA hit an unexpected error')}
          </h1>

          {snap ? (
            <>
              <p className="ze-crash-body">
                {_(
                  "Your project is still in memory. Download it before reloading, reloading will discard anything that hasn't been saved.",
                )}
              </p>
              <div className="ze-crash-actions">
                <button type="button" className="ze-crash-btn primary" onClick={this.onSave}>
                  {saved ? _('Downloaded') : wxFormat(_('Download %s.zip'), snap.name)}
                </button>
                <button
                  type="button"
                  className="ze-crash-btn"
                  onClick={() => window.location.reload()}
                >
                  {saved ? _('Reload') : _('Reload without saving')}
                </button>
              </div>
              {saved === false && (
                <p className="ze-crash-warn">
                  {_(
                    "The download failed. Copy the error below and report it, please don't reload, your work is still recoverable from this tab.",
                  )}
                </p>
              )}
            </>
          ) : (
            <>
              <p className="ze-crash-body">
                {updated
                  ? _(
                      'This tab was opened before the update. Reload to continue in the new version.',
                    )
                  : _(
                      'No open project was in memory, so nothing was lost. Reloading should get you back.',
                    )}
              </p>
              <div className="ze-crash-actions">
                <button
                  type="button"
                  className="ze-crash-btn primary"
                  onClick={() => window.location.reload()}
                >
                  {_('Reload')}
                </button>
              </div>
            </>
          )}

          {!updated && SENTRY.Instance().IsOptedIn() && (
            <p className="ze-crash-note">
              {_(
                'An anonymous crash report was sent so we can fix this. It contains the error below and no project data. You can turn reports off in Preferences → Common → Privacy.',
              )}
            </p>
          )}

          <details className="ze-crash-details">
            <summary>{_('Error details')}</summary>
            <pre>{error.stack || String(error)}</pre>
          </details>
        </div>
      </div>
    );
  }
}
