// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/** What ngspice.mjs, the Emscripten module tools/ngspice/build.sh makes, gives its caller. */

/** An address in the module's memory. */
export type POINTER = number;

export interface NGSPICE_CALLBACKS {
  /** SendChar: a line of output, "stdout " or "stderr " before it. */
  onSendChar?: (aText: string) => void;
  /** SendStat: what is being computed, and how far it is. */
  onSendStat?: (aText: string) => void;
  /** ControlledExit: ngspice asks to be unloaded. */
  onControlledExit?: (aStatus: number, aImmediate: boolean, aQuit: boolean) => void;
}

export interface NGSPICE_MODULE extends NGSPICE_CALLBACKS {
  _malloc(aSize: number): POINTER;
  _free(aPointer: POINTER): void;

  /** sharedspice.h */
  _ngSpice_Command(aCommand: POINTER): number;
  _ngSpice_Circ(aLines: POINTER): number;
  _ngSpice_CurPlot(): POINTER;
  _ngSpice_AllPlots(): POINTER;
  _ngSpice_AllVecs(aPlotName: POINTER): POINTER;
  _ngGet_Vec_Info(aVectorName: POINTER): POINTER;
  _ngCM_Input_Path(aPath: POINTER): POINTER;

  /** ziro_glue.c */
  _ziro_init(): number;
  _ziro_in_progress(): number;
  _ziro_run(aResume: number, aSliceMs: number): number;

  UTF8ToString(aPointer: POINTER): string;
  stringToNewUTF8(aText: string): POINTER;
  getValue(aPointer: POINTER, aType: string): number;
  setValue(aPointer: POINTER, aValue: number, aType: string): void;
  HEAPF64: Float64Array;
  HEAPU8: Uint8Array;
  FS: {
    mkdirTree(aPath: string): void;
    analyzePath(aPath: string): { exists: boolean };
    readFile(aPath: string, aOptions: { encoding: 'utf8' }): string;
    writeFile(aPath: string, aData: Uint8Array | string): void;
  };
}

export default function createNgspice(aModule?: NGSPICE_CALLBACKS): Promise<NGSPICE_MODULE>;
