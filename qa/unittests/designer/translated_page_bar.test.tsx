// @vitest-environment happy-dom
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The offer of the interface's own translation when the browser is translating the page
 * (designer/src/ui/page_translation.ts, TranslatedPageBar.tsx). A class in Thailand read the
 * designer through Chrome's translator while KiCad's Thai catalog sat in Preferences > Set
 * Language: their lab browsers say English.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { languageForLocales } from '@ziroeda/common/pgm_base.js';
import { SetUsageListener } from '@ziroeda/common/usage_hooks.js';
import {
  languageToOffer,
  subscribePageTranslation,
  translatedTo,
} from '@ziroeda/designer/src/ui/page_translation.js';
import { TranslatedPageBar } from '@ziroeda/designer/src/ui/TranslatedPageBar.js';
import { settings } from '@ziroeda/designer/src/prefs/settings.js';
import { DEFAULT_LANGUAGE } from '@ziroeda/common/pgm_base.js';

const html = document.documentElement;

/** What Chrome's translator does to the root when it translates the page into \a aLang. */
function translatePage(aLang: string): void {
  html.classList.add('translated-ltr');
  html.setAttribute('lang', aLang);
}

function untranslate(): void {
  html.classList.remove('translated-ltr', 'translated-rtl');
  html.setAttribute('lang', 'en');
}

const english = languageForLocales(['en']);
const thai = languageForLocales(['th']);

beforeEach(() => {
  untranslate();
  settings.updateCommon((c) => {
    c.system.language = DEFAULT_LANGUAGE;
  });
});
afterEach(() => {
  cleanup();
  untranslate();
  SetUsageListener(null);
});

describe('translatedTo', () => {
  it("reads the translator's mark and target, and nothing else", () => {
    expect(translatedTo(html)).toBeNull();
    // The interface sets lang itself (pgm_language.ts): a lang alone is no translation.
    html.setAttribute('lang', 'th');
    expect(translatedTo(html)).toBeNull();
    translatePage('th');
    expect(translatedTo(html)).toBe('th');
    html.classList.replace('translated-ltr', 'translated-rtl');
    html.setAttribute('lang', 'ar');
    expect(translatedTo(html)).toBe('ar');
    html.removeAttribute('lang');
    expect(translatedTo(html)).toBeNull();
  });

  it('tells a subscriber when the mark comes and goes', async () => {
    const seen = vi.fn();
    const off = subscribePageTranslation(seen);
    translatePage('th');
    await Promise.resolve();
    expect(seen).toHaveBeenCalled();
    off();
    seen.mockClear();
    untranslate();
    await Promise.resolve();
    expect(seen).not.toHaveBeenCalled();
  });
});

describe('languageToOffer', () => {
  it('offers the catalog KiCad has for the target, unless the interface is in it', () => {
    expect(languageToOffer('th', english)?.catalog).toBe('th');
    expect(languageToOffer('th-TH', english)?.catalog).toBe('th');
    expect(languageToOffer('th', thai)).toBeNull();
    expect(languageToOffer('pt-BR', english)?.catalog).toBe('pt_BR');
    expect(languageToOffer('zh-TW', english)?.catalog).toBe('zh_TW');
  });

  it('offers English only for an English target, and nothing for a language we lack', () => {
    expect(languageToOffer('en-GB', thai)?.catalog).toBe('en');
    expect(languageToOffer('en', english)).toBeNull();
    expect(languageToOffer('xx', english)).toBeNull();
    expect(languageToOffer('xx', thai)).toBeNull();
  });
});

describe('TranslatedPageBar', () => {
  it('stays away until the page is translated, then offers the catalog by its own name', async () => {
    render(<TranslatedPageBar reload={() => {}} />);
    expect(screen.queryByRole('status')).toBeNull();
    await act(async () => translatePage('th'));
    expect(screen.getByRole('status').textContent).toContain('ภาษาไทย');
  });

  it('Switch stores the language as Set Language does, then reloads', () => {
    translatePage('th');
    const reload = vi.fn();
    const events: [string, Record<string, unknown>][] = [];
    SetUsageListener((e, p) => events.push([e, p]));
    render(<TranslatedPageBar reload={reload} />);

    fireEvent.click(screen.getByRole('button', { name: /ภาษาไทย/ }));

    expect(settings.common.system.language).toBe('ภาษาไทย');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(events).toEqual([
      ['translate_bar', { action: 'shown', lang: 'th' }],
      ['translate_bar', { action: 'switch', lang: 'th' }],
    ]);
  });

  it('closes for the page', () => {
    translatePage('th');
    const { unmount } = render(<TranslatedPageBar reload={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Hide this message.' }));
    expect(screen.queryByRole('status')).toBeNull();
    unmount();
  });

  it('stays closed for the page when the translation is turned off and on again', async () => {
    translatePage('th');
    render(<TranslatedPageBar reload={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Hide this message.' }));
    await act(async () => untranslate());
    await act(async () => translatePage('th'));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('is not offered when the interface already speaks the language', () => {
    translatePage('th');

    settings.updateCommon((c) => {
      c.system.language = 'ภาษาไทย';
    });
    render(<TranslatedPageBar reload={() => {}} />);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
