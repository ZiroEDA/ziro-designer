// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `SIM_MODEL::MigrateSimModel` (`eeschema/sim/sim_model.cpp:1369`): a symbol's simulation fields
 * from older KiCads (V6's `Spice_*`, the 7.0 nightlies' `Sim_*`, and the changed spellings of 7.0
 * and 8.0) rewritten as today's `Sim.*` ones.
 */
import { stdSort } from '@ziroeda/clipper2/clipper.core.js';
import type { EMBEDDED_FILES } from '@ziroeda/common/embedded_files.js';
import { DEFAULT_SIZE_TEXT } from '@ziroeda/common/eda_text.js';
import { schIUScale } from '@ziroeda/common/eda_units.js';
import { GR_TEXT_H_ALIGN_T } from '@ziroeda/common/font/text_attributes.js';
import type { PROJECT } from '@ziroeda/common/project.js';
import { WX_STRING_REPORTER } from '@ziroeda/common/reporter.js';
import { strNumCmp } from '@ziroeda/common/string_utils.js';
import { FIELD_T } from '@ziroeda/common/template_fieldnames.js';
import { KiROUND } from '@ziroeda/kimath/src/math/util.js';
import { LIB_SYMBOL } from '../lib_symbol.js';
import { SCH_FIELD } from '../sch_field.js';
import type { SCH_PIN } from '../sch_pin.js';
import type { SCH_SYMBOL } from '../sch_symbol.js';
import { SIM_LIB_MGR } from './sim_lib_mgr.js';
import { CreateModelOfType } from './sim_model_create.js';
import {
  DEVICE_T,
  DeviceInfo,
  SIM_DEVICE_FIELD,
  SIM_DEVICE_SUBTYPE_FIELD,
  SIM_LEGACY_ENABLE_FIELD,
  SIM_LEGACY_LIBRARY_FIELD,
  SIM_LEGACY_MODEL_FIELD,
  SIM_LEGACY_PINS_FIELD,
  SIM_LEGACY_PRIMITIVE_FIELD,
  SIM_LIBRARY_FIELD,
  SIM_NAME_FIELD,
  SIM_PARAMS_FIELD,
  SIM_PINS_FIELD,
  SpiceInfo,
  TypeInfo,
  TYPES,
} from './sim_model_types.js';
import { NOTATION } from './sim_value.js';

/** One field's text and looks, kept while the field itself is replaced. */
class FIELD_INFO {
  m_Text = '';
  private m_source: SCH_FIELD | null = null;
  /** Added to the source field's position. */
  m_OffsetX = 0;

  constructor(aText = '', aField: SCH_FIELD | null = null) {
    this.m_Text = aText;
    // A copy: the field is about to be removed or rewritten.
    if (aField) this.m_source = SCH_FIELD.copyOf(aField);
  }

  copy(): FIELD_INFO {
    const info = new FIELD_INFO(this.m_Text, this.m_source);
    info.m_OffsetX = this.m_OffsetX;
    return info;
  }

  IsEmpty(): boolean {
    return this.m_Text === '';
  }

  CreateField(aSymbol: SCH_SYMBOL | LIB_SYMBOL, aFieldName: string): SCH_FIELD {
    const field = new SCH_FIELD(aSymbol, FIELD_T.USER, aFieldName);

    field.SetText(this.m_Text);

    if (this.m_source) {
      const pos = this.m_source.GetPosition();

      field.SetAttributes(this.m_source.GetAttributes());
      field.SetVisible(this.m_source.IsVisible());
      field.SetPosition({ x: pos.x + this.m_OffsetX, y: pos.y });
    } else {
      const size = DEFAULT_SIZE_TEXT * schIUScale.IU_PER_MILS;

      field.SetTextSize({ x: size, y: size });
      field.SetVisible(false);
      field.SetPosition({ x: 0, y: 0 });
    }

    return field;
  }
}

/** `wxString::Replace`, which says whether it replaced anything. */
function replaceAll(aText: string, aOld: string, aNew: string): { text: string; count: number } {
  const parts = aText.split(aOld);

  return { text: parts.join(aNew), count: parts.length - 1 };
}

