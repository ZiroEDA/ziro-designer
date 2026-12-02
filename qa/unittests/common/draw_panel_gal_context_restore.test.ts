// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * [ours] A browser can take a canvas's WebGL context away and give it back; a wxGLCanvas never
 * loses its own. The panel asks for it back (preventDefault on `webglcontextlost`), and when it
 * is restored makes the GAL again - the restored context holds none of the old GAL's buffers,
 * textures or shaders - as DoRePaint's recovery does after a GPU reset. Before this the schematic
 * editors, which have no lost-context handling of their own, stayed blank for the session
 * (Sentry JAVASCRIPT-REACT-2B was the lost context reached through a view update).
 *
 * The panel's constructor needs WebGL2, so bindDomEvents runs on an object built from its
 * prototype holding the members it reads.
 */
import { describe, expect, it } from 'vitest';
import { EDA_DRAW_PANEL_GAL, GAL_TYPE } from '@ziroeda/common/draw_panel_gal.js';
import { GAL_DISPLAY_OPTIONS } from '@ziroeda/common/gal/gal_display_options.js';
import { GAL } from '@ziroeda/common/gal/graphics_abstraction_layer.js';

type HANDLER = (e: Event) => void;

interface PANEL_PEEK {
  bindDomEvents(): void;
  GetGAL(): GAL;
  Destroy(): void;
  m_backend: GAL_TYPE;
  m_glRecoveryAttempted: boolean;
}

function panelWith(aBackend: GAL_TYPE): {
  panel: PANEL_PEEK;
  fire: (aType: string) => Event;
  listening: (aType: string) => number;
  starts: () => number;
} {
  const handlers = new Map<string, HANDLER[]>();
  const canvas = {
    hasAttribute: () => true,
    addEventListener: (aType: string, aHandler: HANDLER) => {
      handlers.set(aType, [...(handlers.get(aType) ?? []), aHandler]);
    },
    removeEventListener: (aType: string, aHandler: HANDLER) => {
      handlers.set(
        aType,
        (handlers.get(aType) ?? []).filter((h) => h !== aHandler),
      );
    },
  };

  let starts = 0;
  const panel = Object.create(EDA_DRAW_PANEL_GAL.prototype) as PANEL_PEEK & Record<string, unknown>;
  Object.assign(panel, {
    window: { canvas },
    m_domListeners: [],
    m_gal: new GAL(new GAL_DISPLAY_OPTIONS()),
    m_backend: aBackend,
    m_glRecoveryAttempted: true,
    // SwitchBackend's own first line: the GAL in use is kept when it is already of that type.
    SwitchBackend(this: Record<string, unknown>, aGalType: GAL_TYPE): boolean {
      if (aGalType === this.m_backend && this.m_gal !== null) return true;
      this.m_gal = new GAL(new GAL_DISPLAY_OPTIONS());
      this.m_backend = aGalType;
      return true;
    },
    StartDrawing: () => {
      starts++;
    },
  });
  panel.bindDomEvents();

  const fire = (aType: string): Event => {
    const e = new Event(aType, { cancelable: true });
    for (const h of handlers.get(aType) ?? []) h(e);
    return e;
  };

  return {
    panel,
    fire,
    listening: (aType) => (handlers.get(aType) ?? []).length,
    starts: () => starts,
  };
}

describe('EDA_DRAW_PANEL_GAL and a lost WebGL context', () => {
  it('asks the browser to restore the context', () => {
    const { fire } = panelWith(GAL_TYPE.GAL_TYPE_OPENGL);

    expect(fire('webglcontextlost').defaultPrevented).toBe(true);
  });

  it('makes the GAL again on the restored context and starts drawing', () => {
    const { panel, fire, starts } = panelWith(GAL_TYPE.GAL_TYPE_OPENGL);
    const old = panel.GetGAL();

    fire('webglcontextlost');
    fire('webglcontextrestored');

    expect(panel.GetGAL()).not.toBe(old);
    expect(panel.m_backend).toBe(GAL_TYPE.GAL_TYPE_OPENGL);
    expect(panel.m_glRecoveryAttempted).toBe(false);
    expect(starts()).toBe(1);
  });

  it('leaves a panel that is not drawing with OpenGL alone', () => {
    const { panel, fire, starts } = panelWith(GAL_TYPE.GAL_TYPE_CAIRO);
    const old = panel.GetGAL();

    fire('webglcontextrestored');

    expect(panel.GetGAL()).toBe(old);
    expect(starts()).toBe(0);
  });
});
