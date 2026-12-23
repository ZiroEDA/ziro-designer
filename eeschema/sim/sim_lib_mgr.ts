// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/sim_lib_mgr.{h,cpp}`: `SIM_LIB_MGR`, the project's simulation-model libraries and
 * the models made from them.
 *
 * `SetForceFullParse` is left out: nothing upstream reads the flag it sets.
 */
import { MountStockSimModels } from './simulation_spice_sp.js';
import { stdSort } from '@ziroeda/clipper2/clipper.core.js';
import { ExpandEnvVarSubstitutions } from '@ziroeda/common/common.js';
import type { EMBEDDED_FILES } from '@ziroeda/common/embedded_files.js';
import { FILENAME_RESOLVER } from '@ziroeda/common/filename_resolver.js';
import type { PROJECT } from '@ziroeda/common/project.js';
import {
  type Reporter,
  RPT_SEVERITY_ERROR,
  RPT_SEVERITY_UNDEFINED,
} from '@ziroeda/common/reporter.js';
import { strNumCmp } from '@ziroeda/common/string_utils.js';
import { FIELD_T } from '@ziroeda/common/template_fieldnames.js';
import { wxFileExists, wxNormalizePath } from '@ziroeda/wx/filefn.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import { GetFieldValue, SCH_FIELD } from '../sch_field.js';
import type { SCH_PIN } from '../sch_pin.js';
import type { SCH_SHEET_PATH } from '../sch_sheet_path.js';
import type { SCH_SYMBOL } from '../sch_symbol.js';
import type { SIM_LIBRARY, SIM_LIBRARY_MODEL } from './sim_library.js';
import { SIM_MODEL } from './sim_model.js';
import {
  CreateDefaultModel,
  CreateLibrary,
  CreateModelFromBase,
  CreateModelFromFields,
} from './sim_model_create.js';
import {
  SIM_DEVICE_FIELD,
  SIM_DEVICE_SUBTYPE_FIELD,
  SIM_LIBRARY_FIELD,
  SIM_NAME_FIELD,
  SIM_PARAMS_FIELD,
  SIM_PINS_FIELD,
  type TYPE,
} from './sim_model_types.js';
import { NOTATION } from './sim_value.js';

export class SIM_LIB_MGR {
  private m_embeddedFilesStack: readonly EMBEDDED_FILES[] = [];
  private readonly m_libraries = new Map<string, SIM_LIBRARY>();
  private m_models: SIM_MODEL[] = [];

  constructor(private readonly m_project: PROJECT | null) {
    MountStockSimModels();
  }

  Clear(): void {
    this.m_libraries.clear();
    this.m_models = [];
  }

  SetFilesStack(aFilesStack: readonly EMBEDDED_FILES[]): void {
    this.m_embeddedFilesStack = aFilesStack;
  }

  /**
   * The file `aLibraryPath` names: what FILENAME_RESOLVER finds, else the path with its
   * variables expanded, as it is or relative to the project. When there is none, that is
   * reported and the path comes back as given. SPICE_LIB_DIR, an environment variable, has no
   * browser counterpart.
   */
  ResolveLibraryPath(aLibraryPath: string, aReporter: Reporter): string {
    const project = this.m_project;
    const resolver = new FILENAME_RESOLVER();

    resolver.SetProject(project);

    const resolvedPath = resolver.ResolvePath(aLibraryPath, '', this.m_embeddedFilesStack);

    // If FILENAME_RESOLVER found the file, use that result
    if (resolvedPath.startsWith('/')) return resolvedPath;

    const expandedPath = ExpandEnvVarSubstitutions(
      aLibraryPath,
      project ? (aToken) => project.TextVarResolver(aToken) : null,
    ).replace(/\\/g, '/'); // Convert to UNIX format

    if (expandedPath.startsWith('/') && wxFileExists(expandedPath)) return expandedPath;

    const projectFn = project ? project.AbsolutePath(expandedPath) : expandedPath;

    if (wxFileExists(projectFn)) return projectFn;

    aReporter.Report(wxFormat(_("Simulation model library not found at '%s'"), projectFn));

    return aLibraryPath;
  }