/** The value with an SI `Meg` spelled `M`: keep prefix, M, and suffix, but drop e|E and g|G. */
const getSIValue = (aField: SCH_FIELD): string =>
  aField.GetText().replace(/([^a-z])(M)(e|E)(g|G)($|[^a-z])/g, '$1$2$5');

/**
 * If we're creating the pinMap from the symbol it means we don't know what the SIM_MODEL's pin
 * names are, so just use indexes.
 */
const generateDefaultPinMapFromSymbol = (aPins: readonly SCH_PIN[]): string =>
  aPins.map((pin, ii) => `${pin.GetNumber()}=${ii + 1}`).join(' ');

/** `Spice_Node_Sequence`, symbol pin numbers in model pin order, as a pin map. */
function pinMapFromNodeSequence(aNodeSequence: string): string {
  if (aNodeSequence === '') return '';

  // wxStringTokenizer's default mode here is wxTOKEN_RET_EMPTY: empty tokens count, except
  // trailing ones.
  const tokens = aNodeSequence.split(/[{:,; }]/);

  while (tokens.length > 1 && tokens[tokens.length - 1] === '') tokens.pop();

  return tokens
    .map((token, ii) => {
      const number = Number.parseInt(token, 10);

      return `${Number.isNaN(number) ? 1 : number}=${ii + 1}`;
    })
    .join(' ');
}

/** The spellings that changed between 7.0 and 8.0.1, on a symbol that has Sim.* fields. */
function migrateCurrentFields(aSymbol: SCH_SYMBOL | LIB_SYMBOL): void {
  const deviceField = aSymbol.GetField(SIM_DEVICE_FIELD);
  const deviceSubtypeField = aSymbol.GetField(SIM_DEVICE_SUBTYPE_FIELD);
  const pinsField = aSymbol.GetField(SIM_PINS_FIELD);
  const paramsField = aSymbol.GetField(SIM_PARAMS_FIELD);

  if (!deviceSubtypeField) return;

  let deviceSubtype = deviceSubtypeField.GetShownText(null, false).toUpperCase();

  // Up until 7.0RC2 we used '+' and '-' for potentiometer pins, which doesn't match
  // SPICE.  Here we remap them to 'r0' and 'r1'.
  if (deviceSubtype === 'POT' && pinsField) {
    pinsField.SetText(pinsField.GetText().replaceAll('=+', '=r1').replaceAll('=-', '=r0'));
  }

  // Up until 8.0RC1 random voltage/current sources were a bit of a mess.
  if (deviceSubtype.startsWith('RAND')) {
    // Re-fetch value without resolving references.  If it's an indirect value then we
    // can't migrate it.
    const subtype = replaceAll(deviceSubtypeField.GetText().toUpperCase(), 'NORMAL', 'GAUSSIAN');

    deviceSubtype = subtype.text;

    if (subtype.count) deviceSubtypeField.SetText(deviceSubtype);

    if (paramsField) {
      // We used to support 'min' and 'max' instead of 'range' and 'offset', but we wrote all 4 to
      // the netlist which would cause ngspice to barf, so no one has working documents with min
      // and max specified.  Just delete them if they're uninitialized.
      const min = replaceAll(paramsField.GetText().toLowerCase(), 'min=0 ', '');
      const max = replaceAll(min.text, 'max=0 ', '');
      // We used to use 'dt', but the correct ngspice name is 'ts'.
      const dt = replaceAll(max.text, 'dt=', 'ts=');

      if (min.count + max.count + dt.count) paramsField.SetText(dt.text);
    }
  }

  // Up until 8.0.1 we treated a mutual inductance statement as a type of inductor --
  // which is confusing because it doesn't represent a device at all.
  if (deviceSubtype === 'MUTUAL') {
    aSymbol.RemoveField(deviceSubtypeField);

    if (deviceField) deviceField.SetText('K');
    else aSymbol.AddField(new FIELD_INFO('K').CreateField(aSymbol, SIM_DEVICE_FIELD));
  }
}

