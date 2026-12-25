// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * ZIRO: the ZIRO Parts tab's search. One box finds categories, types and parts together, and reads
 * a value as the quantity it is: "0.1uF" finds 100nF, "4k7" finds 4.7kΩ, "ceramic 100nF 0603" is a
 * type, a value and a size. Not KiCad's: its chooser matches text (EDA_COMBINED_MATCHER).
 */
import type { ZIRO_CATEGORY, ZIRO_ROW } from './ziro_parts.js';

const PREFIX: Record<string, number> = {
  p: 1e-12,
  n: 1e-9,
  u: 1e-6,
  m: 1e-3,
  k: 1e3,
  K: 1e3,
  M: 1e6,
  G: 1e9,
};

export interface QUANTITY {
  value: number;
  /** 'F', 'V', 'Ω'...; '' when the text gave none ("10k", "100n"). */
  unit: string;
  /** Whether the text said more than bare digits, so it can only be a quantity. */
  marked: boolean;
}

/** µ (both code points) as u, Ω (both) and "ohm(s)" as Ω. */
const plain = (s: string): string =>
  s.replace(/[µμ]/g, 'u').replace(/Ω/g, 'Ω').replace(/ohms?/gi, 'Ω');

const UNIT: Record<string, string> = {
  f: 'F',
  h: 'H',
  v: 'V',
  a: 'A',
  w: 'W',
  hz: 'Hz',
  Ω: 'Ω',
  ω: 'Ω',
};

/** \a aText as one quantity, or null: "100nF", "0.1uf", "±10%" is not one, "4k7", "0R1", "10k". */
export function parseQuantity(aText: string): QUANTITY | null {
  const text = plain(aText.trim());
  // "4k7", "2n2", "0R1": the letter stands where the point is.
  const infix = /^(\d+)([pnumkKMGR])(\d+)(F|H|V|A|W|Ω)?$/i.exec(text);
  if (infix) {
    const letter = infix[2]!;
    const scale = /^r$/i.test(letter) ? 1 : (PREFIX[letter] ?? PREFIX[letter.toLowerCase()]);
    const unit = /^r$/i.test(letter) ? 'Ω' : (UNIT[(infix[4] ?? '').toLowerCase()] ?? '');
    if (scale) return { value: Number(`${infix[1]}.${infix[3]}`) * scale, unit, marked: true };
  }
  const m = /^(\d+(?:\.\d+)?|\.\d+)\s*([pnumkKMG]?)(F|H|V|A|W|Ω|Hz|R)?$/i.exec(text);
  if (!m) return null;
  const letter = m[2]!;
  const scale = letter ? (PREFIX[letter] ?? PREFIX[letter.toLowerCase()] ?? 1) : 1;
  const u = (m[3] ?? '').toLowerCase();
  return {
    value: Number(m[1]) * scale,
    unit: u === 'r' ? 'Ω' : (UNIT[u] ?? ''),
    marked: !!(letter || u),
  };
}

const same = (a: QUANTITY, b: QUANTITY): boolean =>
  Math.abs(a.value - b.value) <= 1e-3 * Math.max(a.value, b.value) &&
  (!a.unit || !b.unit || a.unit === b.unit);

const fold = (s: string): string => plain(s).toLowerCase();

/** The words of a query. "10 uF" and "50 V" are one word each. */
export function queryWords(aQuery: string): string[] {
  return plain(aQuery)
    .replace(/(\d)\s+((?:[pnumkKMG]?(?:F|H|V|A|W|Ω|Hz))(?=\s|$))/gi, '$1$2')
    .split(/[\s,;]+/)
    .filter(Boolean);
}

interface INDEXED {
  part: ZIRO_ROW;
  mpn: string;
  /** Part number, ZIRO number, maker, package and description, folded: a word is found in it. */
  text: string;
  /** Category and type names and their other names: a word starts one of these. */
  names: string[];
  quantities: QUANTITY[];
}

/** Whether \a aWord begins one of \a aNames; a plural "s" on either is ignored. */
const startsName = (aWord: string, aNames: readonly string[]): boolean => {
  const w = aWord.length > 3 ? aWord.replace(/s$/, '') : aWord;
  return w.length > 1 && aNames.some((n) => n.startsWith(w));
};

export class ZIRO_SEARCH {
  private readonly m_parts: INDEXED[] = [];
  /** By type, "capacitors/ceramic". */
  private readonly m_names = new Map<string, string[]>();

  constructor(aCategories: readonly ZIRO_CATEGORY[]) {
    const words = (...s: (string | undefined)[]): string[] =>
      fold(s.filter(Boolean).join(' '))
        .split(/[^a-z0-9Ω]+/)
        .filter(Boolean);
    for (const c of aCategories)
      for (const s of c.subs)
        this.m_names.set(`${c.slug}/${s.slug}`, words(c.name, c.keywords, s.name, s.keywords));
  }

  /** \a aParts can be found from now on. */
  Add(aParts: readonly ZIRO_ROW[]): void {
    for (const part of aParts)
      this.m_parts.push({
        part,
        mpn: fold(part.mpn),
        text: fold([part.mpn, part.zid, part.maker, part.size, part.description].join(' ')),
        names: this.m_names.get(`${part.category}/${part.sub}`) ?? [],
        quantities: part.specs.map(([, v]) => parseQuantity(v)).filter((q) => q !== null),
      });
  }

  /**
   * The parts every word of \a aQuery finds, the best first: the very part number, then part
   * numbers that start with it, then what is in stock, each in the catalogue's own order (which is
   * how much a part is used). An empty query is every part, in that order.
   */
  Find(aQuery: string): ZIRO_ROW[] {
    const words = queryWords(aQuery).map((w) => ({ text: fold(w), quantity: parseQuantity(w) }));
    if (words.length === 0) return this.m_parts.map((p) => p.part);

    const whole = fold(aQuery.trim());
    const rank = (p: INDEXED): number =>
      p.mpn === whole ? 0 : p.mpn.startsWith(whole) ? 1 : p.part.in_stock === false ? 3 : 2;

    return this.m_parts
      .filter((p) =>
        words.every(({ text, quantity }) => {
          if (quantity?.marked)
            return p.quantities.some((q) => same(q, quantity)) || p.mpn.startsWith(text);
          return p.text.includes(text) || startsName(text, p.names);
        }),
      )
      .map((p, i) => ({ part: p.part, rank: rank(p), i }))
      .sort((a, b) => a.rank - b.rank || a.i - b.i)
      .map((r) => r.part);
  }
}
