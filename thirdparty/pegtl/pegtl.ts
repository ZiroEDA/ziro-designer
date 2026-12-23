// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from PEGTL, copyright (c) 2014-2022 Dr. Colin Hirsch and Daniel Frey. See NOTICE.md.
/**
 * `thirdparty/pegtl` (taocpp/PEGTL), the part KiCad's simulator grammars are written in: the rule
 * combinators, `parse_tree::parse` with a selector, and `parse_error`.
 *
 * A PEGTL rule is a type with a static `match`; here it is a {@link RULE} value. A rule a selector
 * can name (`struct modelName : …`) is made with {@link rule}, whose name stands for the type.
 *
 * `match( in, rewind )` keeps PEGTL's rewind_mode: a rule asked to rewind restores the position it
 * started at when it fails, one not asked (the inside of a sequence whose outer rule rewinds, or a
 * `must`) leaves it where it failed. That is visible: `must` raises at the current position, so it
 * decides the column a parse error names.
 */

/** `tao::pegtl::parse_error`: what() is `source:line:column: message`. */
export class parse_error extends Error {
  constructor(aMessage: string, aSource: string, aLine: number, aColumn: number) {
    super(`${aSource}:${aLine}:${aColumn}: ${aMessage}`);
    this.name = 'parse_error';
  }

  what(): string {
    return this.message;
  }
}

/** `tao::pegtl::parse_tree::node`. */
export class node {
  readonly children: node[] = [];

  constructor(
    readonly type: string,
    private readonly m_input: string,
    private readonly m_begin: number,
    public m_end: number,
  ) {}

  is_type(aType: string): boolean {
    return this.type === aType;
  }

  string(): string {
    return this.m_input.slice(this.m_begin, this.m_end);
  }
}

/** `tao::pegtl::string_input` with the parse tree's state beside it. */
export class INPUT {
  pos = 0;
  children: node[] = [];

  constructor(
    readonly text: string,
    readonly source: string,
    readonly selector: ReadonlySet<string>,
  ) {}

  raise(aMessage: string): never {
    const before = this.text.slice(0, this.pos);
    const lineStart = before.lastIndexOf('\n') + 1;
    const line = before.split('\n').length;
    // PEGTL counts bytes, so a multi-byte character before the error widens the column.
    const column = new TextEncoder().encode(before.slice(lineStart)).length + 1;

    throw new parse_error(aMessage, this.source, line, column);
  }
}

export type RULE = (aIn: INPUT, aRewind: boolean) => boolean;

/** Run `aBody`; on failure drop the nodes it made, and go back when asked to. */
function guarded(aIn: INPUT, aRewind: boolean, aBody: () => boolean): boolean {
  const pos = aIn.pos;
  const count = aIn.children.length;

  if (aBody()) return true;

  aIn.children.length = count;

  if (aRewind) aIn.pos = pos;

  return false;
}

/** A named rule: when the selector holds its name, a match makes a node. */
export function rule(aName: string, aRule: RULE): RULE {
  return (aIn, aRewind) => {
    if (!aIn.selector.has(aName)) return aRule(aIn, aRewind);

    const outer = aIn.children;
    const begin = aIn.pos;

    aIn.children = [];

    try {
      if (!aRule(aIn, aRewind)) return false;

      const made = new node(aName, aIn.text, begin, aIn.pos);
      made.children.push(...aIn.children);
      outer.push(made);
      return true;
    } finally {
      aIn.children = outer;
    }
  };
}

export const seq = (...aRules: RULE[]): RULE => {
  if (aRules.length === 1) return aRules[0]!;

  return (aIn, aRewind) =>
    guarded(aIn, aRewind, () => {
      for (const r of aRules) if (!r(aIn, false)) return false;
      return true;
    });
};

export const sor =
  (...aRules: RULE[]): RULE =>
  (aIn, aRewind) => {
    const last = aRules.length - 1;

    for (let i = 0; i < last; i++) if (aRules[i]!(aIn, true)) return true;

    return aRules[last]!(aIn, aRewind);
  };

export const opt = (...aRules: RULE[]): RULE => {
  const r = seq(...aRules);

  return (aIn) => {
    r(aIn, true);
    return true;
  };
};