/** Auto convert some legacy fields used in the middle of 7.0 development... */
function migrateNightlyFields(
  aSymbol: SCH_SYMBOL | LIB_SYMBOL,
  aSortedPins: () => SCH_PIN[],
): void {
  aSymbol.GetField('Sim_Type')?.SetName(SIM_DEVICE_SUBTYPE_FIELD);
  aSymbol.GetField('Sim_Device')?.SetName(SIM_DEVICE_FIELD);

  const legacyPins = aSymbol.GetField('Sim_Pins');

  if (legacyPins) {
    const isPassive = /^[RLC]/.test(aSymbol.GetPrefix());
    const text = legacyPins.GetText();
    // Migrate pins from array of indexes to name-value-pairs
    const pinIndexes = text === '' ? [] : text.split(' ');
    const pins = aSortedPins();
    let pinMap: string;

    if (pinIndexes[pinIndexes.length - 1] === '') pinIndexes.pop(); // as wxStringSplit does

    if (isPassive && pinIndexes.length === 2 && pins.length === 2) {
      const [first, second] = pinIndexes[0] === '2' ? ['-', '+'] : ['+', '-'];

      pinMap = `${pins[0]!.GetNumber()}=${first} ${pins[1]!.GetNumber()}=${second}`;
    } else {
      pinMap = pins
        .slice(0, pinIndexes.length)
        .map((pin, ii) => `${pin.GetNumber()}=${pinIndexes[ii]}`)
        .join(' ');
    }

    legacyPins.SetName(SIM_PINS_FIELD);
    legacyPins.SetText(pinMap);
  }

  aSymbol.GetField('Sim_Params')?.SetName(SIM_PARAMS_FIELD);
}

