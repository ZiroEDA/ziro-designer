// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/sim_library_ibis.{h,cpp}`: `SIM_LIBRARY_IBIS`, an IBIS file, whose components are
 * the library's models.
 */
import { type Reporter, RPT_SEVERITY_ERROR } from '@ziroeda/common/reporter.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import { KIBIS, type KIBIS_COMPONENT } from './kibis/kibis.js';
import { SIM_LIBRARY } from './sim_library.js';
import { SIM_MODEL_IBIS } from './sim_model_ibis.js';
import { TYPE } from './sim_model_types.js';

export class SIM_LIBRARY_IBIS extends SIM_LIBRARY {
  m_kibis = new KIBIS();

  override ReadFile(aFilePath: string, aReporter: Reporter): void {
    super.ReadFile(aFilePath, aReporter);
    this.m_kibis = new KIBIS(aFilePath, aReporter);

    if (!this.m_kibis.m_valid) {
      aReporter.Report(wxFormat(_("Invalid IBIS file '%s'"), aFilePath), RPT_SEVERITY_ERROR);
      return;
    }

    for (const component of this.m_kibis.m_components) {
      const model = new SIM_MODEL_IBIS(TYPE.KIBIS_DEVICE);

      this.InitModel(model, component);
      this.m_models.push(model);
      this.m_modelNames.push(component.m_name);
    }
  }

  private InitModel(aModel: SIM_MODEL_IBIS, aComponent: KIBIS_COMPONENT): void {
    aModel.m_componentName = aComponent.m_name;
    aModel.m_ibisPins = aComponent.m_pins.map((pin) => [pin.m_pinNumber, pin.m_signalName]);
  }

  isPinDiff(aComp: string, aPinNumber: string): boolean {
    return this.m_kibis.GetComponent(aComp)?.GetPin(aPinNumber)?.isDiffPin() ?? false;
  }
}
