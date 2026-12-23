// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/spice_circuit_model.{h,cpp}`: `SPICE_CIRCUIT_MODEL`, the special netlist exporter
 * flavor that allows one to override simulation commands.
 */
import type { Reporter } from '@ziroeda/common/reporter.js';
import type { OUTPUTFORMATTER } from '@ziroeda/common/richio.js';
import {
  NETLIST_EXPORTER_SPICE,
  OPTION_SIM_COMMAND,
} from '../netlist_exporters/netlist_exporter_spice.js';
import {
  SIM_TYPE,
  type SIM_TRACE_TYPE,
  SPT_CURRENT,
  SPT_POWER,
  SPT_UNKNOWN,
  SPT_VOLTAGE,
} from './sim_types.js';
import { SPICE_VALUE } from './spice_value.js';

export interface SPICE_DC_PARAMS {
  m_source: string;
  m_vstart: SPICE_VALUE;
  m_vend: SPICE_VALUE;
  m_vincrement: SPICE_VALUE;
}

export interface SPICE_PZ_PARAMS {
  transferFunction: string;
  input: string;
  inputRef: string;
  output: string;
  outputRef: string;
  poles: boolean;
  zeros: boolean;
}

/** What a `.noise` command states; what it leaves out is undefined. */
export interface SPICE_NOISE_PARAMS {
  output: string;
  ref: string;
  source?: string;
  scale?: string;
  pts?: SPICE_VALUE;
  fStart?: SPICE_VALUE;
  fStop?: SPICE_VALUE;
  saveAll: boolean;
}

/** `wxStringTokenizer( aText, " \t", wxTOKEN_STRTOK )` */
const tokenize = (aText: string, aDelimiters = /[ \t]+/): string[] =>
  aText.split(aDelimiters).filter((token) => token !== '');

const SIM_TYPES: readonly [string, SIM_TYPE][] = [
  ['.ac', SIM_TYPE.ST_AC],
  ['.dc', SIM_TYPE.ST_DC],
  ['.tran', SIM_TYPE.ST_TRAN],
  ['.disto', SIM_TYPE.ST_DISTO],
  ['.noise', SIM_TYPE.ST_NOISE],
  ['.pz', SIM_TYPE.ST_PZ],
  ['.sens', SIM_TYPE.ST_SENS],
  ['.sp', SIM_TYPE.ST_SP],
  ['.tf', SIM_TYPE.ST_TF],
];

export class SPICE_CIRCUIT_MODEL extends NETLIST_EXPORTER_SPICE {
  /**
   * Return name of Spice dataset for a specific trace.
   *
   * @param aVector is name of the vector produced by ngspice
   * @return the signal in form V(R1), Ib(Q2), I(L8), and its type, SPT_UNKNOWN if the vector is of
   *   a different, unsupported one.
   */
  VectorToSignal(aVector: string): { type: SIM_TRACE_TYPE; signal: string } {
    const BRANCH = '#branch';
    const POWER = ':power';

    // See ngspice manual chapt. 31.1 "Accessing internal device parameters"
    const parameter = /^@(\w*[.\w+]*)\[(\w*)\]$/.exec(aVector);

    if (!parameter) {
      if (aVector.endsWith(BRANCH)) {
        return { type: SPT_CURRENT, signal: `I(${aVector.slice(0, -BRANCH.length)})` };
      }

      if (aVector.endsWith(POWER)) {
        return { type: SPT_POWER, signal: `P(${aVector.slice(0, -POWER.length)})` };
      }

      return { type: SPT_VOLTAGE, signal: `V(${aVector})` };
    }

    const paramType = parameter[2]!;

    // this is a branch current
    if (paramType[0]?.toLowerCase() === 'i') {
      return {
        type: SPT_CURRENT,
        signal: `I${paramType.slice(1)}(${parameter[1]!.toUpperCase()})`,
      };
    }

    return { type: SPT_UNKNOWN, signal: '' };
  }

  GetNetlist(
    aCommand: string,
    aOptions: number,
    aFormatter: OUTPUTFORMATTER,
    aReporter: Reporter,
  ): boolean {
    return this.DoWriteNetlist(aCommand, aOptions, aFormatter, aReporter);
  }

  /** Return simulation command directives placed in schematic sheets (if any). */
  GetSchTextSimCommand(): string {
    this.ReadDirectives(0);

    return this.GetDirectives()
      .filter((directive) => SPICE_CIRCUIT_MODEL.IsSimCommand(directive))
      .map((directive) => `${directive}\r\n`)
      .join('')
      .trimEnd();
  }

