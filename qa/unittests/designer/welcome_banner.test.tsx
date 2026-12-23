// @vitest-environment happy-dom
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The welcome banner in the project manager (designer/src/home/WelcomeBanner.tsx), the switch behind it
 * (designer/src/learn/learn_flag.ts) and what is kept of both (the `learn` settings).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { standardHelpMenu } from '@ziroeda/common/eda_base_frame_help_menu.js';
import { URL_GETTING_STARTED, setGuideOpener } from '@ziroeda/common/tool/common_control.js';
import { SetUsageListener } from '@ziroeda/common/usage_hooks.js';
import { WelcomeBanner } from '@ziroeda/designer/src/home/WelcomeBanner.js';
import { readLearn } from '@ziroeda/designer/src/learn/learn_flag.js';
import { finishedInEither, normalizeLearn } from '@ziroeda/designer/src/prefs/learn_settings.js';
import { SETTINGS_SLICES, SettingsManager } from '@ziroeda/designer/src/prefs/settings.js';
import { learnProgress } from '@ziroeda/designer/src/workspace_bridge/handlers.js';
import { UsageEvents } from '@ziroeda/designer/src/telemetry/usage_events.js';

let heard: string[] = [];
beforeEach(() => {
  heard = [];
  SetUsageListener((e, p) => heard.push(`${e}:${p.action}`));
});
afterEach(() => {
  cleanup();
  SetUsageListener(null);
  setGuideOpener(null);
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('the welcome banner', () => {
  it('starts the first board, reported', () => {
    const onStart = vi.fn();
    const onClose = vi.fn();
    render(<WelcomeBanner onStart={onStart} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start building' }));
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(heard).toEqual(['welcome:shown', 'welcome:project']);
  });

  it('closes without starting anything', () => {
    const onStart = vi.fn();
    const onClose = vi.fn();
    render(<WelcomeBanner onStart={onStart} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Hide this message.' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onStart).not.toHaveBeenCalled();
    expect(heard).toEqual(['welcome:shown', 'welcome:close']);
  });
});

describe('the Learn settings', () => {
  it('follow the account, and a closed banner and the progress survive a reload', () => {
    expect([...SETTINGS_SLICES]).toContain('learn');
    const mgr = new SettingsManager();
    expect(mgr.learn).toEqual({ bannerClosed: false, done: {} });
    mgr.updateLearn((s) => {
      s.bannerClosed = true;
      s.done.tour = 2;
    });
    expect(new SettingsManager().learn).toEqual({ bannerClosed: true, done: { tour: 2 } });
  });

  it('of two devices, keep every section finished on either', () => {
    expect(
      finishedInEither({ tour: 0b0001, project: 0b101 }, { tour: 0b0100, project: 0b001, x: 1 }),
    ).toEqual({
      tour: 0b0101,
      project: 0b101,
      x: 1,
    });
  });

  it('reach the workspace from this browser, and only for a path that has begun', async () => {
    expect(await learnProgress(null)).toEqual({});
    new SettingsManager().updateLearn((s) => {
      s.done.project = 3;
    });
    expect(await learnProgress(null)).toEqual({ project: 3 });
    localStorage.setItem('ziroeda.learn', '{broken');
    expect(await learnProgress(null)).toEqual({});
  });

  it('drop what is not a count of sections', () => {
    expect(
      normalizeLearn({ bannerClosed: 1, done: { tour: 3, project: -1, x: 'a', y: 1.5 } }),
    ).toEqual({ bannerClosed: false, done: { tour: 3 } });
    expect(normalizeLearn(null)).toEqual({ bannerClosed: false, done: {} });
    expect(normalizeLearn({ done: [4] })).toEqual({ bannerClosed: false, done: {} });
  });
});

describe('the ?learn flag', () => {
  it('opens a path, or the guide; nothing opens it by itself', () => {
    expect(readLearn('tour', null)).toEqual({ open: true, path: 'tour' });
    expect(readLearn('project', 'tour')).toEqual({ open: true, path: 'project' });
    expect(readLearn('1', null)).toEqual({ open: true, path: null });
    expect(readLearn(null, null)).toEqual({ open: false, path: null });
    expect(readLearn('nonsense', null)).toEqual({ open: false, path: null });
  });
  it('a reload keeps the open path, and 0 leaves the guide out', () => {
    expect(readLearn(null, 'project')).toEqual({ open: true, path: 'project' });
    expect(readLearn('0', 'tour')).toBe('off');
    expect(readLearn(null, '0')).toBe('off');
  });
});

describe('the Help menu', () => {
  const menu = () => standardHelpMenu({ showHotkeys: () => {}, showAbout: () => {} }).items;
  const start = () =>
    menu()
      .find((i) => i.label === 'Getting Started with ZiroEDA')
      ?.action?.();

  it('has one row for beginners: Getting Started opens the guide', () => {
    const page = vi.spyOn(window, 'open').mockReturnValue(null);
    const open = vi.fn();
    setGuideOpener(open);
    expect(menu().filter((i) => /learn/i.test(i.label ?? ''))).toEqual([]);
    start();
    expect(open).toHaveBeenCalledTimes(1);
    expect(page).not.toHaveBeenCalled();
  });

  it('opens the documentation page in a build with no guide', () => {
    const page = vi.spyOn(window, 'open').mockReturnValue(null);
    start();
    expect(page.mock.calls.map((c) => c[0])).toEqual([URL_GETTING_STARTED]);
  });
});

describe('welcome_card in the usage counts', () => {
  it('counts the banner once per page load and every answer each time', () => {
    const sent: string[] = [];
    const events = new UsageEvents(
      (e, p) => sent.push(`${e}:${p.action}`),
      () => 0,
    );
    for (const a of ['shown', 'shown', 'project', 'close', 'close'])
      events.onCommonEvent('welcome', { action: a });
    expect(sent).toEqual([
      'welcome_card:shown',
      'welcome_card:project',
      'welcome_card:close',
      'welcome_card:close',
    ]);
  });
});

describe('the project manager', () => {
  const HOME = readFileSync(join(__dirname, '../../../designer/src/home/HomePage.tsx'), 'utf8');
  it('shows it to everyone, project open or not, until closed, over the launchers', () => {
    expect(HOME).toMatch(
      /const welcome = learnEnabled\(\) && !guideOpen && !settings\.learn\.bannerClosed;/,
    );
    const at = HOME.indexOf('<WelcomeBanner');
    expect(HOME.slice(at - 40, at)).toMatch(/\{welcome && \(\s*$/);
    // In the centre pane: after the file tree's sash, before the launchers.
    expect(HOME.indexOf('className="ze-splitter"')).toBeLessThan(at);
    expect(HOME.indexOf('className="ze-launchers"')).toBeGreaterThan(at);
    expect(HOME.slice(at, at + 260)).toMatch(
      /onStart=\{\(\) => setLearn\(\{ open: true, path: 'project' \}\)\}/,
    );
    expect(HOME.slice(at, at + 260)).toMatch(/onClose=[^/]*s\.bannerClosed = true;/);
    // Opening the guide is not closing the banner: nothing else may put it away.
    const guide = readFileSync(
      join(__dirname, '../../../designer/src/learn/learn_guide.tsx'),
      'utf8',
    );
    expect(guide).not.toContain('bannerClosed');
    expect(HOME.match(/bannerClosed = true/g)).toHaveLength(1);
  });
});
