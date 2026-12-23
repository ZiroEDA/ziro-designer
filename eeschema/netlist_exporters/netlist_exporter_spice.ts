// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/netlist_exporters/netlist_exporter_spice.{h,cpp}` (`NETLIST_EXPORTER_SPICE`): the
 * schematic as a SPICE netlist, for the simulator and for File > Export Netlist.
 *
 * An IBIS model is a cache file the netlist includes. Upstream writes it as it reads the symbol,
 * simulating as needed; here it stays empty until `WriteIbisModels`, which a simulator calls.
 */
import { ExpandEnvVarSubstitutions } from '@ziroeda/common/common.js';
import { ResolveFile } from '@ziroeda/common/env_paths.js';
import { IO_ERROR } from '@ziroeda/common/exceptions.js';
import { MARKUP_PARSER, type NODE } from '@ziroeda/common/markup_parser.js';
import { PATHS } from '@ziroeda/common/paths.js';
import { Pgm } from '@ziroeda/common/pgm_base.js';
import {
  type Reporter,
  RPT_SEVERITY_ERROR,
  RPT_SEVERITY_UNDEFINED,
} from '@ziroeda/common/reporter.js';
import type { OUTPUTFORMATTER } from '@ziroeda/common/richio.js';
import { unescapeString } from '@ziroeda/common/string_utils.js';
import { FIELD_T } from '@ziroeda/common/template_fieldnames.js';
import { KICAD_T } from '@ziroeda/core/typeinfo.js';
import { parse, parse_error } from '@ziroeda/pegtl';
import { wxGetTempDir, wxWriteFileSync } from '@ziroeda/wx/filefn.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import { GetFieldValue, SCH_FIELD } from '../sch_field.js';
import { SCH_SHEET_LIST, type SCH_SHEET_PATH } from '../sch_sheet_path.js';
import type { SCH_SYMBOL } from '../sch_symbol.js';
import type { SCH_TEXT } from '../sch_text.js';
import type { SCH_TEXTBOX } from '../sch_textbox.js';
import type { SCHEMATIC } from '../schematic.js';
import type { KIBIS_SIMULATE } from '../sim/kibis/kibis.js';
import { SIM_LIB_MGR } from '../sim/sim_lib_mgr.js';
import { SIM_LIBRARY_SPICE } from '../sim/sim_library_spice.js';
import { SIM_MODEL_IBIS, SPICE_GENERATOR_IBIS } from '../sim/sim_model_ibis.js';
import { SIM_MODEL_RAW_SPICE } from '../sim/sim_model_raw_spice.js';
import { SIM_NODES_FORMAT_FIELD, SIM_PINS_FIELD } from '../sim/sim_model_types.js';
import { nodeSequenceGrammar, spiceUnitSelector } from '../sim/sim_xspice_parser.js';
import { makeSpiceItem, type SPICE_ITEM } from '../sim/spice_generator.js';
import { NETLIST_EXPORTER_BASE, type PIN_INFO } from './netlist_exporter_base.js';

/** `NETLIST_EXPORTER_SPICE::OPTIONS`. */
export const OPTION_ADJUST_INCLUDE_PATHS = 0x0010;
export const OPTION_ADJUST_PASSIVE_VALS = 0x0020;
export const OPTION_SAVE_ALL_VOLTAGES = 0x0040;
export const OPTION_SAVE_ALL_CURRENTS = 0x0080;
export const OPTION_SAVE_ALL_DISSIPATIONS = 0x0100;
export const OPTION_CUR_SHEET_AS_ROOT = 0x0200;
export const OPTION_SIM_COMMAND = 0x0400;
export const OPTION_SAVE_ALL_EVENTS = 0x0800;
export const OPTION_DEFAULT_FLAGS =
  OPTION_ADJUST_INCLUDE_PATHS |
  OPTION_ADJUST_PASSIVE_VALS |
  OPTION_SAVE_ALL_VOLTAGES |
  OPTION_SAVE_ALL_CURRENTS |
  OPTION_SAVE_ALL_DISSIPATIONS |
  OPTION_SAVE_ALL_EVENTS;

export class NAME_GENERATOR {
  private readonly m_names = new Set<string>();

