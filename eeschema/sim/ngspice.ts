// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/ngspice.{h,cpp}`: `NGSPICE`, the simulator behind SPICE_SIMULATOR.
 *
 * libngspice is on the other side of a Worker (ngspice_engine.ts), so `init_dll`'s search for the
 * library, its code models and spinit happens there. The signal handlers are the worker's errors:
 * one that falls over is reported as a crash and replaced.
 */
import type { Reporter } from '@ziroeda/common/reporter.js';
import { STRING_FORMATTER } from '@ziroeda/common/richio.js';
import { wxFileExists, wxNormalizePath, wxReadFileSync } from '@ziroeda/wx/filefn.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import { OPTION_SAVE_ALL_EVENTS } from '../netlist_exporters/netlist_exporter_spice.js';
import type {
  NGSPICE_FILE,
  NGSPICE_MESSAGE,
  NGSPICE_QUESTION,
  NGSPICE_REQUEST,
  NGSPICE_VECTOR,
} from './ngspice_engine.js';
import { SIM_TYPE } from './sim_types.js';
import type { SIMULATION_MODEL } from './simulator.js';
import { SPICE_CIRCUIT_MODEL } from './spice_circuit_model.js';
import {
  NGSPICE_COMPATIBILITY_MODE,
  NGSPICE_SETTINGS,
  type SPICE_SETTINGS,
} from './spice_settings.js';
import { type COMPLEX_VECTOR, SIM_STATE, SPICE_SIMULATOR } from './spice_simulator.js';

/** The Worker, or what stands in for it. */
export interface NGSPICE_PORT {
  postMessage(aRequest: NGSPICE_REQUEST): void;
  onmessage: ((e: { data: NGSPICE_MESSAGE }) => void) | null;
  onerror: ((e: { message?: string }) => void) | null;
  terminate(): void;
}

/**
 * How long Stop() waits. A deck of several analyses runs to its end without hearing anything
 * (ziro_glue.c), and only ends sooner with its worker.
 */
const HALT_TIMEOUT_MS = 1500;

const EMPTY = new Float64Array(0);

function createWorker(): NGSPICE_PORT {
  return new Worker(new URL('./ngspice_worker.ts', import.meta.url), {
    type: 'module',
  }) as unknown as NGSPICE_PORT;
}

/**
 * The files \a aNetlist reads - its includes, theirs, and any file a parameter names - which the
 * worker cannot open for itself. A relative path is from the file that has it, or \a aInputPath.
 */
export function CollectNetlistFiles(aNetlist: string, aInputPath: string): NGSPICE_FILE[] {
  const files = new Map<string, NGSPICE_FILE>();

  const scan = (aText: string, aDir: string): void => {
    for (const line of aText.split(/\r?\n/)) {
      const include = /^\s*\.(?:include|inc|incl|lib)\s+(?:"([^"]+)"|'([^']+)'|(\S+))/i.exec(line);
      const included = include ? (include[1] ?? include[2] ?? include[3]!) : null;
      const names =
        included !== null ? [included] : [...line.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);

      for (const name of names) {
        const path = wxNormalizePath(name.startsWith('/') ? name : `${aDir}/${name}`);

        if (files.has(path) || !wxFileExists(path)) continue;

        const data = wxReadFileSync(path);

        if (!data) continue;

        files.set(path, { path, data });

        if (included !== null) {
          scan(new TextDecoder('latin1').decode(data), path.slice(0, path.lastIndexOf('/')));
        }
      }
    }
  };

  scan(aNetlist, aInputPath.replace(/\/$/, ''));
  return [...files.values()];
}

export class NGSPICE extends SPICE_SIMULATOR {
  private m_port: NGSPICE_PORT | null = null;
  private m_nextId = 0;
  private readonly m_waiting = new Map<number, (aAnswer: unknown) => void>();
  private m_running = false;
  /** Current netlist */
  private m_netlist = '';
  private m_inputPath = '';

  constructor(private readonly m_createPort: () => NGSPICE_PORT = createWorker) {
    super();
  }

  override async Init(_aSettings: SPICE_SETTINGS | null = null): Promise<void> {
    await this.Command('reset');
    await this.updateNgspiceSettings();
  }

