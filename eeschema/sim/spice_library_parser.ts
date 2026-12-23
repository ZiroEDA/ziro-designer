// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/spice_library_parser.{h,cpp}`: `SPICE_LIBRARY_PARSER`, a library's models, with
 * those of the files it includes.
 */
import { IO_ERROR } from '@ziroeda/common/exceptions.js';
import { type Reporter, RPT_SEVERITY_ERROR } from '@ziroeda/common/reporter.js';
import { SafeReadFile } from '@ziroeda/common/richio.js';
import { parse, parse_error } from '@ziroeda/pegtl';
import { wxFileExists, wxReadFileSync } from '@ziroeda/wx/filefn.js';
import type { SIM_LIBRARY } from './sim_library.js';
import { CreateSpiceModel } from './sim_model_create.js';
import { spiceSourceGrammar } from './spice_grammar.js';

const SELECTOR = new Set([
  'modelUnit',
  'modelName',
  'dotInclude',
  'dotIncludePathWithoutQuotes',
  'dotIncludePathWithoutApostrophes',
  'dotIncludePath',
]);

interface QUEUED_MODEL {
  name: string;
  source: string;
}

export class SPICE_LIBRARY_PARSER {
  constructor(private readonly m_library: SIM_LIBRARY) {}

  ReadFile(aFilePath: string, aReporter: Reporter): void {
    const library = this.m_library;
    const queue: QUEUED_MODEL[] = [];

    this.parseFile(aFilePath, aReporter, queue);

    library.m_modelNames = queue.map(({ name }) => name);
    library.m_models = queue.map(() => null);

    // First the self-contained models, then in order those that might refer to other models.
    for (const firstPass of [true, false]) {
      queue.forEach(({ source }, ii) => {
        library.m_models[ii] ??= CreateSpiceModel(library, source, firstPass);
      });
    }
  }

  protected parseFile(aFilePath: string, aReporter: Reporter, aQueue: QUEUED_MODEL[]): void {
    try {
      const contents = SafeReadFile(
        (path) => (wxFileExists(path) ? wxReadFileSync(path) : null),
        aFilePath,
      );
      const root = parse(spiceSourceGrammar, contents, aFilePath, SELECTOR)!;

      for (const n of root.children) {
        const first = n.children[0]!.string();

        if (n.is_type('modelUnit')) {
          aQueue.push({ name: first, source: n.string() });
        } else {
          this.parseFile(this.m_library.m_pathResolver(first, aFilePath), aReporter, aQueue);
        }
      }
    } catch (e) {
      if (e instanceof IO_ERROR) aReporter.Report(e.What(), RPT_SEVERITY_ERROR);
      else if (e instanceof parse_error) aReporter.Report(e.what(), RPT_SEVERITY_ERROR);
      else throw e;
    }
  }
}
