// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/** `eeschema/sim/sim_preferences.h`: the simulator's part of the eeschema settings. */
import type { EeschemaSettings } from '../eeschema_settings.js';

/** What the mouse wheel does on a plot; the values are `mpWindow::MouseWheelAction`'s. */
export enum SIM_MOUSE_WHEEL_ACTION {
  NONE,
  PAN_LEFT_RIGHT,
  PAN_RIGHT_LEFT,
  PAN_UP_DOWN,
  ZOOM,
  ZOOM_HORIZONTALLY,
  ZOOM_VERTICALLY,
  COUNT, // Internal use only
}

/** As eeschema.json keeps it. */
export type SIM_PREFERENCES = Pick<EeschemaSettings['simulator'], 'mouse_wheel_actions'>;
