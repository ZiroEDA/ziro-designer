// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The board workers load the board's items, never the windows.
 *
 * A `.tsx` in a worker's import graph throws at load ("window is not defined"),
 * which kills the renderer; and it ships every dialog a second time.
 * PCB_TUNING_PATTERN importing BOARD_COMMIT as a value did exactly that: 45 of
 * them, through PCB_BASE_EDIT_FRAME.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

const PACKAGES: Record<string, string> = {
  common: 'common',
  core: 'libs/core',
  include: 'include',
  kimath: 'libs/kimath',
  pcbnew: 'pcbnew',
  wx: 'external/wx',
};

const IMPORT =
  /^(?:import|export)\s+(?!type\b)([^;]*?)from\s+['"]([^'"]+)['"]|^import\s+['"]([^'"]+)['"]/gm;

function resolveImport(aFrom: string, aSpec: string): string | null {
  let path: string;

  if (aSpec.startsWith('.')) {
    path = normalize(join(dirname(aFrom), aSpec));
  } else {
    const m = aSpec.match(/^@ziroeda\/([^/]+)\/(.+)$/);
    if (!m || !PACKAGES[m[1]!]) return null;
    path = join(ROOT, PACKAGES[m[1]!]!, m[2]!);
  }

  const base = path.replace(/\.jsx?$/, '');
  return ['.ts', '.tsx'].map((e) => base + e).find((p) => existsSync(p)) ?? null;
}

/** Every module `aEntry` loads for its values, with who loaded it first. */
function graph(aEntry: string): Map<string, string | null> {
  const from = new Map<string, string | null>([[aEntry, null]]);

  for (const file of from.keys()) {
    for (const m of readFileSync(file, 'utf8').matchAll(IMPORT)) {
      const names = m[1]?.trim().match(/^\{([^}]*)\}$/)?.[1];
      if (names?.trim() && names.split(',').every((n) => !n.trim() || n.trim().startsWith('type ')))
        continue;

      const to = resolveImport(file, (m[2] ?? m[3])!);
      if (to && !from.has(to)) from.set(to, file);
    }
  }

  return from;
}

describe('the board workers import no window', () => {
  it.each(['render_worker', 'drc_worker'])('%s', (aName) => {
    const from = graph(join(ROOT, `pcbnew/browser/${aName}.ts`));

    // The walk is only worth reading if it got as far as the item in question.
    expect([...from.keys()].some((f) => f.endsWith('generators/pcb_tuning_pattern.ts'))).toBe(true);

    const chains = [...from.keys()]
      .filter((f) => f.endsWith('.tsx'))
      .map((f) => {
        const chain: string[] = [];
        for (let x: string | null = f; x; x = from.get(x) ?? null) chain.push(relative(ROOT, x));
        return chain.join(' <- ');
      });

    expect(chains).toEqual([]);
  });
});
