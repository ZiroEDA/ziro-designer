// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * Not KiCad's: the bar that offers the interface's own translation when the browser is
 * translating the page (page_translation.ts says why).
 *
 * It is WX_INFOBAR's strip, floated over whichever view is up - the launcher and the sign-in
 * wall have no strip of their own, and they are where a class starts. Switching stores the
 * language as Preferences > Set Language does, then reloads: the translator has already
 * replaced the page's text, so only a fresh page shows the catalog's, and a page that loads in
 * that language gives the browser nothing to translate. Pending saves flush on the reload's
 * `pagehide` (home/flush_on_hide.ts).
 */
import { useEffect, useState, useSyncExternalStore, type JSX } from 'react';
import { effectiveLanguage } from '@ziroeda/common/pgm_base.js';
import { NoteUsage } from '@ziroeda/common/usage_hooks.js';
import { Infobar } from '@ziroeda/common/widgets/wx_infobar.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import { settings } from '../prefs/settings.js';
import { useCommonSettings } from '../prefs/useSettings.js';
import { languageToOffer, subscribePageTranslation, translatedTo } from './page_translation.js';
import './translated_page_bar.css';

const browserLocales = (): readonly string[] =>
  typeof navigator === 'undefined'
    ? []
    : navigator.languages?.length
      ? navigator.languages
      : [navigator.language];

export function TranslatedPageBar({
  reload = () => window.location.reload(),
}: {
  /** The page reload that follows a switch; a test stands in for it. */
  reload?: () => void;
}): JSX.Element | null {
  const target = useSyncExternalStore(subscribePageTranslation, () =>
    typeof document === 'undefined' ? null : translatedTo(document.documentElement),
  );
  const common = useCommonSettings();
  const offer = target
    ? languageToOffer(target, effectiveLanguage(common.system.language, browserLocales()))
    : null;
  const [closed, setClosed] = useState(false);
  const shown = offer !== null && !closed;
  const catalog = offer?.catalog ?? '';

  useEffect(() => {
    if (shown) NoteUsage('translate_bar', { action: 'shown', lang: catalog });
  }, [shown, catalog]);

  if (!shown) return null;

  return (
    <Infobar
      className="ze-translated-page-bar"
      icon="information"
      message={wxFormat(_('ZiroEDA has its own %s translation.'), offer.label)}
      actionLabel={wxFormat(_('Switch to %s'), offer.label)}
      onAction={() => {
        NoteUsage('translate_bar', { action: 'switch', lang: catalog });
        settings.updateCommon((c) => {
          c.system.language = offer.label;
        });
        reload();
      }}
      closable
      onClose={() => {
        NoteUsage('translate_bar', { action: 'close', lang: catalog });
        setClosed(true);
      }}
    />
  );
}