  Generate(aProposedName: string): string {
    let name = aProposedName;
    let ii = 1;

    while (this.m_names.has(name)) name = `${aProposedName}#${ii++}`;

    this.m_names.add(name);
    return name;
  }

  /** Forget every previously generated name so a reused exporter starts each netlist clean. */
  Clear(): void {
    this.m_names.clear();
  }
}

/** Text with one of these on a line of its own is sent to SPICE (`ReadDirectives`). */
const DIRECTIVES: ReadonlySet<string> = new Set(
  (
    'AC CONTROL CSPARAM DISTO DC ELSE ELSEIF END ENDC ENDIF ENDS FOUR FUNC GLOBAL IC IF ' +
    'INCLUDE LIB MEAS MODEL NODESET NOISE OP OPTIONS PARAM PLOT PRINT PROBE PZ SAVE SENS SP ' +
    'SUBCKT TEMP TF TITLE TRAN WIDTH'
  )
    .split(' ')
    .map((name) => `.${name}`),
);

/** The directives that say what to simulate, kept out unless OPTION_SIM_COMMAND asks for them. */
const SIM_COMMANDS: ReadonlySet<string> = new Set(
  'AC DC TRAN OP DISTO NOISE PZ SENS TF'.split(' ').map((name) => `.${name}`),
);

/** `wxStringTokenizer( text, delims, wxTOKEN_STRTOK )`: no empty tokens. */
const tokens = (aText: string, aDelimiters: RegExp): string[] =>
  aText.split(aDelimiters).filter((token) => token !== '');

/** Whether a line sends its text to SPICE: a directive, or a mutual inductor `K1 L1 L2 0.9`. */
function isDirectiveLine(aLine: string): boolean {
  const line = aLine.toUpperCase();

  if (line.startsWith('.')) return DIRECTIVES.has(line.split(' ', 1)[0]!);

  if (!line.startsWith('K')) return false;

  // That's probably distinctive enough not to bother trying to parse the coupling value.  If
  // there's anything else, assume it's the value.
  const [, inductor1, inductor2, value] = tokens(line, /[ \t]/);

  return !!inductor1?.startsWith('L') && !!inductor2?.startsWith('L') && value !== undefined;
}

export class NETLIST_EXPORTER_SPICE extends NETLIST_EXPORTER_BASE {
  protected m_libMgr: SIM_LIB_MGR;
  /** Generates unique model names. */
  private readonly m_modelNameGenerator = new NAME_GENERATOR();
  /** SPICE directives found in the schematic sheet */
  private m_directives: string[] = [];
  /** include directives found in symbols */
  private readonly m_rawIncludes = new Set<string>();
  private readonly m_nets = new Set<string>();
  /** The IBIS models' cache files, and what writes the text of each. */
  private readonly m_ibisFiles = new Map<string, ReturnType<SPICE_GENERATOR_IBIS['IbisDevice']>>();
  /** Items representing schematic symbols in SPICE world. */
  private m_items: SPICE_ITEM[] = [];

  constructor(aSchematic: SCHEMATIC) {
    super(aSchematic);
    this.m_libMgr = new SIM_LIB_MGR(aSchematic.Project());
    this.m_libMgr.SetFilesStack([aSchematic.GetEmbeddedFiles()]);
  }

  /** Write the netlist in aFormatter. */
  DoWriteNetlist(
    aSimCommand: string,
    aSimOptions: number,
    aFormatter: OUTPUTFORMATTER,
    aReporter: Reporter,
  ): boolean {
    // Cleanup list to avoid duplicate if the netlist exporter is run more than once.
    this.m_rawIncludes.clear();

    const result = this.ReadSchematicAndLibraries(aSimOptions, aReporter);

    this.WriteHead(aFormatter, aSimOptions);

    this.writeIncludes(aFormatter, aSimOptions, aReporter);
    this.writeModels(aFormatter);

    // Skip this if there is no netlist to avoid an ngspice segfault
    if (this.m_items.length > 0) this.WriteDirectives(aSimCommand, aSimOptions, aFormatter);

    this.writeItems(aFormatter);

    this.WriteTail(aFormatter, aSimOptions);

    return result;
  }

  protected WriteHead(aFormatter: OUTPUTFORMATTER, _aNetlistOptions: number): void {
    aFormatter.Print(0, '.title KiCad schematic\n');
  }