  override async Attach(
    aModel: SIMULATION_MODEL | null,
    aSimCommand: string,
    aSimOptions: number,
    aInputPath: string,
    aReporter: Reporter,
  ): Promise<boolean> {
    const formatter = new STRING_FORMATTER();

    this.m_inputPath = aInputPath;
    await this.ask({ t: 'inputPath', path: aInputPath });

    if (
      aModel instanceof SPICE_CIRCUIT_MODEL &&
      aModel.GetNetlist(aSimCommand, aSimOptions, formatter, aReporter)
    ) {
      await super.Attach(aModel, aSimCommand, aSimOptions, aInputPath, aReporter);

      if (!(await this.writeIbisModels(aModel, aReporter))) return false;

      await this.updateNgspiceSettings();
      await this.LoadNetlist(formatter.GetString());

      if (!(aSimOptions & OPTION_SAVE_ALL_EVENTS)) {
        await this.Command('echo Command: esave none');
        await this.Command('esave none');
      }

      return true;
    }

    await super.Attach(null, '', 0, '', aReporter);
    return false;
  }

  /**
   * The IBIS models' cache files. What simulating them takes goes to a second simulator, as
   * upstream's "ng-kibis", so that this one's circuit and messages are left alone.
   */
  private async writeIbisModels(
    aModel: SPICE_CIRCUIT_MODEL,
    aReporter: Reporter,
  ): Promise<boolean> {
    let kibis: NGSPICE | null = null;

    try {
      return await aModel.WriteIbisModels((netlist, outputFile) => {
        kibis ??= new NGSPICE(this.m_createPort);
        return kibis.ask<string>({ t: 'kibis', netlist, outputFile });
      }, aReporter);
    } finally {
      (kibis as NGSPICE | null)?.dropPort();
    }
  }

  override async LoadNetlist(aNetlist: string): Promise<boolean> {
    this.m_netlist = aNetlist === '' || aNetlist.endsWith('\n') ? aNetlist : `${aNetlist}\n`;

    await this.Command('remcirc');

    return (
      (await this.ask<boolean>({
        t: 'circ',
        netlist: this.m_netlist,
        files: CollectNetlistFiles(this.m_netlist, this.m_inputPath),
      })) ?? false
    );
  }

  override async Run(): Promise<boolean> {
    this.m_running = true;
    return (await this.ask<boolean>({ t: 'run' })) ?? false;
  }

