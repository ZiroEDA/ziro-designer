// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/sim_model_ibis.{h,cpp}`: `SIM_MODEL_IBIS`, a pin of an IBIS component, as a device
 * or as a driver of one of three waveforms.
 */
import { THROW_IO_ERROR } from '@ziroeda/common/exceptions.js';
import { type Reporter, WX_STRING_REPORTER } from '@ziroeda/common/reporter.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import { GetFieldValue } from '../sch_field.js';
import {
  KIBIS,
  KIBIS_PARAMETER,
  type KIBIS_SIMULATE,
  type KIBIS_WAVEFORM,
  KIBIS_WAVEFORM_HIGH_Z,
  KIBIS_WAVEFORM_PRBS,
  KIBIS_WAVEFORM_RECTANGULAR,
  KIBIS_WAVEFORM_STUCK_HIGH,
  KIBIS_WAVEFORM_STUCK_LOW,
} from './kibis/kibis.js';
import { IBIS_DIFF_FIELD, PARAM_INFO, SIM_MODEL } from './sim_model.js';
import { CATEGORY, SIM_LIBRARY_FIELD, SIM_NAME_FIELD, TYPE } from './sim_model_types.js';
import { SIM_VALUE, SIM_VALUE_TYPE } from './sim_value.js';
import { SPICE_GENERATOR, type SPICE_ITEM } from './spice_generator.js';

/** `SIM_LIBRARY_IBIS::PIN_FIELD` and `MODEL_FIELD`, whose file imports this one. */
export const IBIS_PIN_FIELD = 'Sim.Ibis.Pin';
export const IBIS_MODEL_FIELD = 'Sim.Ibis.Model';

export class SPICE_GENERATOR_IBIS extends SPICE_GENERATOR {
  override ModelName(aItem: SPICE_ITEM): string {
    return `${aItem.refName}.${aItem.baseModelName}`;
  }

  override ModelLine(_aItem: SPICE_ITEM): string {
    return '';
  }

  override CurrentNames(aItem: SPICE_ITEM): string[] {
    const name = this.ItemName(aItem);

    return this.GetPins().map((pin) => `I(${name}:${pin.modelPinName})`);
  }

  /**
   * The subcircuit of the pin \a aItem's fields name, written into the cache file the netlist
   * includes. What is wrong with the fields is thrown at once; the text itself, which can take a
   * simulation, is for whoever has a simulator to ask for.
   *
   * @param aResolve finds the library file, as SIM_LIB_MGR::ResolveLibraryPath does.
   */
  IbisDevice(
    aItem: SPICE_ITEM,
    aResolve: (aPath: string, aReporter: Reporter) => string,
    aCacheDir: string,
  ): (aSimulate: KIBIS_SIMULATE, aReporter: Reporter) => Promise<string> {
    const field = (aName: string): string => GetFieldValue(aItem.fields, aName, true, 0);
    const libFilename = field(SIM_LIBRARY_FIELD);
    const compName = field(SIM_NAME_FIELD);
    const pinName = field(IBIS_PIN_FIELD);
    const modelName = field(IBIS_MODEL_FIELD);
    const diffMode = field(IBIS_DIFF_FIELD) === '1';

    const reporter = new WX_STRING_REPORTER();
    const path = aResolve(libFilename, reporter);

    if (reporter.HasMessage()) THROW_IO_ERROR(reporter.GetMessages());

    const kibis = new KIBIS(path);

    if (!kibis.m_valid) THROW_IO_ERROR(wxFormat(_("Invalid IBIS file '%s'"), libFilename));

    const component = kibis.GetComponent(compName);

    if (!component) {
      THROW_IO_ERROR(wxFormat(_("Could not find IBIS component '%s'"), compName));
    }

    const pin = component.GetPin(pinName);

    if (!pin) {
      THROW_IO_ERROR(
        wxFormat(_("Could not find IBIS pin '%s' in component '%s'"), pinName, compName),
      );
    }

    const model = kibis.GetModel(modelName);

    if (!model) THROW_IO_ERROR(wxFormat(_("Could not find IBIS model '%s'"), modelName));

    return async (aSimulate, aReporter) => {
      // The pins and models keep the reporter they were made with, which is none
      kibis.m_Reporter = aReporter;
      kibis.m_cacheDir = aCacheDir;
      kibis.m_simulate = aSimulate;

      const params = this.parameters(kibis);
      const name = aItem.modelName;

      if (this.m_model.GetType() === TYPE.KIBIS_DEVICE) {
        return (
          (diffMode
            ? pin.writeSpiceDiffDevice(name, model, params)
            : pin.writeSpiceDevice(name, model, params)) ?? ''
        );
      }

      return (
        (await (diffMode
          ? pin.writeSpiceDiffDriver(name, model, params)
          : pin.writeSpiceDriver(name, model, params))) ?? ''
      );
    };
  }