  protected WriteTail(aFormatter: OUTPUTFORMATTER, _aNetlistOptions: number): void {
    aFormatter.Print(0, '.end\n');
  }

  /**
   * Process the schematic and Spice libraries to create net mapping and a list of SPICE_ITEMs.
   * @return True if successful.
   */
  ReadSchematicAndLibraries(aNetlistOptions: number, aReporter: Reporter): boolean {
    const refNames = new Set<string>(); // Set of reference names to check for duplication.
    const ncCounter = { value: 1 };
    const variant = this.m_schematic.GetCurrentVariant();

    this.ReadDirectives(aNetlistOptions);

    this.m_nets.clear();
    this.m_items = [];
    this.m_modelNameGenerator.Clear();
    this.m_referencesAlreadyFound.Clear();
    this.m_libParts.clear();
    this.m_ibisFiles.clear();

    for (const sheet of this.BuildSheetList(aNetlistOptions)) {
      for (const item of sheet.LastScreen()?.Items().OfType(KICAD_T.SCH_SYMBOL_T) ?? []) {
        const symbol = this.findNextSymbol(item as unknown as SCH_SYMBOL, sheet);

        if (!symbol || symbol.ResolveExcludedFromSim(sheet, variant)) continue;

        try {
          const spiceItem = makeSpiceItem();
          const pins = this.CreatePinList(symbol, sheet, true);

          for (const field of symbol.GetFields()) {
            const copy = new SCH_FIELD(symbol, FIELD_T.USER, field.GetName());

            copy.SetText(
              field.GetId() === FIELD_T.REFERENCE
                ? symbol.GetRef(sheet)
                : field.GetShownText(sheet, false, 0, variant),
            );
            spiceItem.fields.push(copy);
          }

          this.readRefName(sheet, symbol, spiceItem, refNames);
          this.readModel(sheet, symbol, spiceItem, variant, aReporter);
          this.readPinNumbers(spiceItem, pins);
          this.readPinNetNames(spiceItem, pins, ncCounter);
          this.readNodePattern(spiceItem);

          this.m_items.push(spiceItem);
        } catch (e) {
          if (!(e instanceof IO_ERROR)) throw e;

          aReporter.Report(e.What(), RPT_SEVERITY_ERROR);
        }
      }
    }

    return !aReporter.HasMessageOfSeverity(RPT_SEVERITY_UNDEFINED | RPT_SEVERITY_ERROR);
  }

  /**
   * Write the cache files of the IBIS models the netlist includes.
   * @return True if none of them reported an error.
   */
  async WriteIbisModels(aSimulate: KIBIS_SIMULATE, aReporter: Reporter): Promise<boolean> {
    for (const [path, write] of this.m_ibisFiles) {
      wxWriteFileSync(path, new TextEncoder().encode(await write(aSimulate, aReporter)));
    }

    return !aReporter.HasMessageOfSeverity(RPT_SEVERITY_UNDEFINED | RPT_SEVERITY_ERROR);
  }

  /** Remove formatting wrappers and replace illegal spice net name characters with underscores. */
  static ConvertToSpiceMarkup(aNetName: string): string {
    let name = '';

    const convertMarkup = (aNode: NODE): void => {
      if (!aNode.is_root()) {
        // ~{CLK} is a different signal than CLK; V_{OUT} is just a pretty-printed version of VOUT
        if (aNode.isOverbar()) name += '~';

        if (aNode.has_content()) name += aNode.string();
      }

      for (const child of aNode.children) convertMarkup(child);
    };

    const root = new MARKUP_PARSER(aNetName).Parse();

    if (root) convertMarkup(root);

    // Replace all ngspice-disallowed chars in netnames by a '_'
    name = name.replace(/[%(),[\]<>~ ]/g, '_');

    // Make sure that SPICE zero should be zero anywhere, independent if it is local or not.
    // Therefore any signal ending with '/0' is rewritten as '0' to be recognized by SPICE.
    if (name.endsWith('/0') && !name.endsWith('//0')) name = '0';

    // Make sure that local ground signals with leading slash ('/gnd') are rewritten as gloabal gnd
    // to be recognized by SPICE as zero.
    if (name.toLowerCase() === '/gnd') name = name.slice(1);

    // A net name on the root sheet with a label '/foo' is going to get titled "//foo".  This
    // will trip up ngspice as "//" opens a line comment.
    if (name.startsWith('//')) name = `/root/${name.slice(2)}`;

    return name;
  }