  override async Stop(): Promise<boolean> {
    if (!this.m_running) return (await this.ask<boolean>({ t: 'halt' })) ?? false;

    let timer: ReturnType<typeof setTimeout> | undefined;

    const answered = await Promise.race([
      this.ask({ t: 'halt' }).then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), HALT_TIMEOUT_MS);
      }),
    ]);

    clearTimeout(timer);

    if (!answered) this.dropPort();

    return true;
  }

  override IsRunning(): boolean {
    return this.m_running;
  }

  override async Command(aCmd: string): Promise<boolean> {
    return (await this.ask<boolean>({ t: 'command', command: aCmd })) ?? false;
  }

  override async GetXAxis(aType: SIM_TYPE): Promise<string> {
    switch (aType) {
      case SIM_TYPE.ST_AC:
      case SIM_TYPE.ST_SP:
      case SIM_TYPE.ST_NOISE:
      case SIM_TYPE.ST_FFT:
        return 'frequency';

      case SIM_TYPE.ST_DC:
        // find plot, which ends with "-sweep"
        return (await this.AllVectors()).find((v) => v.toLowerCase().endsWith('-sweep')) ?? 'sweep';

      case SIM_TYPE.ST_TRAN:
        return 'time';

      default:
        return '';
    }
  }

  override async CurrentPlotName(): Promise<string> {
    return (await this.ask<string>({ t: 'curPlot' })) ?? '';
  }

  override async AllVectors(): Promise<string[]> {
    return (await this.ask<string[]>({ t: 'allVecs' })) ?? [];
  }

  override async GetComplexVector(aName: string, aMaxLen = -1): Promise<COMPLEX_VECTOR> {
    const v = await this.vector(aName, aMaxLen);

    return v ? { re: v.re, im: v.im ?? new Float64Array(v.re.length) } : { re: EMPTY, im: EMPTY };
  }

  override async GetRealVector(aName: string, aMaxLen = -1): Promise<Float64Array> {
    return (await this.vector(aName, aMaxLen))?.re ?? EMPTY;
  }

  override async GetImaginaryVector(aName: string, aMaxLen = -1): Promise<Float64Array> {
    return (await this.vector(aName, aMaxLen))?.im ?? EMPTY;
  }

  override async GetGainVector(aName: string, aMaxLen = -1): Promise<Float64Array> {
    const v = await this.vector(aName, aMaxLen);
    const im = v?.im;

    // A real vector is given as it is, sign and all
    return im ? v.re.map((re, ii) => Math.hypot(re, im[ii]!)) : (v?.re ?? EMPTY);
  }

  override async GetPhaseVector(aName: string, aMaxLen = -1): Promise<Float64Array> {
    const v = await this.vector(aName, aMaxLen);
    const im = v?.im;

    return im ? v.re.map((re, ii) => Math.atan2(im[ii]!, re)) : new Float64Array(v?.re.length ?? 0); // well, that's life
  }

  override GetSettingCommands(): string[] {
    const settings = this.Settings();

    if (!(settings instanceof NGSPICE_SETTINGS)) return [];

    switch (settings.GetCompatibilityMode()) {
      case NGSPICE_COMPATIBILITY_MODE.USER_CONFIG:
        return [];
      case NGSPICE_COMPATIBILITY_MODE.NGSPICE:
        return ['unset ngbehavior'];
      case NGSPICE_COMPATIBILITY_MODE.PSPICE:
        return ['set ngbehavior=psa'];
      case NGSPICE_COMPATIBILITY_MODE.LTSPICE:
        return ['set ngbehavior=lta'];
      case NGSPICE_COMPATIBILITY_MODE.LT_PSPICE:
        return ['set ngbehavior=ltpsa'];
      case NGSPICE_COMPATIBILITY_MODE.HSPICE:
        return ['set ngbehavior=hsa'];
    }
  }

  override GetNetlist(): string {
    return this.m_netlist;
  }

  override async Clean(): Promise<void> {
    await this.Command('destroy all');
  }

  private async updateNgspiceSettings(): Promise<void> {
    for (const command of this.GetSettingCommands()) await this.Command(command);
  }

  private async vector(aName: string, aMaxLen: number): Promise<NGSPICE_VECTOR> {
    return aMaxLen === 0
      ? null
      : this.ask<NGSPICE_VECTOR>({ t: 'vec', name: aName, maxLen: aMaxLen });
  }

  /** The answer, or null when the worker went before it gave one. */
  private ask<T>(aQuestion: NGSPICE_QUESTION): Promise<T | null> {
    if (!this.m_port) {
      this.m_port = this.m_createPort();
      this.m_port.onmessage = (e): void => this.onMessage(e.data);
      this.m_port.onerror = (e): void => this.onCrash(e.message || _('Unknown error'));
    }

    const id = this.m_nextId++;

    return new Promise((resolve) => {
      this.m_waiting.set(id, resolve as (aAnswer: unknown) => void);
      this.m_port!.postMessage({ ...aQuestion, id });
    });
  }

  private onMessage(aMessage: NGSPICE_MESSAGE): void {
    switch (aMessage.t) {
      case 'answer':
        this.m_waiting.get(aMessage.id)?.(aMessage.answer);
        this.m_waiting.delete(aMessage.id);
        break;

      case 'chars':
        // strip stdout/stderr from the line
        for (const line of aMessage.lines) {
          this.m_reporter?.Report(line.replace(/^(?:stdout|stderr) /i, ''));
        }
        break;

      case 'running':
        this.setRunning(aMessage.running);
        break;

      case 'exit':
        this.m_reporter?.Report(
          _(
            'Simulation terminated by ngspice. This may be caused by insufficient memory or an internal error. The simulator will be reset.',
          ),
        );
        this.setRunning(false);
        break;

      case 'crash':
        this.reportCrash(aMessage.message);
        break;
    }
  }

  private setRunning(aRunning: boolean): void {
    this.m_running = aRunning;
    this.m_stateListener?.OnSimStateChange(
      this,
      aRunning ? SIM_STATE.SIM_RUNNING : SIM_STATE.SIM_IDLE,
    );
  }

  private reportCrash(aWhat: string): void {
    this.m_reporter?.Report(
      wxFormat(
        _(
          'Simulation crashed (%s). This is usually caused by a bug in ngspice or an invalid netlist. The simulator will be reset.',
        ),
        aWhat,
      ),
    );
  }

  /** The worker itself failed: it could not load, or threw outside a question. */
  private onCrash(aWhat: string): void {
    this.reportCrash(aWhat);
    this.dropPort();
  }

  private dropPort(): void {
    this.m_port?.terminate();
    this.m_port = null;

    for (const resolve of this.m_waiting.values()) resolve(null);

    this.m_waiting.clear();

    if (this.m_running) this.setRunning(false);
  }
}

let ngspiceInstance: NGSPICE | null = null;

/** `SIMULATOR::CreateInstance( aName )`: the one simulator (currently only ngspice is handled). */
export function CreateSimulatorInstance(): SPICE_SIMULATOR {
  ngspiceInstance ??= new NGSPICE();
  return ngspiceInstance;
}
