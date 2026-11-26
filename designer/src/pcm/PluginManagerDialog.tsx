// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * Plugin and Content Manager dialog.
 *
 * The web port of KiCad's DIALOG_PCM. It mirrors the desktop dialog closely:
 * one tab per package type (Plugins, Fabrication, Libraries, Data Sources,
 * Colour Themes) plus Installed and Pending tabs; a repository chooser with
 * add-by-URL; a search box; and, like KiCad, a *queued* action model where
 * Install / Update / Uninstall accumulate as pending changes that are then
 * applied (or discarded) as a batch.
 *
 * Libraries and colour themes install and take effect in-app. Plugins,
 * fabrication and data-source packages need a runtime/back end the browser
 * cannot host yet, so those tabs explain that and list packages read-only.
 */

import { IsOK } from '@ziroeda/common/confirm.js';
import { Button, Combo } from '@ziroeda/wx/controls.js';
import { useMemo, useState, type JSX } from 'react';
import { settings } from '../prefs/settings.js';
import { isRuntimeKind, latestVersion, pcm, pcmThemeId, usePcmVersion } from './pcmStore.js';
import { themeFromLayerCss } from '@ziroeda/eeschema/sch_render_settings.js';
import type { PackageKind, PackageState, RepoPackage, Repository } from './types.js';
import './pcm.css';
import { DialogShim } from '@ziroeda/common/dialog_shim.js';
import { _ } from '@ziroeda/wx/translation.js';
import { _HKI } from '@ziroeda/include/i18n_utility.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';

type Tab = PackageKind | 'installed' | 'pending';

const TYPE_TABS: [PackageKind, string][] = [
  ['plugin', _HKI('Plugins')],
  ['fab', 'Fabrication'],
  ['library', 'Libraries'],
  ['datasource', _HKI('Data Sources')],
  ['colortheme', 'Colour Themes'],
];

const KIND_LABEL: Record<PackageKind, string> = {
  plugin: 'plugins',
  fab: 'fabrication plugins',
  library: 'libraries',
  datasource: 'data sources',
  colortheme: 'colour themes',
};

/** A small swatch row previewing a theme's key colours. */
function ThemeSwatches({ pkg }: { pkg: RepoPackage }): JSX.Element | null {
  if (!pkg.theme) return null;
  const t = themeFromLayerCss(pkg.theme.colors);
  const keys = ['background', 'wire', 'bus', 'symbolOutline', 'pin', 'label'] as const;
  return (
    <span className="ze-pcm-swatches" title={_('Theme preview')}>
      {keys.map((k) => (
        <span key={k} className="sw" style={{ background: t[k] }} />
      ))}
    </span>
  );
}