  /** Return the list of nets. */
  GetNets(): ReadonlySet<string> {
    return this.m_nets;
  }

  /** Return name of Spice device corresponding to a schematic symbol. */
  GetItemName(aRefName: string): string {
    const item = this.FindItem(aRefName);

    return item ? item.model!.SpiceGenerator().ItemName(item) : '';
  }

  /** Return the list of items representing schematic symbols in the Spice world. */
  GetItems(): readonly SPICE_ITEM[] {
    return this.m_items;
  }

  /** Find and return the item corresponding to \a aRefName. */
  FindItem(aRefName: string): SPICE_ITEM | null {
    return this.m_items.find((item) => item.refName === aRefName) ?? null;
  }

  GetDirectives(): readonly string[] {
    return this.m_directives;
  }

  ReadDirectives(aNetlistOptions: number): void {
    this.m_directives = [];

    for (const sheet of this.BuildSheetList(aNetlistOptions)) {
      for (const item of sheet.LastScreen()?.Items() ?? []) {
        let text: string;

        if (item.Type() === KICAD_T.SCH_TEXT_T) {
          if (item.ResolveExcludedFromSim()) continue;
          text = (item as unknown as SCH_TEXT).GetShownText(sheet, false);
        } else if (item.Type() === KICAD_T.SCH_TEXTBOX_T) {
          if (item.ResolveExcludedFromSim()) continue;
          text = (item as unknown as SCH_TEXTBOX).GetShownText(null, sheet, false);
        } else {
          continue;
        }

        // Send anything that contains directives to SPICE
        if (tokens(text, /[\r\n]/).some(isDirectiveLine)) this.m_directives.push(text);
      }
    }
  }

  /**
   * Collect merged Sim.Pins from all units of a multi-unit symbol: `1=a 2=b …`, a pin number's
   * first mapping kept, or nothing for a single-unit one.
   */
  private collectMergedSimPins(aSymbol: SCH_SYMBOL, aSheet: SCH_SHEET_PATH): string {
    // Only process multi-unit symbols
    if ((aSymbol.GetLibSymbolRef()?.GetUnitCount() ?? 0) <= 1) return '';

    const ref = aSymbol.GetRef(aSheet);
    const pins = new Map<string, string>();

    const parsePins = (aUnit: SCH_SYMBOL, aUnitSheet: SCH_SHEET_PATH): void => {
      const field = aUnit.GetField(SIM_PINS_FIELD);

      for (const token of field ? tokens(field.GetShownText(aUnitSheet, false), /[ \t\r\n]/) : []) {
        const pos = token.indexOf('=');

        if (pos >= 0 && !pins.has(token.slice(0, pos))) {
          pins.set(token.slice(0, pos), token.slice(pos + 1));
        }
      }
    };

    // First, parse pins from the current symbol
    parsePins(aSymbol, aSheet);

    // Then, find all other units with the same reference and collect their Sim.Pins
    for (const sheet of this.m_schematic.Hierarchy()) {
      for (const item of sheet.LastScreen()?.Items().OfType(KICAD_T.SCH_SYMBOL_T) ?? []) {
        const other = item as unknown as SCH_SYMBOL;

        if (other !== aSymbol && other.GetRef(sheet) === ref) parsePins(other, sheet);
      }
    }

    return [...pins].map(([pinNumber, modelPin]) => `${pinNumber}=${modelPin}`).join(' ');
  }

  private readRefName(
    aSheet: SCH_SHEET_PATH,
    aSymbol: SCH_SYMBOL,
    aItem: SPICE_ITEM,
    aRefNames: Set<string>,
  ): void {
    aItem.refName = aSymbol.GetRef(aSheet);
    aRefNames.add(aItem.refName);
  }

