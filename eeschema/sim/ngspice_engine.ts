// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The simulator's side of the thread: ngspice's WebAssembly module and the questions `NGSPICE`
 * (ngspice.ts) asks it. ngspice_worker.ts puts it in a Worker; the tests run it as it is.
 *
 * KiCad loads libngspice and has it simulate on a thread of its own (`bg_run`). Here the module has
 * a worker's one thread, so a run goes in slices and the questions are answered between them.
 */
import createNgspice, { type NGSPICE_MODULE, type POINTER } from '@ziroeda/ngspice';

/** A file the netlist reads, at the path it reads it from. */
export interface NGSPICE_FILE {
  path: string;
  data: Uint8Array;
}

export type NGSPICE_QUESTION =
  | { t: 'command'; command: string }
  | { t: 'circ'; netlist: string; files: NGSPICE_FILE[] }
  /** A netlist that runs itself, for the text of the file it writes. It may `quit`. */
  | { t: 'kibis'; netlist: string; outputFile: string }
  | { t: 'inputPath'; path: string }
  | { t: 'curPlot' }
  | { t: 'allVecs' }
  | { t: 'vec'; name: string; maxLen: number }
  | { t: 'run' }
  | { t: 'halt' };

/** A vector's values, `im` null for a real one; null when there is none of that name. */
export type NGSPICE_VECTOR = { re: Float64Array; im: Float64Array | null } | null;

export type NGSPICE_REQUEST = NGSPICE_QUESTION & { id: number };

export type NGSPICE_MESSAGE =
  | { t: 'answer'; id: number; answer: unknown }
  /** cbSendChar: lines of output, in order, sent before whatever came after them. */
  | { t: 'chars'; lines: string[] }
  /** cbBGThreadRunning */
  | { t: 'running'; running: boolean }
  /** cbControlledExit: ngspice asked to be unloaded, and not because of a `quit`. */
  | { t: 'exit' }
  /** It fell over; the next question starts a new one. */
  | { t: 'crash'; message: string };

/** How long a run goes on before the questions that came meanwhile are answered. */
const SLICE_MS = 50;

/** `struct vector_info` (sharedspice.h) as wasm32 lays it out. */
const VECTOR_INFO = { realdata: 12, compdata: 16, length: 20 };

export class NGSPICE_ENGINE {
  private m_module: Promise<NGSPICE_MODULE> | null = null;
  private m_lines: string[] = [];
  private m_running = false;
  /** Set when ngspice has to be loaded again before it is asked anything. */
  private m_error = false;
  /** Questions are answered in order, whatever the first has to wait for. */
  private m_queue: Promise<void> = Promise.resolve();
  private m_nextSlice: (() => void) | null = null;

  constructor(
    private readonly m_post: (aMessage: NGSPICE_MESSAGE, aTransfer?: ArrayBuffer[]) => void,
    /** Run something once the messages that are waiting have been heard. */
    private readonly m_defer: (aWhat: () => void) => void,
  ) {}

  Ask(aRequest: NGSPICE_REQUEST): void {
    this.m_queue = this.m_queue.then(async () => {
      let answer: unknown = null;

      try {
        answer = this.answer(await this.module(), aRequest);
      } catch (e) {
        this.crashed(e);
      }

      this.flush();
      const vector = aRequest.t === 'vec' ? (answer as NGSPICE_VECTOR) : null;
      this.m_post(
        { t: 'answer', id: aRequest.id, answer },
        vector
          ? [vector.re, vector.im].flatMap((v) => (v ? [v.buffer as ArrayBuffer] : []))
          : undefined,
      );
    });
  }

  /** `NGSPICE::validate` and `init_dll`. */
  private module(): Promise<NGSPICE_MODULE> {
    if (this.m_error) {
      this.m_module = null;
      this.m_error = false;
    }

    this.m_module ??= this.load();
    return this.m_module;
  }

  private async load(): Promise<NGSPICE_MODULE> {
    const module = await createNgspice({
      onSendChar: (text) => this.m_lines.push(text),
      onControlledExit: (_status, _immediate, quit) => {
        this.m_error = true;

        if (!quit) {
          this.flush();
          this.m_post({ t: 'exit' });
        }
      },
    });

    module._ziro_init();

    // Workarounds to avoid hang ups on certain errors
    // These commands have to be called, no matter what is in the spinit file
    this.command(module, 'set noaskquit');
    this.command(module, 'set nomoremode');

    // Without a display these print an error and go on; in WebAssembly the stand-in they call has
    // the wrong signature, which ends the engine.
    for (const plot of ['plot', 'iplot']) {
      this.command(module, `alias ${plot} echo No graphics interface: ${plot}`);
    }

    // reset and remcirc give an error if no circuit is loaded, so load an empty circuit at the
    // start.
    this.circ(module, ['*', '.end']);

    return module;
  }

