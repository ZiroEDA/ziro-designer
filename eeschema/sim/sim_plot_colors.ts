// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/** `eeschema/sim/sim_plot_colors.{h,cpp}`: `SIM_PLOT_COLORS`, the plot's palette (data, KiCad's own). */
import type { wxColour } from '@ziroeda/wx/colour.js';

/** Indexes into the colour list. */
export enum COLOR_SET {
  BACKGROUND,
  FOREGROUND,
  AXIS,
  TRACE, // First index for trace colors list
}

const rgb = (r: number, g: number, b: number): wxColour => ({
  r: r / 255,
  g: g / 255,
  b: b / 255,
  a: 1,
});

const TRACE_COLORS: readonly wxColour[] = [
  rgb(0xe4, 0x1a, 0x1c),
  rgb(0x37, 0x7e, 0xb8),
  rgb(0x4d, 0xaf, 0x4a),
  rgb(0x98, 0x4e, 0xa3),
  rgb(0xff, 0x7f, 0x00),
  rgb(0xff, 0xff, 0x33),
  rgb(0xa6, 0x56, 0x28),
  rgb(0xf7, 0x81, 0xbf),
  rgb(0x66, 0xc2, 0xa5),
  rgb(0xfc, 0x8d, 0x62),
  rgb(0x8d, 0xa0, 0xcb),
  rgb(0xe7, 0x8a, 0xc3),
  rgb(0xa6, 0xd8, 0x54),
  rgb(0xff, 0xd9, 0x2f),
  rgb(0xe5, 0xc4, 0x94),
  rgb(0xb3, 0xb3, 0xb3),
];

/** `wxColour::operator==`: the same four bytes. */
export function wxColourEquals(a: wxColour, b: wxColour): boolean {
  const byte = (v: number): number => Math.round(v * 255);

  return (
    byte(a.r) === byte(b.r) &&
    byte(a.g) === byte(b.g) &&
    byte(a.b) === byte(b.b) &&
    byte(a.a) === byte(b.a)
  );
}

export class SIM_PLOT_COLORS {
  /** The color list to draw traces, bg, fg, axis... */
  private static m_colorList: wxColour[] = [];

  /** The colour at \a aColorId, or black when it is not in the list. */
  GetPlotColor(aColorId: number): wxColour {
    return SIM_PLOT_COLORS.m_colorList[aColorId] ?? rgb(0, 0, 0);
  }

  /** The first palette colour no trace has; when all are taken, one by the count of traces. */
  GenerateColor(aTraceColors: ReadonlyMap<string, wxColour>): wxColour {
    const used = [...aTraceColors.values()];
    const count = SIM_PLOT_COLORS.m_colorList.length;

    for (let i: number = COLOR_SET.TRACE; i < count; ++i) {
      const color = this.GetPlotColor(i);

      if (!used.some((traceColor) => wxColourEquals(traceColor, color))) return color;
    }

    return this.GetPlotColor(COLOR_SET.TRACE + (used.length % (count - COLOR_SET.TRACE)));
  }

  static FillDefaultColorList(aDarkMode: boolean): void {
    const black = rgb(0, 0, 0);
    const white = rgb(255, 255, 255);

    SIM_PLOT_COLORS.m_colorList = [
      aDarkMode ? black : white, // Bg color
      aDarkMode ? white : black, // Fg color (texts)
      rgb(130, 130, 130), // Axis color
      ...TRACE_COLORS,
    ];
  }
}
