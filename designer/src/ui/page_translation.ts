// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * Not KiCad's: noticing the browser translating the page, so the interface can offer its own
 * translation instead.
 *
 * The designer's steadiest users read it through Chrome's "Translate this page" into Thai while
 * KiCad's own Thai catalog sat one menu away (Preferences > Set Language): their lab browsers say
 * English, so the interface opens in English. Machine translation renders KiCad's terms poorly,
 * and it rewrites the page under React (see translate_guard.ts).
 *
 * Chrome marks a page it has translated: `<html class="translated-ltr" lang="th">` - the class
 * (`translated-rtl` for a right-to-left target) and the target language, written over the
 * `lang` the interface set (pgm_language.ts). Nothing else here changes that class.
 */
import { type LanguageDescr, languageForLocales } from '@ziroeda/common/pgm_base.js';

/** The root element's two marks. */
type Root = Pick<Element, 'getAttribute'> & { classList: Pick<DOMTokenList, 'contains'> };

/** The language the browser's translator has put the page in, or null when it has not. */
export function translatedTo(aRoot: Root): string | null {
  if (!aRoot.classList.contains('translated-ltr') && !aRoot.classList.contains('translated-rtl'))
    return null;

  const lang = aRoot.getAttribute('lang')?.trim();

  return lang ? lang : null;
}

/** Call \a aOnChange whenever the translator marks or unmarks \a aRoot; returns the unsubscribe. */
export function subscribePageTranslation(
  aOnChange: () => void,
  aRoot: Element | null = typeof document === 'undefined' ? null : document.documentElement,
): () => void {
  if (!aRoot || typeof MutationObserver === 'undefined') return () => {};

  const observer = new MutationObserver(aOnChange);
  observer.observe(aRoot, { attributes: true, attributeFilter: ['class', 'lang'] });

  return () => observer.disconnect();
}

/**
 * Our translation to offer for a page the browser translated into \a aTag, while the interface
 * is in \a aCurrent: the language KiCad has a catalog for, unless the interface is already in
 * it. Null when we have none - a tag nothing matches resolves to English, which is offered only
 * for an English target.
 */
export function languageToOffer(aTag: string, aCurrent: LanguageDescr): LanguageDescr | null {
  const offer = languageForLocales([aTag]);

  if (offer.catalog === 'en' && !/^en(?:[-_]|$)/i.test(aTag)) return null;
  if (offer.catalog === aCurrent.catalog) return null;

  return offer;
}