export const star = (...aRules: RULE[]): RULE => {
  const r = seq(...aRules);

  return (aIn) => {
    for (;;) {
      const pos = aIn.pos;

      // PEGTL would spin forever on a match that consumes nothing; its grammars never have one.
      if (!r(aIn, true) || aIn.pos === pos) return true;
    }
  };
};

export const plus = (...aRules: RULE[]): RULE => {
  const r = seq(...aRules);
  const rest = star(r);

  return (aIn, aRewind) => r(aIn, aRewind) && rest(aIn, false);
};

export const at = (...aRules: RULE[]): RULE => {
  const r = seq(...aRules);

  return (aIn) => {
    const pos = aIn.pos;
    const count = aIn.children.length;
    const matched = r(aIn, true);

    aIn.pos = pos;
    aIn.children.length = count;
    return matched;
  };
};

export const not_at = (...aRules: RULE[]): RULE => {
  const r = at(...aRules);

  return (aIn) => !r(aIn, true);
};

/** `list< R, S >`: R ( S R )*. */
export const list = (aRule: RULE, aSep: RULE): RULE => seq(aRule, star(aSep, aRule));

/** `until< R >` consumes anything up to and including R; `until< R, S >` only S. */
export const until = (aEnd: RULE, ...aRules: RULE[]): RULE => {
  const step = aRules.length === 0 ? any : seq(...aRules);

  return (aIn, aRewind) =>
    guarded(aIn, aRewind, () => {
      while (!aEnd(aIn, true)) {
        const pos = aIn.pos;
        if (!step(aIn, false) || aIn.pos === pos) return false;
      }

      return true;
    });
};

/** `must< R >`, with the message the grammar's control gives R. */
export const must =
  (aRule: RULE, aMessage = ''): RULE =>
  (aIn) => {
    if (!aRule(aIn, false)) aIn.raise(aMessage);
    return true;
  };

/** `if_must< C, … >`: once C matched, the rest (each already a {@link must}) has to. */
export const if_must = (aCond: RULE, ...aRest: RULE[]): RULE => seq(aCond, ...aRest);

const character =
  (aTest: (aChar: string) => boolean): RULE =>
  (aIn) => {
    const c = aIn.text[aIn.pos];

    if (c === undefined || !aTest(c)) return false;

    aIn.pos++;
    return true;
  };

export const any: RULE = character(() => true);
export const one = (...aChars: string[]): RULE => character((c) => aChars.includes(c));
export const not_one = (...aChars: string[]): RULE => character((c) => !aChars.includes(c));
export const digit: RULE = character((c) => c >= '0' && c <= '9');
export const alpha: RULE = character((c) => /[A-Za-z]/.test(c));
export const alnum: RULE = character((c) => /[A-Za-z0-9]/.test(c));
export const space: RULE = one(' ', '\n', '\r', '\t', '\v', '\f');

const identifier_first: RULE = character((c) => /[A-Za-z_]/.test(c));
const identifier_other: RULE = character((c) => /[A-Za-z0-9_]/.test(c));

export const identifier: RULE = seq(identifier_first, star(identifier_other));

/** `string< … >`. */
export const string =
  (aText: string): RULE =>
  (aIn) => {
    if (!aIn.text.startsWith(aText, aIn.pos)) return false;

    aIn.pos += aText.length;
    return true;
  };

/** `TAO_PEGTL_ISTRING`: ASCII case-insensitive. */
export const istring = (aText: string): RULE => {
  const wanted = aText.toLowerCase();

  return (aIn) => {
    if (aIn.text.slice(aIn.pos, aIn.pos + wanted.length).toLowerCase() !== wanted) return false;

    aIn.pos += wanted.length;
    return true;
  };
};

export const eof: RULE = (aIn) => aIn.pos >= aIn.text.length;
/** The default `eol::lf_crlf`. */
export const eol: RULE = sor(string('\n'), string('\r\n'));
export const eolf: RULE = sor(eof, eol);

/** `parse_tree::parse< Grammar, Selector >`: the root node, or null when the grammar fails. */
export function parse(
  aGrammar: RULE,
  aText: string,
  aSource: string,
  aSelector: ReadonlySet<string> = new Set(),
): node | null {
  const input = new INPUT(aText, aSource, aSelector);

  if (!aGrammar(input, false)) return null;

  const root = new node('', aText, 0, input.pos);
  root.children.push(...input.children);
  return root;
}
