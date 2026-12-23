// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * KiCad's qa/tests/common/libeval/test_numeric_evaluator.cpp, case for case, and the SI prefixes of
 * unscaled values, which it does not cover: read from getToken() and grammar.lemon.
 */
import { NUMERIC_EVALUATOR } from '@ziroeda/common/libeval/numeric_evaluator.js';
import { describe, expect, it } from 'vitest';

describe('NUMERIC_EVALUATOR in millimetres', () => {
  it('sets, gets, removes and clears variables', () => {
    const e = new NUMERIC_EVALUATOR('mm');
    const run = (text: string) => {
      e.Process(text);
      return e.Result();
    };

    e.SetVar('MoL', 42);
    expect(run('1 + MoL')).toBe('43');
    expect(e.GetVar('MoL')).toBe(42);
    e.SetVar('MoL', 422);
    expect(run('1 + MoL')).toBe('423');
    e.SetVar('pi', 3.14);
    expect(e.GetVar('pi')).toBe(3.14);
    e.RemoveVar('pi');
    expect(e.GetVar('pi')).toBe(0);
    e.SetVar('piish', 3.1);
    e.Clear();
    expect(run('1 + MoL + piish')).toBe('426.1');
    e.ClearVar();
    expect(e.GetVar('MoL')).toBe(0);
  });

  it.each([
    ['', '0'],
    ['1', '1'],
    ['1.5', '1.5'],
    ['1,5', '1.5'],
    ['1;', 'NaN'],
    ['1mm', '1'],
    ['1in', '25.4'],
    ['1 in', '25.4'],
    ['1+2', '3'],
    ['1 + 10mm + 1" + 1.5in + 500mil', '87.2'],
    ['   1 +     2    ', '3'],
    ['1.5 + 0.2 + .1', '1.8'],
    ['3 - 10', '-7'],
    ['1 + 2 + 10 + 1000.05', '1013.05'],
    ['1 + 2 - 4 * 20 / 2', '-37'],
    ['(1)', '1'],
    ['-(1 + (2 - 4)) * 20.8 / 2', '10.4'],
    ['+2 - 1', '1'],
    // UNIT is below MULT and DIVIDE in the grammar's precedence, above PLUS
    ['10/2in', '127'],
    ['1+2in', '51.8'],
    ['-2*3', '-6'],
    ['x = 1', 'NaN'], // an assignment has no value
    ['5ps', '0'], // a unit that does not convert
    ['x = 1; 1 + x', '2'],
    ['x = 1; y = 2; 10 + x - y', '9'],
  ])('%j is %s', (input, want) => {
    const e = new NUMERIC_EVALUATOR('mm');

    e.Process(input);
    expect([e.IsValid(), e.Result(), e.OriginalText()]).toEqual([true, want, input]);
  });

  it.each([
    '1+',
    '*2 + 1',
    '1 2',
    '(1)(2)',
    '1 $ 2',
    '(1 + 2',
    '1 + 2)',
    'sdfsdf sdfsd',
    '1 / 0',
    '1 + unknown',
    ';',
    ';1',
    ';1;',
    // An SI prefix is no unit of length
    '4k7',
  ])('%j is no expression', (input) => {
    const e = new NUMERIC_EVALUATOR('mm');

    expect(e.Process(input)).toBe(false);
    expect([e.IsValid(), e.OriginalText()]).toEqual([false, input]);
  });

  it('takes a degree sign for degrees', () => {
    const e = new NUMERIC_EVALUATOR('degrees');

    expect([e.Process('1°'), e.Result()]).toEqual([true, '1']);
  });
});

describe('NUMERIC_EVALUATOR unscaled', () => {
  it.each([
    ['4k7', '4700'],
    ['2K2', '2200'],
    ['4u7', '0.0000047'],
    ['1R5', '1.5'],
    ['1k + 2k2', '3200'],
    ['2*4k7', '9400'],
  ])('%j is %s', (input, want) => {
    const e = new NUMERIC_EVALUATOR('unscaled');

    expect([e.Process(input), e.Result()]).toEqual([true, want]);
  });

  it.each([
    // m is a decimal point, and eg is left over
    '1meg',
    // A prefix is always read as a number's decimal point, so here it begins a second number: the
    // property keeps such text as it was typed
    '4.7k',
    '2 k',
  ])('%j is no expression', (input) => {
    expect(new NUMERIC_EVALUATOR('unscaled').Process(input)).toBe(false);
  });
});
