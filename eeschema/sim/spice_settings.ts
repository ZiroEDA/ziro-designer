// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/** `eeschema/sim/spice_settings.{h,cpp}`: the project's simulator settings. */
import type { JSON_SETTINGS } from '@ziroeda/common/settings/json_settings.js';
import { NESTED_SETTINGS } from '@ziroeda/common/settings/nested_settings.js';
import { PARAM, PARAM_ENUM, type Ref } from '@ziroeda/common/settings/parameters.js';

const spiceSettingsSchemaVersion = 0;

/** `ref()` takes no protected members. */
const field = <T>(get: () => T, set: (aValue: T) => void): Ref<T> => ({ get, set });

/** Storage for simulator specific settings. */
export abstract class SPICE_SETTINGS extends NESTED_SETTINGS {
  protected m_workbookFilename = '';
  protected m_fixIncludePaths = true;

  constructor(aParent: JSON_SETTINGS | null, aPath: string) {
    super('simulator', spiceSettingsSchemaVersion, aParent, aPath, false);

    this.addParam(
      new PARAM<string>(
        'workbook_filename',
        field(
          () => this.m_workbookFilename,
          (v) => {
            this.m_workbookFilename = v;
          },
        ),
        '',
      ),
    );
    this.addParam(
      new PARAM<boolean>(
        'fix_include_paths',
        field(
          () => this.m_fixIncludePaths,
          (v) => {
            this.m_fixIncludePaths = v;
          },
        ),
        true,
      ),
    );
  }

  equals(aRhs: SPICE_SETTINGS): boolean {
    return (
      this.m_workbookFilename === aRhs.m_workbookFilename &&
      this.m_fixIncludePaths === aRhs.m_fixIncludePaths
    );
  }

  GetWorkbookFilename(): string {
    return this.m_workbookFilename;
  }

  SetWorkbookFilename(aFilename: string): void {
    this.m_workbookFilename = aFilename;
  }

  GetFixIncludePaths(): boolean {
    return this.m_fixIncludePaths;
  }

  SetFixIncludePaths(aFixIncludePaths: boolean): void {
    this.m_fixIncludePaths = aFixIncludePaths;
  }
}

/** List of simulator compatibility modes: which other simulator's netlists ngspice reads. */
export enum NGSPICE_COMPATIBILITY_MODE {
  USER_CONFIG,
  NGSPICE,
  PSPICE,
  LTSPICE,
  LT_PSPICE,
  HSPICE,
}

export class NGSPICE_SETTINGS extends SPICE_SETTINGS {
  protected m_compatibilityMode = NGSPICE_COMPATIBILITY_MODE.LT_PSPICE;

  constructor(aParent: JSON_SETTINGS | null, aPath: string) {
    super(aParent, aPath);

    this.addParam(
      new PARAM_ENUM<NGSPICE_COMPATIBILITY_MODE>(
        'model_mode',
        field(
          () => this.m_compatibilityMode,
          (v) => {
            this.m_compatibilityMode = v;
          },
        ),
        NGSPICE_COMPATIBILITY_MODE.LT_PSPICE,
        NGSPICE_COMPATIBILITY_MODE.USER_CONFIG,
        NGSPICE_COMPATIBILITY_MODE.HSPICE,
      ),
    );

    this.LoadFromFile();
  }

  override equals(aRhs: SPICE_SETTINGS): boolean {
    return (
      aRhs instanceof NGSPICE_SETTINGS &&
      super.equals(aRhs) &&
      this.m_compatibilityMode === aRhs.m_compatibilityMode
    );
  }

  GetCompatibilityMode(): NGSPICE_COMPATIBILITY_MODE {
    return this.m_compatibilityMode;
  }

  SetCompatibilityMode(aMode: NGSPICE_COMPATIBILITY_MODE): void {
    this.m_compatibilityMode = aMode;
  }
}
