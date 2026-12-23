// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * One symbol unit as `kicad-cli sym export svg` draws it: `EESCHEMA_JOBS_HANDLER::doSymExportSvg`
 * (eeschema_jobs_handler.cpp:967) - a page 1.2 times the unit's bounding box, the default colour
 * theme, background then foreground. Pinned byte for byte against kicad-cli 10.0.6 by
 * qa/unittests/eeschema/plot_symbol_svg.test.ts.
 */
import { schIUScale } from '@ziroeda/common/eda_units.js';
import { PAGE_INFO, PAGE_SIZE_TYPE } from '@ziroeda/common/page_info.js';
import { SVG_PLOTTER } from '@ziroeda/common/plotters/SVG_plotter.js';
import { COLOR_SETTINGS } from '@ziroeda/common/settings/color_settings.js';
import { DEFAULT_LINE_WIDTH_MILS } from './default_values.js';
import type { LIB_SYMBOL } from './lib_symbol.js';
import { SCH_PLOT_OPTS } from './sch_plotter.js';
import { SCH_RENDER_SETTINGS } from './sch_render_settings.js';

/** The theme `-t _builtin_default` names: KiCad's own Default. */
function defaultTheme(): COLOR_SETTINGS {
  return COLOR_SETTINGS.CreateBuiltinColorSettings().find(
    (c) => c.GetFilename() === COLOR_SETTINGS.COLOR_BUILTIN_DEFAULT,
  )!;
}

/**
 * `doSymExportSvg` for one unit and body style. `hidden` is `--include-hidden-pins
 * --include-hidden-fields`; `now` is the date `<title>` carries.
 */
export function symbolUnitSvg(
  symbol: LIB_SYMBOL,
  unit: number,
  bodyStyle: number,
  fileName: string,
  now: Date = new Date(),
  hidden = false,
): string {
  const renderSettings = new SCH_RENDER_SETTINGS();
  renderSettings.LoadColors(defaultTheme());
  renderSettings.SetDefaultPenWidth(DEFAULT_LINE_WIDTH_MILS * schIUScale.IU_PER_MILS);
  renderSettings.m_ShowHiddenPins = hidden;
  renderSettings.m_ShowHiddenFields = hidden;

  const symbolBB = symbol.Flatten().GetUnitBoundingBox(unit, bodyStyle, !hidden);
  const pageInfo = new PAGE_INFO(PAGE_SIZE_TYPE.User);
  pageInfo.SetHeightMils(schIUScale.iuToMils(symbolBB.GetHeight() * 1.2));
  pageInfo.SetWidthMils(schIUScale.iuToMils(symbolBB.GetWidth() * 1.2));

  const plotter = new SVG_PLOTTER();
  plotter.SetRenderSettings(renderSettings);
  plotter.SetPageSettings(pageInfo);
  plotter.SetColorMode(true);

  const plot_offset = symbolBB.GetCenter();
  plotter.SetViewport(plot_offset, schIUScale.IU_PER_MILS / 10, 1.0, false);
  plotter.SetCreator('Eeschema-SVG');
  plotter.OpenFile(fileName);

  const plotOpts = new SCH_PLOT_OPTS();
  plotter.StartPlot('1', now);

  const background = true;
  const offset = {
    x: Math.trunc(pageInfo.GetWidthIU(schIUScale.IU_PER_MILS) / 2),
    y: Math.trunc(pageInfo.GetHeightIU(schIUScale.IU_PER_MILS) / 2),
  };

  symbol.Plot(plotter, background, plotOpts, unit, bodyStyle, offset, false);
  symbol.PlotFields(plotter, background, plotOpts, unit, bodyStyle, offset, false);

  symbol.Plot(plotter, !background, plotOpts, unit, bodyStyle, offset, false);
  symbol.PlotFields(plotter, !background, plotOpts, unit, bodyStyle, offset, false);

  plotter.EndPlot();
  return plotter.text();
}