  private crashed(aError: unknown): void {
    this.m_error = true;
    this.flush();
    this.m_post({ t: 'crash', message: aError instanceof Error ? aError.message : String(aError) });
    this.setRunning(false);
  }

  private flush(): void {
    if (this.m_lines.length === 0) return;

    this.m_post({ t: 'chars', lines: this.m_lines });
    this.m_lines = [];
  }

  private setRunning(aRunning: boolean): void {
    if (this.m_running === aRunning) return;

    this.m_running = aRunning;

    if (!aRunning) this.m_nextSlice = null;

    this.flush();
    this.m_post({ t: 'running', running: aRunning });
  }

  private answer(m: NGSPICE_MODULE, aRequest: NGSPICE_REQUEST): unknown {
    switch (aRequest.t) {
      case 'command':
        return this.command(m, aRequest.command);

      case 'circ':
        for (const file of aRequest.files) {
          m.FS.mkdirTree(file.path.slice(0, file.path.lastIndexOf('/')) || '/');
          m.FS.writeFile(file.path, file.data);
        }

        return this.circ(m, aRequest.netlist.replace(/\n$/, '').split('\n'));

      case 'kibis': {
        const path = aRequest.outputFile;

        m.FS.mkdirTree(path.slice(0, path.lastIndexOf('/')) || '/');
        this.circ(m, aRequest.netlist.replace(/\n$/, '').split('\n'));

        return m.FS.analyzePath(path).exists ? m.FS.readFile(path, { encoding: 'utf8' }) : null;
      }

      case 'inputPath':
        this.withString(m, aRequest.path, (p) => m._ngCM_Input_Path(p));
        return true;

      case 'curPlot':
        return m.UTF8ToString(m._ngSpice_CurPlot());

      case 'allVecs': {
        const names: string[] = [];
        const all = m._ngSpice_AllVecs(m._ngSpice_CurPlot());

        for (let p = all; p && m.getValue(p, '*'); p += 4) {
          names.push(m.UTF8ToString(m.getValue(p, '*')));
        }

        return names;
      }

      case 'vec':
        return this.vector(m, aRequest.name, aRequest.maxLen);

      case 'run':
        this.setRunning(true);
        this.slice(m, false);
        return true;

      case 'halt':
        this.setRunning(false);
        return true;
    }
  }

  /** Go on with the run, after the questions that are waiting. */
  private slice(m: NGSPICE_MODULE, aResume: boolean): void {
    this.m_nextSlice = (): void => {
      let more = false;

      try {
        more = m._ziro_run(aResume ? 1 : 0, SLICE_MS) !== 0 && !this.m_error;
      } catch (e) {
        this.crashed(e);
        return;
      }

      if (more) {
        this.flush();
        this.slice(m, true);
      } else {
        this.setRunning(false);
      }
    };

    this.m_defer(() => this.m_nextSlice?.());
  }

  private withString<T>(m: NGSPICE_MODULE, aText: string, aUse: (p: POINTER) => T): T {
    const p = m.stringToNewUTF8(aText);
    const result = aUse(p);

    m._free(p);
    return result;
  }

  private command(m: NGSPICE_MODULE, aCommand: string): boolean {
    return this.withString(m, aCommand, (p) => m._ngSpice_Command(p)) === 0;
  }

  private circ(m: NGSPICE_MODULE, aLines: readonly string[]): boolean {
    const lines = aLines.map((line) => m.stringToNewUTF8(line));
    const array = m._malloc(4 * (lines.length + 1));

    lines.forEach((line, ii) => m.setValue(array + 4 * ii, line, '*'));
    m.setValue(array + 4 * lines.length, 0, '*'); // sentinel, as requested in ngSpice_Circ

    const failed = m._ngSpice_Circ(array);

    for (const line of lines) m._free(line);

    m._free(array);
    return failed === 0;
  }

  private vector(m: NGSPICE_MODULE, aName: string, aMaxLen: number): NGSPICE_VECTOR {
    const info = this.withString(m, aName, (p) => m._ngGet_Vec_Info(p));

    if (!info) return null;

    const available = m.getValue(info + VECTOR_INFO.length, 'i32');
    const length = aMaxLen < 0 ? available : Math.min(aMaxLen, available);
    const real = m.getValue(info + VECTOR_INFO.realdata, '*') / 8;
    const complex = m.getValue(info + VECTOR_INFO.compdata, '*') / 8;

    if (real) return { re: m.HEAPF64.slice(real, real + length), im: null };

    const re = new Float64Array(complex ? length : 0);
    const im = new Float64Array(re.length);

    for (let ii = 0; ii < re.length; ++ii) {
      re[ii] = m.HEAPF64[complex + 2 * ii]!;
      im[ii] = m.HEAPF64[complex + 2 * ii + 1]!;
    }

    return { re, im };
  }
}