  /** A path inside a library: relative to that library when there is such a file. */
  ResolveEmbeddedLibraryPath(aLibPath: string, aRelativeLib: string, aReporter: Reporter): string {
    let fullPath = aLibPath;

    if (!aLibPath.startsWith('/') && aRelativeLib !== '') {
      const relLib = this.ResolveLibraryPath(aRelativeLib, aReporter);

      fullPath = wxNormalizePath(`${relLib.slice(0, relLib.lastIndexOf('/') + 1)}${aLibPath}`);
    }

    return this.ResolveLibraryPath(wxFileExists(fullPath) ? fullPath : aLibPath, aReporter);
  }

  /** Make `aLibraryPath` the only library. */
  SetLibrary(aLibraryPath: string, aReporter: Reporter): void {
    const path = this.ResolveLibraryPath(aLibraryPath, aReporter);

    if (aReporter.HasMessageOfSeverity(RPT_SEVERITY_UNDEFINED | RPT_SEVERITY_ERROR)) return;

    if (!wxFileExists(path)) {
      aReporter.Report(wxFormat(_("Simulation model library not found at '%s'"), path));
      return;
    }

    const library = this.readLibrary(path, aReporter);

    this.Clear();
    this.m_libraries.set(path, library);
  }

  /** `CreateModel( aType, aPins, aReporter )`. */
  CreateModelOfType(aType: TYPE, aPins: readonly SCH_PIN[]): SIM_MODEL {
    return this.add(CreateDefaultModel(aType, aPins));
  }

  /** `CreateModel( aBaseModel, aPins[, aFields, aResolve, aDepth], aReporter )`. */
  CreateModelFromBase(
    aBaseModel: SIM_MODEL | null,
    aPins: readonly SCH_PIN[],
    aFields: readonly SCH_FIELD[] | null,
    aResolve: boolean,
    aDepth: number,
    aReporter: Reporter,
  ): SIM_MODEL {
    return this.add(CreateModelFromBase(aBaseModel, aPins, aFields, aResolve, aDepth, aReporter));
  }

  /**
   * `CreateModel( aSheetPath, aSymbol, aResolve, aDepth, aVariantName, aReporter,
   * aMergedSimPins )`: the resolved model of one symbol instance, its RLC, V or I type inferred
   * when it is not stated. `aMergedSimPins` replaces the Sim.Pins field of a multi-unit symbol.
   */
  CreateModel(
    aSheetPath: SCH_SHEET_PATH,
    aSymbol: SCH_SYMBOL,
    aResolve: boolean,
    aDepth: number,
    aVariantName: string,
    aReporter: Reporter,
    aMergedSimPins = '',
  ): SIM_LIBRARY_MODEL {
    const fields: SCH_FIELD[] = [];

    const setField = (aName: string, aText: string): void => {
      let field = fields.find((f) => f.GetName() === aName);

      if (!field) {
        field = new SCH_FIELD(aSymbol, FIELD_T.USER, aName);
        fields.push(field);
      }

      field.SetText(aText);
    };

    for (const field of aSymbol.GetFields()) {
      const name = field.GetName();

      if (field.GetId() === FIELD_T.REFERENCE) {
        setField(name, aSymbol.GetRef(aSheetPath));
      } else if (field.GetId() === FIELD_T.VALUE || name.startsWith('Sim.')) {
        setField(
          name,
          aMergedSimPins !== '' && name === SIM_PINS_FIELD
            ? aMergedSimPins
            : field.GetShownText(aSheetPath, false, aDepth, aVariantName),
        );
      }
    }

    // Infer RLC and VI models if they aren't specified
    const inferred = SIM_MODEL.InferSimModel(
      { prefix: aSymbol.GetPrefix(), pins: aSymbol.GetPins(null) },
      fields,
      aResolve,
      aDepth,
      NOTATION.SI,
    );

    if (inferred.inferred) {
      setField(SIM_DEVICE_FIELD, inferred.deviceType);

      if (inferred.modelType !== '') setField(SIM_DEVICE_SUBTYPE_FIELD, inferred.modelType);

      setField(SIM_PARAMS_FIELD, inferred.modelParams);
      setField(SIM_PINS_FIELD, inferred.pinMap);
    }

    const sourcePins = [...aSymbol.GetAllLibPins()];

    stdSort(sourcePins, (lhs, rhs) => strNumCmp(lhs.GetNumber(), rhs.GetNumber(), true) < 0);

    const model = this.CreateModelFromFields(fields, aResolve, aDepth, sourcePins, aReporter);

    model.model.SetIsStoredInValue(inferred.inferred);
    return model;
  }