  /** Parse a two-source .dc command directive into its symbols; null when it is not one. */
  ParseDCCommand(
    aCmd: string,
  ): { source1: SPICE_DC_PARAMS; source2: SPICE_DC_PARAMS | null } | null {
    if (!aCmd.toLowerCase().startsWith('.dc')) return null;

    const tokens = tokenize(aCmd.slice(3));

    const source = (aFirst: number): SPICE_DC_PARAMS => ({
      m_source: tokens[aFirst] ?? '',
      m_vstart: new SPICE_VALUE(tokens[aFirst + 1] ?? ''),
      m_vend: new SPICE_VALUE(tokens[aFirst + 2] ?? ''),
      m_vincrement: new SPICE_VALUE(tokens[aFirst + 3] ?? ''),
    });

    return { source1: source(0), source2: tokens.length > 4 ? source(4) : null };
  }

  ParsePZCommand(aCmd: string): SPICE_PZ_PARAMS | null {
    if (!aCmd.toLowerCase().startsWith('.pz')) return null;

    const tokens = tokenize(aCmd.slice(3));
    const analysis = tokens[5]?.toLowerCase();

    return {
      input: tokens[0] ?? '',
      inputRef: tokens[1] ?? '',
      output: tokens[2] ?? '',
      outputRef: tokens[3] ?? '',
      transferFunction: tokens[4] ?? 'vol',
      poles: analysis !== 'zer',
      zeros: analysis !== 'pol',
    };
  }

  ParseNoiseCommand(aCmd: string): SPICE_NOISE_PARAMS | null {
    if (!aCmd.toLowerCase().startsWith('.noise')) return null;

    let cmd = aCmd.slice(6).trimStart();

    if (!cmd.toLowerCase().startsWith('v(')) return null;

    cmd = cmd.slice(2);

    // wxString::Before( ')' ) is BeforeLast and After( ')' ) is AfterFirst, both '' without one
    const nodes = tokenize(cmd.slice(0, Math.max(cmd.lastIndexOf(')'), 0)), /[ ,\t]+/);
    const tokens = cmd.includes(')') ? tokenize(cmd.slice(cmd.indexOf(')') + 1)) : [];
    const params: SPICE_NOISE_PARAMS = {
      output: nodes[0] ?? '',
      ref: nodes[1] ?? '',
      saveAll: false,
    };

    params.source = tokens.shift();

    if (/^(dec|oct|lin)$/i.test(tokens[0] ?? '')) params.scale = tokens.shift();

    if (tokens[0] !== undefined) params.pts = new SPICE_VALUE(tokens[0]);
    if (tokens[1] !== undefined) params.fStart = new SPICE_VALUE(tokens[1]);
    if (tokens[2] !== undefined) params.fStop = new SPICE_VALUE(tokens[2]);

    params.saveAll = tokens.length > 3;

    return params;
  }

  /** Determine if a directive is a simulation command. */
  static IsSimCommand(aCmd: string): boolean {
    return SPICE_CIRCUIT_MODEL.CommandToSimType(aCmd) !== SIM_TYPE.ST_UNKNOWN;
  }

  /** Return simulation type basing on a simulation command directive. */
  static CommandToSimType(aCmd: string): SIM_TYPE {
    const cmd = aCmd.toLowerCase().trimEnd();

    if (cmd === '.op') return SIM_TYPE.ST_OP;

    const known = SIM_TYPES.find(([name]) => cmd.startsWith(name));

    if (known) return known[1];

    if (cmd.startsWith('fft') || cmd.includes('\nfft')) return SIM_TYPE.ST_FFT;

    return SIM_TYPE.ST_UNKNOWN;
  }

  protected override WriteDirectives(
    aSimCommand: string,
    aSimOptions: number,
    aFormatter: OUTPUTFORMATTER,
  ): void {
    super.WriteDirectives(
      aSimCommand,
      aSimCommand === '' ? aSimOptions | OPTION_SIM_COMMAND : aSimOptions,
      aFormatter,
    );

    if (aSimCommand === '') return;

    if (SPICE_CIRCUIT_MODEL.CommandToSimType(aSimCommand) === SIM_TYPE.ST_FFT) {
      aFormatter.Print(0, `.control\n${aSimCommand}\n.endc\n`);
    } else {
      aFormatter.Print(0, `${aSimCommand}\n`);
    }
  }
}