  private parameters(aKibis: KIBIS): KIBIS_PARAMETER {
    const params = new KIBIS_PARAMETER();
    const corner = (aName: string) =>
      KIBIS_PARAMETER.CornerFromString(this.m_model.FindParam(aName)?.value ?? '');

    params.m_supply = corner('vcc');
    params.m_Rpin = corner('rpin');
    params.m_Lpin = corner('lpin');
    params.m_Cpin = corner('cpin');
    params.m_waveform = this.waveform(aKibis);

    return params;
  }

  private waveform(aKibis: KIBIS): KIBIS_WAVEFORM | null {
    const value = (aName: string): string => this.m_model.FindParam(aName)?.value ?? '';

    switch (this.m_model.GetType()) {
      case TYPE.KIBIS_DRIVER_DC:
        switch (value('dc')) {
          case 'hi-Z':
            return new KIBIS_WAVEFORM_HIGH_Z(aKibis);
          case 'low':
            return new KIBIS_WAVEFORM_STUCK_LOW(aKibis);
          case 'high':
            return new KIBIS_WAVEFORM_STUCK_HIGH(aKibis);
          default:
            return null;
        }

      case TYPE.KIBIS_DRIVER_RECT: {
        const waveform = new KIBIS_WAVEFORM_RECTANGULAR(aKibis);

        waveform.m_ton = SIM_VALUE.ToDouble(value('ton'), 0);
        waveform.m_toff = SIM_VALUE.ToDouble(value('toff'), 0);
        waveform.m_delay = SIM_VALUE.ToDouble(value('td'), 0);
        waveform.m_cycles = SIM_VALUE.ToInt(value('n'), 1);
        return waveform;
      }

      case TYPE.KIBIS_DRIVER_PRBS: {
        const waveform = new KIBIS_WAVEFORM_PRBS(aKibis);

        waveform.m_bitrate = SIM_VALUE.ToDouble(value('f0'), 0);
        waveform.m_delay = SIM_VALUE.ToDouble(value('td'), 0);
        waveform.SetBits(SIM_VALUE.ToInt(value('n'), 0));
        return waveform;
      }

      default:
        return null;
    }
  }
}

const corner = (aName: string, aDescription: string): PARAM_INFO =>
  new PARAM_INFO({
    name: aName,
    type: SIM_VALUE_TYPE.TYPE_STRING,
    defaultValue: 'typ',
    description: aDescription,
    enumValues: ['typ', 'min', 'max'],
  });

const waveform = (
  aName: string,
  aType: SIM_VALUE_TYPE,
  aUnit: string,
  aDefault: string,
  aDescription: string,
  aEnumValues: readonly string[] = [],
): PARAM_INFO =>
  new PARAM_INFO({
    name: aName,
    type: aType,
    unit: aUnit,
    category: CATEGORY.WAVEFORM,
    defaultValue: aDefault,
    description: aDescription,
    enumValues: aEnumValues,
  });

const { TYPE_STRING, TYPE_FLOAT, TYPE_INT } = SIM_VALUE_TYPE;