export function PluginManagerDialog({
  onClose,
  initialTab,
}: {
  onClose: () => void;
  /**
   * `DIALOG_PCM::SetActivePackageType( aType )` — the caller opens the manager
   * on one type's tab. Preferences > Data Sources does exactly this
   * (`panel_sch_data_sources.cpp:141-152`).
   */
  initialTab?: Tab;
}): JSX.Element {
  usePcmVersion();
  const [tab, setTab] = useState<Tab>(initialTab ?? 'library');
  const [repoUrl, setRepoUrl] = useState<string>('');
  const [addingUrl, setAddingUrl] = useState('');
  const [repoError, setRepoError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const repos = pcm.repositories();
  const activeRepo: Repository = useMemo(
    () => repos.find((r) => r.url === repoUrl) ?? repos[0]!,
    [repos, repoUrl],
  );
  const activeThemeId = settings.eeschema.appearance.color_theme;
  const pendingCount = pcm.pendingCount();

  // Packages shown in the current type tab: filtered by search, ranked.
  const typePackages = useMemo(() => {
    if (tab === 'installed' || tab === 'pending') return [];
    return activeRepo.packages
      .filter((p) => p.kind === tab)
      .map((p) => ({ p, rank: pcm.searchRank(p, search) }))
      .filter((x) => x.rank > 0)
      .sort((a, b) => b.rank - a.rank || a.p.name.localeCompare(b.p.name))
      .map((x) => x.p);
  }, [activeRepo, tab, search, pcm.version]);

  const installedPackages = useMemo(
    () => pcm.installedList().filter((p) => pcm.searchRank(p, search) > 0),
    [search, pcm.version],
  );

  const addRepo = async (): Promise<void> => {
    const url = addingUrl.trim();
    if (!url) return;
    setBusy(true);
    setRepoError(null);
    try {
      const repo = await pcm.addRepository(url);
      setRepoUrl(repo.url);
      setAddingUrl('');
      setStatus(
        wxFormat(_('Added repository "%s" (%s packages)'), repo.name, repo.packages.length),
      );
    } catch (err) {
      setRepoError(`Could not load repository: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  // ---- queue actions (applied later as a batch) ------------------------------

  const queueInstall = (pkg: RepoPackage): void => {
    pcm.queue('install', pkg, activeRepo.name, activeRepo.url || undefined);
  };
  const queueUpdate = async (pkg: RepoPackage): Promise<void> => {
    if (pcm.isPinned(pkg.id) && !(await IsOK(`"${pkg.name}" is pinned. Update it anyway?`))) return;
    pcm.queue('update', pkg, activeRepo.name, activeRepo.url || undefined);
  };
  const queueUninstall = (pkg: RepoPackage): void => {
    pcm.queue('uninstall', pkg, activeRepo.name, activeRepo.url || undefined);
  };

  const applyPending = (): void => {
    const { installed, uninstalled } = pcm.applyPending();
    // Reset the active schematic theme if it was just uninstalled.
    if (uninstalled.some((id) => activeThemeId === pcmThemeId(id)))
      settings.updateEeschema((s) => {
        s.appearance.color_theme = '_builtin_default';
      });
    setStatus(
      wxFormat(
        _('Applied changes: %s installed, %s uninstalled'),
        installed.length,
        uninstalled.length,
      ),
    );
  };

  // ---- immediate (non-install) actions ---------------------------------------

  const applyTheme = (pkg: RepoPackage): void => {
    settings.updateEeschema((s) => {
      s.appearance.color_theme = pcmThemeId(pkg.id);
    });
    setStatus(wxFormat(_('"%s" set as the active schematic colour theme'), pkg.name));
  };

  const togglePin = (pkg: RepoPackage): void => {
    const next = !pcm.isPinned(pkg.id);
    pcm.setPinned(pkg.id, next);
    setStatus(`${next ? 'Pinned' : 'Unpinned'} "${pkg.name}"`);
  };

  // ---- per-package action buttons (state machine → controls) -----------------

  function actionButtons(pkg: RepoPackage): JSX.Element {
    const state: PackageState = pcm.getPackageState(pkg);
    const runtime = isRuntimeKind(pkg.kind);
    const isActiveTheme = pkg.kind === 'colortheme' && activeThemeId === pcmThemeId(pkg.id);

    if (
      state === 'pending_install' ||
      state === 'pending_update' ||
      state === 'pending_uninstall'
    ) {
      const label =
        state === 'pending_uninstall'
          ? 'Uninstall queued'
          : state === 'pending_update'
            ? 'Update queued'
            : 'Install queued';
      return (
        <button
          type="button"
          className="ze-btn sm"
          title={_('Remove from pending')}
          onClick={() => pcm.unqueue(pkg.id)}
        >
          {label} ✕
        </button>
      );
    }

    if (state === 'available') {
      return (
        <Button
          label={_('Install')}
          isDefault
          disabled={runtime}
          title={
            runtime ? _('Requires a runtime not yet available in the browser') : _('Queue install')
          }
          className="sm"
          onClick={() => queueInstall(pkg)}
        />
      );
    }

    // installed or update_available
    return (
      <>
        {state === 'update_available' && (
          <Button
            label={_('Update')}
            isDefault
            className="sm"
            onClick={() => void queueUpdate(pkg)}
          />
        )}
        {pkg.kind === 'colortheme' && !isActiveTheme && (
          <Button label={_('Set active')} className="sm" onClick={() => applyTheme(pkg)} />
        )}
        <button
          type="button"
          className={`ze-btn sm${pcm.isPinned(pkg.id) ? ' pinned' : ''}`}
          title={pcm.isPinned(pkg.id) ? _('Unpin (allow updates)') : _('Pin (hold back updates)')}
          onClick={() => togglePin(pkg)}
        >
          {pcm.isPinned(pkg.id) ? _('📌 Pinned') : 'Pin'}
        </button>
        <Button label={_('Uninstall')} className="sm" onClick={() => queueUninstall(pkg)} />
      </>
    );
  }

  // ---- one package card ------------------------------------------------------

  function card(pkg: RepoPackage): JSX.Element {
    const state = pcm.getPackageState(pkg);
    const isActiveTheme = pkg.kind === 'colortheme' && activeThemeId === pcmThemeId(pkg.id);
    const latest = latestVersion(pkg);
    const ver = pcm.installedVersion(pkg.id) ?? latest?.version ?? '-';
    const open = expanded === pkg.id;
    return (
      <div key={pkg.id} className="ze-pcm-card">
        <div className="ze-pcm-card-main">
          <div className="ze-pcm-card-title">
            <span className="name">{pkg.name}</span>
            <span className="ver">v{ver}</span>
            {latest && latest.status !== 'stable' && (
              <span className="badge status">{latest.status}</span>
            )}
            {pkg.category && <span className="chip">{pkg.category}</span>}
            {pkg.kind === 'colortheme' && <ThemeSwatches pkg={pkg} />}
            {(state === 'installed' || state === 'update_available') && (
              <span className="badge">{_('Installed')}</span>
            )}
            {state === 'update_available' && (
              <span className="badge update">
                {_('Update:')} {pcm.updateFor(pkg)}
              </span>
            )}
            {isActiveTheme && <span className="badge active">{_('Active')}</span>}
            {pcm.isPinned(pkg.id) && <span className="badge pin">{_('Pinned')}</span>}
          </div>
          <div className="ze-pcm-card-desc">{pkg.description}</div>
          <div className="ze-pcm-card-meta">
            by {pkg.author.name} · {pkg.license}
            {pkg.kind === 'library' &&
              pkg.libraries &&
              ` · ${pkg.libraries.map((l) => l.name).join(', ')}`}
            {(pkg.descriptionFull || pkg.resources || pkg.tags?.length) && (
              <>
                {' · '}
                <button
                  type="button"
                  className="ze-linkbtn"
                  onClick={() => setExpanded(open ? null : pkg.id)}
                >
                  {open ? _('Hide details') : _('Details')}
                </button>
              </>
            )}
          </div>
          {open && (
            <div className="ze-pcm-details">
              {pkg.descriptionFull && <p>{pkg.descriptionFull}</p>}
              {latest && (
                <p className="ze-muted">
                  {_('Requires app ≥')} {latest.kicadVersion}
                  {latest.kicadVersionMax ? wxFormat(_(' and ≤ %s'), latest.kicadVersionMax) : ''}
                  {latest.installSize
                    ? wxFormat(_(' · %s KB'), Math.round(latest.installSize / 1024))
                    : ''}
                  {latest.compatible === false ? _(' · incompatible with this version') : ''}
                </p>
              )}
              {pkg.tags?.length ? (
                <div className="ze-pcm-tags">
                  {pkg.tags.map((t) => (
                    <span key={t} className="chip">
                      {t}
                    </span>
                  ))}
                </div>
              ) : null}
              {pkg.resources &&
                Object.entries(pkg.resources).map(([k, url]) => (
                  <a key={k} href={url} target="_blank" rel="noreferrer" className="ze-pcm-reslink">
                    {k}
                  </a>
                ))}
            </div>
          )}
        </div>
        <div className="ze-pcm-card-actions">{actionButtons(pkg)}</div>
      </div>
    );
  }

  // ---- body per tab ----------------------------------------------------------

  function body(): JSX.Element {
    if (tab === 'pending') {
      const changes = pcm.pendingChanges();
      if (changes.length === 0)
        return (
          <div className="ze-pcm-empty">
            <p className="ze-muted">
              {_('No pending changes. Queue installs or removals, then apply.')}
            </p>
          </div>
        );
      return (
        <div className="ze-pcm-list">
          {changes.map((c) => (
            <div key={c.pkg.id} className="ze-pcm-card">
              <div className="ze-pcm-card-main">
                <div className="ze-pcm-card-title">
                  <span className={`badge ${c.action}`}>{c.action}</span>
                  <span className="name">{c.pkg.name}</span>
                  <span className="ver">v{c.version}</span>
                </div>
                <div className="ze-pcm-card-meta">from {c.source}</div>
              </div>
              <div className="ze-pcm-card-actions">
                <Button label={_('Cancel')} className="sm" onClick={() => pcm.unqueue(c.pkg.id)} />
              </div>
            </div>
          ))}
        </div>
      );
    }

    if (tab === 'installed') {
      if (installedPackages.length === 0)
        return (
          <div className="ze-pcm-empty">
            <p className="ze-muted">
              {search
                ? _('No installed packages match your search.')
                : _('No packages installed yet.')}
            </p>
          </div>
        );
      return <div className="ze-pcm-list">{installedPackages.map(card)}</div>;
    }

    // a type tab
    const runtime = isRuntimeKind(tab);
    return (
      <>
        {runtime && (
          <div className="ze-pcm-note">
            {tab === 'plugin'
              ? _(
                  'KiCad plugins are native Python scripts. In the browser they need a sandboxed web runtime, a separate piece of work.',
                )
              : tab === 'fab'
                ? _(
                    'Fabrication plugins run generation scripts that need a sandboxed runtime, not available in the browser yet.',
                  )
                : _(
                    'Data-source packages connect external database libraries, which need a back end not available in the browser yet.',
                  )}{' '}
            {_('Libraries and colour themes install and work today.')}
          </div>
        )}
        {typePackages.length === 0 ? (
          <div className="ze-pcm-empty">
            <p className="ze-muted">
              {search
                ? wxFormat(_('No %s match your search.'), KIND_LABEL[tab])
                : wxFormat(_('This repository has no %s.'), KIND_LABEL[tab])}
            </p>
          </div>
        ) : (
          <div className="ze-pcm-list">{typePackages.map(card)}</div>
        )}
      </>
    );
  }

  const allTabs: [Tab, string][] = [
    ...TYPE_TABS,
    ['installed', 'Installed'],
    ['pending', pendingCount > 0 ? wxFormat(_('Pending (%d)'), pendingCount) : _('Pending')],
  ];

  return (
    <DialogShim title={_('Plugin and Content Manager')} onClose={onClose} className="ze-pcm-dialog">
      {/* repository selector + add-by-URL + search (KiCad's repository chooser) */}
      <div className="ze-pcm-repobar">
        <label>
          {_('Repository:')}{' '}
          <Combo
            value={String(activeRepo.url)}
            options={repos.map((r) => ({ value: String(r.url), label: r.name }))}
            onChange={(aValue) => setRepoUrl(aValue)}
          />
        </label>
        <input
          className="ze-pcm-search"
          type="search"
          placeholder={_('Search packages...')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="ze-pcm-addrepo">
          <input
            type="text"
            placeholder={_('Add repository by URL...')}
            value={addingUrl}
            onChange={(e) => setAddingUrl(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void addRepo()}
          />
          <Button
            label={_('Add')}
            disabled={busy || !addingUrl.trim()}
            className="sm"
            onClick={() => void addRepo()}
          />
          {activeRepo.url && (
            <Button
              label={_('Remove')}
              title={_('Remove this repository')}
              className="sm"
              onClick={() => {
                pcm.removeRepository(activeRepo.url);
                setRepoUrl('');
              }}
            />
          )}
        </div>
      </div>
      {repoError && <div className="ze-pcm-error">{repoError}</div>}

      {/* tabs */}
      <div className="ze-pcm-tabs">
        {allTabs.map(([id, label]) => (
          <button
            type="button"
            key={id}
            className={`ze-pcm-tab${tab === id ? ' active' : ''}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="ze-modal-body ze-pcm-body">{body()}</div>

      <div className="ze-modal-footer ze-pcm-footer">
        <span className="ze-pcm-status">{status ?? ''}</span>
        {pendingCount > 0 && (
          <>
            <Button
              label={_('Discard Pending')}
              className="sm"
              onClick={() => pcm.discardPending()}
            />
            <button type="button" className="ze-btn primary" onClick={applyPending}>
              {_('Apply Pending Changes (')}
              {pendingCount})
            </button>
          </>
        )}
        <Button label={_('Close')} onClick={onClose} />
      </div>
    </DialogShim>
  );
}