export function MigrateSimModel(aSymbol: SCH_SYMBOL | LIB_SYMBOL, aProject: PROJECT | null): void {
  if (
    aSymbol.GetField(SIM_DEVICE_FIELD) ||
    aSymbol.GetField(SIM_DEVICE_SUBTYPE_FIELD) ||
    aSymbol.GetField(SIM_PINS_FIELD) ||
    aSymbol.GetField(SIM_PARAMS_FIELD)
  ) {
    // Has a current (V7+) model field.
    migrateCurrentFields(aSymbol);
    return;
  }

  const prefix = aSymbol.GetPrefix();
  const valueField = aSymbol.GetField(FIELD_T.VALUE);
  let pinsCache: SCH_PIN[] | null = null;

  const sortedPins = (): SCH_PIN[] => {
    if (!pinsCache) {
      pinsCache = [
        ...(aSymbol instanceof LIB_SYMBOL ? aSymbol.GetGraphicalPins(0, 0) : aSymbol.GetPins(null)),
      ];
      stdSort(pinsCache, (lhs, rhs) => strNumCmp(lhs.GetNumber(), rhs.GetNumber(), true) < 0);
    }

    return pinsCache;
  };

  const primitiveField = aSymbol.GetField(SIM_LEGACY_PRIMITIVE_FIELD);
  const nodeSequenceField = aSymbol.GetField(SIM_LEGACY_PINS_FIELD);
  const modelField = aSymbol.GetField(SIM_LEGACY_MODEL_FIELD);
  const libFileField = aSymbol.GetField(SIM_LEGACY_LIBRARY_FIELD);

  if (
    !primitiveField &&
    !nodeSequenceField &&
    !modelField &&
    !aSymbol.GetField(SIM_LEGACY_ENABLE_FIELD) &&
    !libFileField
  ) {
    migrateNightlyFields(aSymbol, sortedPins);
    return;
  }

  let deviceInfo = new FIELD_INFO();
  let modelInfo = new FIELD_INFO();
  const deviceSubtypeInfo = new FIELD_INFO();
  let libInfo = new FIELD_INFO();
  let spiceParamsInfo = new FIELD_INFO();
  let pinMapInfo = new FIELD_INFO();
  let modelFromValueField = false;

  if (primitiveField) {
    deviceInfo = new FIELD_INFO(primitiveField.GetText(), primitiveField);
    aSymbol.RemoveField(primitiveField);
  }

  if (nodeSequenceField) {
    pinMapInfo = new FIELD_INFO(
      pinMapFromNodeSequence(nodeSequenceField.GetText()),
      nodeSequenceField,
    );
    aSymbol.RemoveField(nodeSequenceField);
  }

  if (modelField) {
    modelInfo = new FIELD_INFO(getSIValue(modelField), modelField);
    aSymbol.RemoveField(modelField);
  } else if (valueField) {
    modelInfo = new FIELD_INFO(getSIValue(valueField), valueField);
    modelFromValueField = true;
  }

  if (libFileField) {
    libInfo = new FIELD_INFO(libFileField.GetText(), libFileField);
    aSymbol.RemoveField(libFileField);
  }

  // Upstream trims these in place, so the fields made from them are trimmed too.
  deviceInfo.m_Text = deviceInfo.m_Text.trim();
  libInfo.m_Text = libInfo.m_Text.trim();
  modelInfo.m_Text = modelInfo.m_Text.trim();

  const device = deviceInfo.m_Text;
  const lib = libInfo.m_Text;
  let model = modelInfo.m_Text;
  let modelLineParams = '';

  let libraryModel = false;
  let inferredModel = false;
  let internalModel = false;

  if (lib !== '') {
    const reporter = new WX_STRING_REPORTER();
    const libMgr = new SIM_LIB_MGR(aProject);
    const embeddedFilesStack: EMBEDDED_FILES[] = [];

    if (!(aSymbol instanceof LIB_SYMBOL)) {
      const schematicFiles = aSymbol.Schematic()?.GetEmbeddedFiles();

      if (schematicFiles) embeddedFilesStack.push(schematicFiles);
    }

    const symbolEmbeddedFiles = aSymbol.GetEmbeddedFiles();

    if (symbolEmbeddedFiles) {
      embeddedFilesStack.push(symbolEmbeddedFiles);

      if (aSymbol instanceof LIB_SYMBOL) aSymbol.AppendParentEmbeddedFiles(embeddedFilesStack);
      else aSymbol.GetLibSymbolRef()?.AppendParentEmbeddedFiles(embeddedFilesStack);
    }

    libMgr.SetFilesStack(embeddedFilesStack);

    // Pull out any following parameters from model name
    const space = model.indexOf(' ');

    if (space >= 0) {
      modelLineParams = model.slice(space + 1);
      model = model.slice(0, space);
    }

    modelInfo.m_Text = model;

    const simModel = libMgr.CreateModelFromLibrary(
      lib,
      model,
      [],
      false,
      0,
      sortedPins(),
      reporter,
    );

    // On a message, fall back to raw spice model
    libraryModel = !reporter.HasMessage();

    if (pinMapInfo.IsEmpty()) {
      // Try to generate a default pin map from the SIM_MODEL's pins; if that fails,
      // generate one from the symbol's pins
      pinMapInfo.m_Text = simModel.model.Serializer().GeneratePins();

      if (pinMapInfo.IsEmpty()) pinMapInfo.m_Text = generateDefaultPinMapFromSymbol(sortedPins());
    }
  } else if (/^[RLCVI]$/.test(device) && prefix.startsWith(device) && modelFromValueField) {
    inferredModel = true;
  } else if (device === 'V' || device === 'I') {
    // See if we have a SPICE time-dependent function such as "sin(0 1 60)" or "sin 0 1 60"
    // that can be handled by a built-in SIM_MODEL_SOURCE.
    const [functionName, ...args] = model.split(/[() ]+/).filter((token) => token !== '');

    if (functionName !== undefined) {
      deviceSubtypeInfo.m_Text = functionName.toUpperCase();

      const type = TYPES.find(
        (t) =>
          device === SpiceInfo(t).itemType &&
          deviceSubtypeInfo.m_Text === SpiceInfo(t).functionName,
      );

      if (type !== undefined) {
        try {
          const simModel = CreateModelOfType(type);

          if (deviceSubtypeInfo.m_Text === 'DC' && args.length === 1) {
            if (!valueField) return;

            valueField.SetText(args[0]!);
            modelFromValueField = false;
          } else {
            args.forEach((arg, ii) => simModel.SetParamValue(ii, arg, NOTATION.SPICE));

            deviceSubtypeInfo.m_Text = TypeInfo(type).fieldValue;

            spiceParamsInfo = modelInfo.copy();
            spiceParamsInfo.m_Text = simModel.Serializer().GenerateParams();
          }

          internalModel = true;

          if (pinMapInfo.IsEmpty()) {
            // Generate a default pin map from the SIM_MODEL's pins
            simModel.createPins(sortedPins());
            pinMapInfo.m_Text = simModel.Serializer().GeneratePins();
          }
        } catch {
          // Fall back to raw spice model
        }
      }
    }
  }

  if (libraryModel) {
    aSymbol.AddField(libInfo.CreateField(aSymbol, SIM_LIBRARY_FIELD));

    const nameField = modelInfo.CreateField(aSymbol, SIM_NAME_FIELD);
    aSymbol.AddField(nameField);

    if (modelLineParams !== '') {
      const nameBBox = nameField.GetBoundingBox();
      // Add space between model name and additional parameters
      const nameWidth = nameBBox.GetWidth() + KiROUND(nameBBox.GetHeight() * 1.25);

      spiceParamsInfo = modelInfo.copy();
      spiceParamsInfo.m_Text = modelLineParams;
      spiceParamsInfo.m_OffsetX =
        nameBBox.GetWidth() +
        (nameField.GetHorizJustify() === GR_TEXT_H_ALIGN_T.GR_TEXT_H_ALIGN_RIGHT
          ? -nameWidth
          : nameWidth);

      aSymbol.AddField(spiceParamsInfo.CreateField(aSymbol, SIM_PARAMS_FIELD));
    }

    if (modelFromValueField) valueField!.SetText('${SIM.NAME}');
  } else if (inferredModel) {
    // DeviceType is left in the reference designator and Model is left in the value field,
    // so there's nothing to do here....
  } else if (internalModel) {
    aSymbol.AddField(deviceInfo.CreateField(aSymbol, SIM_DEVICE_FIELD));

    if (!deviceSubtypeInfo.IsEmpty()) {
      aSymbol.AddField(deviceSubtypeInfo.CreateField(aSymbol, SIM_DEVICE_SUBTYPE_FIELD));
    }

    if (!spiceParamsInfo.IsEmpty()) {
      aSymbol.AddField(spiceParamsInfo.CreateField(aSymbol, SIM_PARAMS_FIELD));
    }

    if (modelFromValueField) valueField!.SetText('${SIM.PARAMS}');
  } else {
    // Insert a raw spice model as a substitute.
    if (device === '' && lib === '') {
      spiceParamsInfo = modelInfo.copy();
    } else {
      spiceParamsInfo.m_Text = `type="${device}" model="${model}" lib="${lib}"`;
    }

    deviceInfo.m_Text = DeviceInfo(DEVICE_T.SPICE).fieldValue;

    aSymbol.AddField(deviceInfo.CreateField(aSymbol, SIM_DEVICE_FIELD));
    aSymbol.AddField(spiceParamsInfo.CreateField(aSymbol, SIM_PARAMS_FIELD));

    if (modelFromValueField) aSymbol.GetField(FIELD_T.VALUE)?.SetText('${SIM.PARAMS}');

    // We know nothing about the SPICE model here, so we've got no choice but to generate
    // the default pin map from the symbol's pins.
    if (pinMapInfo.IsEmpty()) pinMapInfo.m_Text = generateDefaultPinMapFromSymbol(sortedPins());
  }

  if (!pinMapInfo.IsEmpty()) aSymbol.AddField(pinMapInfo.CreateField(aSymbol, SIM_PINS_FIELD));
}