/** `makeParamInfos` */
function makeParamInfos(aType: TYPE): PARAM_INFO[] {
  const infos = [
    corner('vcc', _('Power supply')),
    corner('rpin', _('Parasitic pin resistance')),
    corner('lpin', _('Parasitic pin inductance')),
    corner('cpin', _('Parasitic pin capacitance')),
  ];

  switch (aType) {
    case TYPE.KIBIS_DRIVER_DC:
      infos.push(waveform('dc', TYPE_STRING, '', 'hi-Z', _('DC Value'), ['hi-Z', 'low', 'high']));
      break;

    case TYPE.KIBIS_DRIVER_RECT:
      infos.push(
        waveform('ton', TYPE_FLOAT, 's', '', _('ON time')),
        waveform('toff', TYPE_FLOAT, 's', '', _('OFF time')),
        waveform('td', TYPE_FLOAT, 's', '0', _('Delay')),
        waveform('n', TYPE_INT, '', '1', _('Number of cycles')),
      );
      break;

    case TYPE.KIBIS_DRIVER_PRBS:
      infos.push(
        waveform('f0', TYPE_FLOAT, 'Hz', '', _('Bitrate')),
        waveform('td', TYPE_FLOAT, 's', '', _('Delay')),
        waveform('n', TYPE_INT, '', '', _('Number of bits')),
      );
      break;
  }

  return infos;
}

export class SIM_MODEL_IBIS extends SIM_MODEL {
  m_enableDiff = false;
  /** Number and signal name of each pin of the component. */
  m_ibisPins: (readonly [number: string, signal: string])[] = [];
  m_componentName = '';
  /** The models the pin can have. */
  private m_ibisModels: string[] = [];
  private m_sourceModel: SIM_MODEL_IBIS | null = null;

  /** With \a aSource, a model of aType with what parameters of that one it has too. */
  constructor(aType: TYPE, aSource: SIM_MODEL_IBIS | null = null) {
    super(aType, SPICE_GENERATOR_IBIS);

    for (const info of makeParamInfos(aType)) this.AddParam(info);

    this.SwitchSingleEndedDiff(false);

    if (!aSource) return;

    for (const param of this.m_params) {
      const same = aSource.m_params.find((other) => other.info.name === param.info.name);

      if (same) param.value = same.value;
    }

    // Upstream copies the member, which only the library's own model has set, so that the pin's
    // models are not found again after another waveform is chosen.
    this.m_componentName = aSource.GetComponentName();
    this.m_ibisPins = [...aSource.GetIbisPins()];
    this.m_ibisModels = [...aSource.GetIbisModels()];
    this.m_enableDiff = aSource.CanDifferential();
  }

  GetIbisPins(): readonly (readonly [number: string, signal: string])[] {
    return this.m_sourceModel ? this.m_sourceModel.GetIbisPins() : this.m_ibisPins;
  }

  GetIbisModels(): readonly string[] {
    return this.m_ibisModels;
  }

  GetComponentName(): string {
    return this.m_sourceModel ? this.m_sourceModel.GetComponentName() : this.m_componentName;
  }

  /** The library's model is of another type, so its parameters are not this one's defaults. */
  override GetParam(aParamIndex: number) {
    return this.m_params[aParamIndex]!;
  }

  /** Update the list of available models based on the pin number. */
  ChangePin(aKibis: KIBIS, aPinNumber: string): boolean {
    const pin = aKibis.GetComponent(this.GetComponentName())?.GetPin(aPinNumber);

    if (!pin) return false;

    this.m_ibisModels = pin.m_models.map((model) => model.m_name);
    return true;
  }

  /**
   * Actual base models can only be of the same type, which is not the case here, as in addition
   * to IBIS device model type we have multiple types of drivers available for the same sourced
   * model. And we don't want to inherit the default values anyway. So we just store these models
   * and use the only for Spice code generation.
   */
  override SetBaseModel(aBaseModel: SIM_MODEL): void {
    this.m_sourceModel = aBaseModel instanceof SIM_MODEL_IBIS ? aBaseModel : null;
  }

  CanDifferential(): boolean {
    return this.m_enableDiff;
  }

  override SwitchSingleEndedDiff(aDiff: boolean): void {
    this.ClearPins();
    this.AddPin({ modelPinName: 'GND', symbolPinNumber: '1' });

    if (aDiff) {
      this.AddPin({ modelPinName: '+', symbolPinNumber: '2' });
      this.AddPin({ modelPinName: '-', symbolPinNumber: '3' });
    } else {
      this.AddPin({ modelPinName: 'IN/OUT', symbolPinNumber: '2' });
    }
  }

  override requiresSpiceModelLine(_aItem: SPICE_ITEM): boolean {
    return true;
  }
}
