// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/** `eeschema/sim/sim_types.h`: the simulation and trace types. */

import { wxEvent, wxNewEventType } from '@ziroeda/wx/wx_event.js';

/** Possible simulation types. */
export enum SIM_TYPE {
  ST_UNKNOWN,
  ST_AC,
  ST_DC,
  ST_DISTO,
  ST_NOISE,
  ST_OP,
  ST_PZ,
  ST_SENS,
  ST_TF,
  ST_TRAN,
  ST_SP,
  ST_FFT,
  ST_LAST,
}

/** `SIM_TRACE_TYPE`: a bit set of one Y axis kind and one X axis kind. */
export const SPT_VOLTAGE = 0x0001;
export const SPT_CURRENT = 0x0002;
export const SPT_AC_PHASE = 0x0004;
export const SPT_AC_GAIN = 0x0008;
export const SPT_POWER = 0x0010;
export const SPT_SP_AMP = 0x0020;
export const SPT_Y_AXIS_MASK = 0x00ff;
export const SPT_TIME = 0x0100;
export const SPT_LIN_FREQUENCY = 0x0200;
export const SPT_LOG_FREQUENCY = 0x0400;
export const SPT_SWEEP = 0x0800;
export const SPT_X_AXIS_MASK = 0xff00;
export const SPT_UNKNOWN = 0x0000;

export type SIM_TRACE_TYPE = number;

/**
 * A linear magnitude in decibels, NaN when it has none: a node carrying no signal is a routine AC
 * result, and NaN lets a plot leave a gap instead of drawing it at a level it never had.
 */
export function MagnitudeToDb(aMagnitude: number): number {
  // Also catches a NaN magnitude, which has no dB value either
  if (!(aMagnitude > 0.0)) return Number.NaN;

  return 20.0 * Math.log10(aMagnitude);
}

/**
 * `EVT_SIM_UPDATE`, `EVT_SIM_STARTED`, `EVT_SIM_FINISHED` (simulator_frame.h): here because the
 * window, its panel and the tuners all send them.
 */
export const EVT_SIM_UPDATE = wxNewEventType();
export const EVT_SIM_STARTED = wxNewEventType();
export const EVT_SIM_FINISHED = wxNewEventType();

/** `new wxCommandEvent( EVT_SIM_UPDATE )` */
export const simUpdateEvent = (): wxEvent => new wxEvent(EVT_SIM_UPDATE, true);
