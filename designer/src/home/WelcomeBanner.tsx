// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The welcome banner in the project manager. ZiroEDA only: one WX_INFOBAR line that offers the
 * Learn guide's first board. Everyone sees it, except while the guide is open, until they close it,
 * once per account (the `learn` settings); Help > Getting Started opens the guide after that.
 */
import { useEffect, type JSX } from 'react';
import { Infobar } from '@ziroeda/common/widgets/wx_infobar.js';
import { NoteUsage } from '@ziroeda/common/usage_hooks.js';
import { _ } from '@ziroeda/wx/translation.js';

export function WelcomeBanner({
  onStart,
  onClose,
}: {
  onStart: () => void;
  onClose: () => void;
}): JSX.Element {
  // The usage counts learn that the banner was seen, and what each visitor did with it.
  useEffect(() => NoteUsage('welcome', { action: 'shown' }), []);
  const act = (action: string, run: () => void) => (): void => {
    NoteUsage('welcome', { action });
    run();
  };
  return (
    <Infobar
      icon="information"
      message={_('New here? Build your first board, guided all the way to production.')}
      actionLabel={_('Start building')}
      onAction={act('project', onStart)}
      closable
      onClose={act('close', onClose)}
    />
  );
}