  /** `CreateModel( aFields, aResolve, aDepth, aPins, aReporter )`. */
  CreateModelFromFields(
    aFields: readonly SCH_FIELD[],
    aResolve: boolean,
    aDepth: number,
    aPins: readonly SCH_PIN[],
    aReporter: Reporter,
  ): SIM_LIBRARY_MODEL {
    const libraryPath = GetFieldValue(aFields, SIM_LIBRARY_FIELD, aResolve, aDepth);
    const baseModelName = GetFieldValue(aFields, SIM_NAME_FIELD, aResolve, aDepth);

    if (libraryPath === '') {
      return {
        name: baseModelName,
        model: this.add(CreateModelFromFields(aFields, aResolve, aDepth, aPins, aReporter)),
      };
    }

    return this.CreateModelFromLibrary(
      libraryPath,
      baseModelName,
      aFields,
      aResolve,
      aDepth,
      aPins,
      aReporter,
    );
  }

  /** `CreateModel( aLibraryPath, aBaseModelName, aFields, aResolve, aDepth, aPins, aReporter )`. */
  CreateModelFromLibrary(
    aLibraryPath: string,
    aBaseModelName: string,
    aFields: readonly SCH_FIELD[],
    aResolve: boolean,
    aDepth: number,
    aPins: readonly SCH_PIN[],
    aReporter: Reporter,
  ): SIM_LIBRARY_MODEL {
    const path = this.ResolveLibraryPath(aLibraryPath, aReporter);
    let library = this.m_libraries.get(path);

    if (!library) {
      library = this.readLibrary(path, aReporter);
      this.m_libraries.set(path, library);
    }

    let baseModel: SIM_MODEL | null = null;
    let name = aBaseModelName;

    if (aBaseModelName === '') {
      aReporter.Report(
        wxFormat(_("Error loading simulation model: no '%s' field"), SIM_NAME_FIELD),
        RPT_SEVERITY_ERROR,
      );
      name = _('unknown');
    } else {
      baseModel = library.FindModel(aBaseModelName);

      if (!baseModel) {
        aReporter.Report(
          wxFormat(
            _("Error loading simulation model: could not find base model '%s' in library '%s'"),
            aBaseModelName,
            path,
          ),
          RPT_SEVERITY_ERROR,
        );
      }
    }

    return {
      name,
      model: this.CreateModelFromBase(baseModel, aPins, aFields, aResolve, aDepth, aReporter),
    };
  }

  SetModel(aIndex: number, aModel: SIM_MODEL): void {
    this.m_models[aIndex] = aModel;
  }

  /** In path order, as the `std::map` upstream keeps them in. */
  GetLibraries(): ReadonlyMap<string, SIM_LIBRARY> {
    return new Map([...this.m_libraries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  }

  GetModels(): readonly SIM_MODEL[] {
    return this.m_models;
  }

  private add(aModel: SIM_MODEL): SIM_MODEL {
    this.m_models.push(aModel);
    return aModel;
  }

  private readLibrary(aPath: string, aReporter: Reporter): SIM_LIBRARY {
    return CreateLibrary(aPath, aReporter, (libPath, relativeLib) =>
      this.ResolveEmbeddedLibraryPath(libPath, relativeLib, aReporter),
    );
  }
}
