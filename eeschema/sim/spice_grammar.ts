// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/spice_grammar.h`: SPICE source as KiCad reads it - `.model`, `.subckt`,
 * `.include`, comments and line continuations; everything else is a line to skip.
 */
import {
  any,
  at,
  digit,
  eol,
  eolf,
  identifier,
  if_must,
  istring,
  list,
  must,
  not_at,
  not_one,
  one,
  opt,
  plus,
  type RULE,
  rule,
  seq,
  sor,
  space,
  star,
  string,
  until,
} from '@ziroeda/pegtl';

const garbage = plus(one(' ', '\t', '=', '(', ')', ','));
const leaders = plus(one(' ', '\t'));
const trailers = plus(one(' ', '\t', '\v', '\f'));
const garbageOrEolf = sor(garbage, eolf);

// NOTE: In Ngspice, a '$' opening a comment must be preceded by ' ', ',', or '\t'. Upstream does
// not implement that.
const eolfCommentStart = sor(one(';', '$'), string('//'));
const eolfComment = seq(eolfCommentStart, until(eolf));
const commentLine = seq(opt(garbage), one('*'), until(eolf));

const newline = seq(sor(eolf, eolfComment), not_at(one('+')));

const backslashContinuation = seq(string('\\\\'), opt(trailers), eolf);
const commentBackslashContinuation = seq(
  eolfCommentStart,
  star(not_at(eolf), not_at(string('\\\\'), opt(trailers), eolf), any),
  string('\\\\'),
  opt(trailers),
  eolf,
);
const plusContinuation = seq(sor(eolf, eolfComment), star(commentLine), opt(leaders), one('+'));
const continuation = seq(
  opt(garbage),
  sor(backslashContinuation, commentBackslashContinuation, plusContinuation),
  opt(garbage),
);

/** Token separator. */
const sep = sor(plus(continuation), garbage);

const modelName = rule('modelName', plus(not_at(garbageOrEolf), any));
const dotModelType = rule(
  'dotModelType',
  sor(
    // VDMOS models have a special syntax.
    seq(istring('vdmos'), sep, sor(istring('nchan'), istring('pchan'))),
    plus(not_at(garbageOrEolf), any),
  ),
);

const vectorExpr = seq(one('['), star(not_one(']')), one(']'));
const bracedExpr = seq(one('{'), star(not_one('}')), one('}'));

// Ngspice has some heuristic logic to allow + and - in tokens.
const tokenStart = seq(
  opt(one('+', '-')),
  opt(star(sor(digit, one('.'))), one('e', 'E'), opt(one('+', '-'))),
);
const tokenChar = seq(
  not_at(eolf),
  not_at(backslashContinuation),
  not_one(' ', '\t', '=', '(', ')', ',', ';'),
);
const token = seq(tokenStart, star(tokenChar));

// Param names cannot be `token` because LTspice models contain spurious values without parameter
// names, which we need to skip, and because tokens can include a very limited subset of un-braced
// expressions
const param = rule('param', identifier);
const paramValue = rule('paramValue', sor(bracedExpr, vectorExpr, token));
const paramValuePair = seq(param, sep, paramValue);
const paramValuePairs = list(paramValuePair, sep);

// A CPL parameter value is a whitespace-separated list of atoms. The lookahead stops the list
// before a following "name=" so a bare value does not swallow the next parameter.
const cplSep = opt(leaders);
const cplTokenValue = seq(not_at(identifier, opt(leaders), one('=')), tokenStart, plus(tokenChar));
const cplParamValue = list(sor(bracedExpr, vectorExpr, cplTokenValue), cplSep);
const cplParamValuePairs = list(seq(param, sep, cplParamValue), sep);

const mustNewline = must(newline, 'expected newline');
const mustSep = must(
  sep,
  "expected token separator (one or more whitespace, parenthesis, '=', ',', or line continuation)",
);
const mustModelName = must(modelName, 'expected model name');

