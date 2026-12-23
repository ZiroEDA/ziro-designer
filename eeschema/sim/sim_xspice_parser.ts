// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/sim_xspice_parser.h` (`SIM_XSPICE_PARSER_GRAMMAR`): the Sim.NodesFormat field, which
 * says how an XSPICE model's nodes are written - `%d [~? ?] %vd [? ?]`.
 *
 * - spaces are allowed everywhere in any number, and () are treated as separators
 * - ~ can only be before ?, and ~~ is not allowed
 * - [] can enclose as many '?' with modifiers as we want; nested vectors are not allowed
 * - we want at least one node '?'
 */
import {
  at,
  if_must,
  istring,
  must,
  not_at,
  one,
  opt,
  plus,
  rule,
  seq,
  sor,
  space,
  star,
  string,
  until,
} from '@ziroeda/pegtl';

const nodeName = rule('nodeName', one('?'));
const squareBracketO = rule('squareBracketO', one('['));
const squareBracketC = rule('squareBracketC', one(']'));
const invertionDigital = rule('invertionDigital', one('~'));
const sep = opt(plus(sor(space, one('('), one(')'))));

const invertionSeparated = seq(sep, invertionDigital, sep);
const portInversionDouble = if_must(
  invertionSeparated,
  must(not_at(invertionSeparated), "'~~' is not supported."),
);
const portInversionVector = if_must(
  portInversionDouble,
  must(not_at(squareBracketO), "'~[' not supported."),
);
const portInversion = if_must(
  portInversionVector,
  must(not_at(one('%')), "'~ %%d' not supported, consider changing to '%%d ~'."),
);

const portModifiersSingleNames = sor(
  istring('vnam'),
  string('v'),
  istring('i'),
  istring('g'),
  istring('h'),
  istring('d'),
);
const portModifierDifferentialNames = sor(
  istring('vd'),
  istring('id'),
  istring('gd'),
  istring('hd'),
);

const portModifierDigital = rule('portModifierDigital', seq(one('%'), sep, istring('d')));
const portModifiersSingle = rule(
  'portModifiersSingle',
  seq(one('%'), sep, portModifiersSingleNames),
);
const portModifiersDifferential = rule(
  'portModifiersDifferential',
  seq(one('%'), sep, portModifierDifferentialNames),
);
const validPortTypes = until(
  if_must(
    one('%'),
    must(sep),
    must(
      sor(portModifierDifferentialNames, portModifiersSingleNames, istring('d')),
      "Port type is invalid. '%%' needs to be followed by a valid name.",
    ),
  ),
);

const nodeNameSeparated = seq(sep, nodeName, sep);
const nodeDigital = seq(sep, opt(portModifierDigital), opt(portInversion), plus(nodeNameSeparated));
const nodeSingle = seq(
  sep,
  if_must(
    portModifiersSingle,
    must(sep),
    must(
      plus(nodeNameSeparated),
      "Port type is invalid. '%%' needs to be followed by a valid name and a '?'.",
    ),
  ),
);
const nodeDifferential = seq(
  sep,
  if_must(
    portModifiersDifferential,
    must(sep),
    must(
      seq(nodeNameSeparated, plus(nodeNameSeparated)),
      "Differential ports need two nodes, and '~' is not supported for those nodes. Also check " +
        'if port modifier name is valid.',
    ),
  ),
);
const nodeSequence = sor(nodeDifferential, nodeDigital, nodeSingle);

const vectorPattern = if_must(
  squareBracketO,
  must(until(squareBracketC, nodeSequence), 'Vectors [ must be closed ] and not nested.'),
);
const vectorExpr = seq(
  opt(portModifierDigital),
  opt(portModifiersDifferential),
  opt(portModifiersSingle),
  sep,
  vectorPattern,
);

export const nodeSequenceGrammar = seq(
  must(at(star(validPortTypes))),
  must(sep),
  must(
    plus(sor(vectorExpr, nodeSequence)),
    "Expected at least one '?', are all modifiers and vectors correct?",
  ),
  must(not_at(squareBracketC), 'Vector is either empty, open or nested.'),
);

/** `spiceUnitSelector`. */
export const spiceUnitSelector: ReadonlySet<string> = new Set([
  'squareBracketO',
  'portModifierDigital',
  'portModifiersSingle',
  'portModifiersDifferential',
  'invertionDigital',
  'squareBracketC',
  'nodeName',
]);