  private readModel(
    aSheet: SCH_SHEET_PATH,
    aSymbol: SCH_SYMBOL,
    aItem: SPICE_ITEM,
    aVariantName: string,
    aReporter: Reporter,
  ): void {
    // For multi-unit symbols, collect merged Sim.Pins from all units
    const mergedSimPins = this.collectMergedSimPins(aSymbol, aSheet);

    const libModel = this.m_libMgr.CreateModel(
      aSheet,
      aSymbol,
      true,
      0,
      aVariantName,
      aReporter,
      mergedSimPins,
    );
    const model = libModel.model;

    aItem.baseModelName = libModel.name;
    aItem.model = model;

    const modelName = model.SpiceGenerator().ModelName(aItem);

    // Only uniquify names that KiCad itself defines with a .model line.  A subcircuit (or other
    // externally defined) name has to match the definition pulled in from its library verbatim, and
    // several symbols sharing one subcircuit must resolve to that same name, so it is left untouched.
    aItem.modelName = model.requiresSpiceModelLine(aItem)
      ? this.m_modelNameGenerator.Generate(modelName)
      : modelName;

    if (model instanceof SIM_MODEL_RAW_SPICE) {
      const path = model.FindParam('lib')?.value ?? '';

      if (path !== '') this.m_rawIncludes.add(path);
    } else if (model instanceof SIM_MODEL_IBIS) {
      this.addIbisFile(model.SpiceGenerator() as SPICE_GENERATOR_IBIS, aItem);
    }
  }

  private addIbisFile(aGenerator: SPICE_GENERATOR_IBIS, aItem: SPICE_ITEM): void {
    let cacheDir = `${PATHS.GetUserCachePath()}ibis/`;

    // A page's cache directory cannot be written; the temp directory can
    if (!PATHS.EnsurePathExists(cacheDir)) cacheDir = `${wxGetTempDir()}/ibis/`;

    const path = `${cacheDir}${aItem.refName}.cache`;

    wxWriteFileSync(path, new Uint8Array(0));

    this.m_ibisFiles.set(
      path,
      aGenerator.IbisDevice(
        aItem,
        (libPath, reporter) => this.m_libMgr.ResolveLibraryPath(libPath, reporter),
        cacheDir,
      ),
    );
    this.m_rawIncludes.add(path);
  }

  private readPinNumbers(aItem: SPICE_ITEM, aPins: readonly PIN_INFO[]): void {
    aItem.pinNumbers = aPins.map((pin) => pin.num);
  }

  private readPinNetNames(
    aItem: SPICE_ITEM,
    aPins: readonly PIN_INFO[],
    aNcCounter: { value: number },
  ): void {
    for (const pin of aPins) {
      const netName = this.GenerateItemPinNetName(pin.netName, aNcCounter);

      aItem.pinNetNames.push(netName);
      this.m_nets.add(netName);
    }
  }

  /** The Sim.NodesFormat field cut into one piece per node, each with its '?'. */
  private getNodePattern(aItem: SPICE_ITEM): string[] {
    const input = GetFieldValue(aItem.fields, SIM_NODES_FORMAT_FIELD, true, 0);
    const modifiers: string[] = [];

    if (input === '') return modifiers;

    try {
      const root = parse(nodeSequenceGrammar, input, 'Sim.NodesFormat field', spiceUnitSelector)!;
      let singleNodeModifier = '';

      for (const n of root.children) {
        // we want ']' to close previous ?; rest goes to the new singleNodeModifier
        if (n.is_type('squareBracketC')) modifiers[modifiers.length - 1] += n.string();
        else singleNodeModifier += n.string();

        if (n.is_type('nodeName')) {
          modifiers.push(singleNodeModifier);
          singleNodeModifier = '';
        }
      }
    } catch (e) {
      if (!(e instanceof parse_error)) throw e;

      throw new IO_ERROR(
        wxFormat(_("Error in parsing model '%s', error: '%s'"), aItem.refName, e.what()),
      );
    }

    return modifiers;
  }

  private readNodePattern(aItem: SPICE_ITEM): void {
    const xspicePattern = this.getNodePattern(aItem);

    if (xspicePattern.length === 0) return;

    if (xspicePattern.length !== aItem.pinNetNames.length) {
      throw new IO_ERROR(
        wxFormat(
          _(
            "Error in parsing model '%s', wrong number of nodes '?' in Sim.NodesFormat compared to connections",
          ),
          aItem.refName,
        ),
      );
    }

    // ngspice does not care about aditional spaces, and we make sure that "%d?" is separated
    aItem.pinNetNames = aItem.pinNetNames.map((netName, ii) =>
      xspicePattern[ii]!.replace('?', () => ` ${netName} `),
    );
  }