const dotModelAko = rule(
  'dotModelAko',
  seq(
    opt(sep),
    if_must(
      seq(istring('.model'), sep, modelName, sep, istring('ako:')),
      opt(sep),
      mustModelName,
      opt(sep, dotModelType),
      opt(sep, paramValuePairs),
      opt(sep),
      mustNewline,
    ),
  ),
);

const dotModelCPL = rule(
  'dotModelCPL',
  seq(
    opt(sep),
    if_must(
      seq(istring('.model'), sep, modelName, sep, istring('CPL'), at(garbageOrEolf)),
      opt(sep, cplParamValuePairs),
      opt(sep),
      mustNewline,
    ),
  ),
);

const dotModel = rule(
  'dotModel',
  seq(
    opt(sep),
    if_must(
      istring('.model'),
      mustSep,
      mustModelName,
      mustSep,
      must(dotModelType, 'expected model type'),
      opt(sep, paramValuePairs),
      opt(sep),
      mustNewline,
    ),
  ),
);

const dotSubcktParamValuePair = seq(
  not_at(eolfComment),
  param,
  star(space),
  opt(plusContinuation),
  one('='),
  opt(plusContinuation),
  star(space),
  paramValue,
);
const dotSubcktParamsStart = sor(istring('params:'), seq(newline, istring('.param')));
const dotSubcktParams = rule(
  'dotSubcktParams',
  seq(opt(dotSubcktParamsStart), opt(sep), list(dotSubcktParamValuePair, sep)),
);
const dotSubcktPinName = rule(
  'dotSubcktPinName',
  seq(not_at(dotSubcktParams), not_at(eolfComment), plus(not_at(space), any)),
);
const dotSubcktPinSequence = list(dotSubcktPinName, sep);
const dotSubcktEnd = seq(opt(sep), istring('.ends'), until(newline));

const dotSubckt = rule(
  'dotSubckt',
  seq(
    opt(sep),
    if_must(
      istring('.subckt'),
      mustSep,
      mustModelName,
      opt(sep, dotSubcktPinSequence),
      opt(sep, dotSubcktParams),
      opt(sep),
      mustNewline,
      must(
        // spiceUnit is defined below; subcircuits nest
        until(dotSubcktEnd, (aIn, aRewind) => spiceUnit(aIn, aRewind)),
        'expected (possibly empty) sequence of Spice lines followed by an .ends line',
      ),
    ),
  ),
);

const modelUnit = rule(
  'modelUnit',
  seq(star(commentLine), sor(dotModelAko, dotModelCPL, dotModel, dotSubckt)),
);

const dotControl = seq(opt(sep), istring('.control'), until(istring('.endc')), until(newline));
const dotTitle = seq(opt(sep), istring('.title'), sep, star(not_at(newline), any), newline);

const dotInclude = rule(
  'dotInclude',
  seq(
    opt(sep),
    istring('.inc'),
    star(not_at(garbageOrEolf), any),
    sep,
    sor(
      seq(one('"'), rule('dotIncludePathWithoutQuotes', star(not_one('"'))), one('"')),
      seq(one("'"), rule('dotIncludePathWithoutApostrophes', star(not_one("'"))), one("'")),
      rule('dotIncludePath', star(not_at(newline), any)),
    ),
    opt(sep),
    newline,
  ),
);

const dotLine = seq(opt(sep), one('.'), until(newline));
const kLine = seq(
  opt(sep),
  one('K'),
  until(sep),
  one('L'),
  until(sep),
  one('L'),
  until(sep),
  until(newline),
);
const unknownLine = seq(plus(not_at(newline), any), until(newline));

const spiceUnit: RULE = sor(
  modelUnit,
  dotControl,
  dotTitle,
  dotInclude,
  dotLine,
  kLine,
  eol, // Empty line. This is necessary to terminate on EOF.
  unknownLine,
);

export const spiceUnitGrammar: RULE = must(
  spiceUnit,
  'expected Spice directive, item, subcircuit definitions, or empty or commented-out line',
);
export const spiceSourceGrammar: RULE = star(spiceUnit);