  private writeInclude(
    aFormatter: OUTPUTFORMATTER,
    aNetlistOptions: number,
    aPath: string,
    aReporter: Reporter,
  ): void {
    const project = this.m_schematic.Project();

    // First, expand env vars, if any. Path may have been authored by someone on a Windows box;
    // convert it to UNIX format
    const expandedPath = ExpandEnvVarSubstitutions(aPath, (aToken) =>
      project.TextVarResolver(aToken),
    ).replace(/\\/g, '/');
    let fullPath = expandedPath;

    if (aNetlistOptions & OPTION_ADJUST_INCLUDE_PATHS) {
      // Look for the library in known search locations.
      fullPath = ResolveFile(expandedPath, Pgm().GetLocalEnvVariables(), project);

      if (fullPath === '') {
        aReporter.Report(
          wxFormat(_("Could not find library file '%s'"), expandedPath),
          RPT_SEVERITY_ERROR,
        );
        fullPath = expandedPath;
      }
    }

    aFormatter.Print(0, `.include "${fullPath}"\n`);
  }

  private writeIncludes(
    aFormatter: OUTPUTFORMATTER,
    aNetlistOptions: number,
    aReporter: Reporter,
  ): void {
    for (const [path, library] of this.m_libMgr.GetLibraries()) {
      if (library instanceof SIM_LIBRARY_SPICE) {
        this.writeInclude(aFormatter, aNetlistOptions, path, aReporter);
      }
    }

    for (const path of [...this.m_rawIncludes].sort((a, b) => (a < b ? -1 : 1))) {
      this.writeInclude(aFormatter, aNetlistOptions, path, aReporter);
    }
  }

  private writeModels(aFormatter: OUTPUTFORMATTER): void {
    for (const item of this.m_items) {
      if (item.model!.IsEnabled())
        aFormatter.Print(0, item.model!.SpiceGenerator().ModelLine(item));
    }
  }

  private writeItems(aFormatter: OUTPUTFORMATTER): void {
    for (const item of this.m_items) {
      if (item.model!.IsEnabled()) aFormatter.Print(0, item.model!.SpiceGenerator().ItemLine(item));
    }
  }

  protected WriteDirectives(
    _aSimCommand: string,
    aSimOptions: number,
    aFormatter: OUTPUTFORMATTER,
  ): void {
    if (aSimOptions & OPTION_SAVE_ALL_VOLTAGES) aFormatter.Print(0, '.save all\n');

    if (aSimOptions & OPTION_SAVE_ALL_CURRENTS) aFormatter.Print(0, '.probe alli\n');

    if (aSimOptions & OPTION_SAVE_ALL_DISSIPATIONS) {
      for (const item of this.m_items) {
        // ngspice (v39) does not support power measurement for XSPICE devices
        // XPSICE devices are marked with 'A'
        const itemName = item.model!.SpiceGenerator().ItemName(item);

        if (item.model!.GetPinCount() >= 2 && itemName !== '' && !itemName.startsWith('A')) {
          aFormatter.Print(0, `.probe p(${itemName})\n`);
        }
      }
    }

    for (const directive of this.m_directives) {
      const simCommand = SIM_COMMANDS.has(directive.toUpperCase().split(' ', 1)[0]!);

      if (!simCommand || aSimOptions & OPTION_SIM_COMMAND) aFormatter.Print(0, `${directive}\n`);
    }
  }

  protected GenerateItemPinNetName(aNetName: string, aNcCounter: { value: number }): string {
    const netName = NETLIST_EXPORTER_SPICE.ConvertToSpiceMarkup(unescapeString(aNetName));

    return netName === '' ? `NC-${aNcCounter.value++}` : netName;
  }

  /** Return the paths of exported sheets (either all or the current one). */
  protected BuildSheetList(aNetlistOptions = 0): SCH_SHEET_PATH[] {
    const sheets =
      aNetlistOptions & OPTION_CUR_SHEET_AS_ROOT
        ? SCH_SHEET_LIST.build(this.m_schematic.CurrentSheet().Last())
        : this.m_schematic.Hierarchy();

    return sheets.filter((sheet) => !sheet.GetExcludedFromSim());
  }
}
