// @vitest-environment happy-dom
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * What DIALOG_COLOR_PICKER does with a colour's alpha, which "no colour" makes
 * the whole story.
 *
 * A swatch with no colour holds COLOR4D::UNSPECIFIED, `( 0, 0, 0, 0 )`.
 * Upstream does two things so that picking a colour from it gives a colour:
 *
 * - it opens with the Value slider at the top, not at the 0 the rgb says
 *   (dialog_color_picker.cpp:81-84), so the wheel is not all black;
 * - every edit of the colour itself goes through `SetEditVals( ..., true )`,
 *   which lifts an alpha of exactly 0 to 1 (:527-533). A defined colour,
 *   Reset/Clear Color, the hex entry and the Opacity slider pass false.
 *
 * Ours had neither. A rectangle with a solid fill and no fill colour took
 * every colour picked on the palettes at opacity 0 (`#BD005600`), the preview
 * stayed a checkerboard, and OK applied nothing - while a defined colour,
 * which carries its own alpha of 1, worked. That was the report.
 *
 * Every expectation is SetEditVals' rule applied by hand to the edit made.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { DialogColorPicker } from '@ziroeda/common/dialogs/dialog_color_picker.js';
import { saveColorPickerTab } from '@ziroeda/common/dialogs/dialog_color_picker_tab.js';
import type { Color4d } from '@ziroeda/common/gal/color4d.js';
import '@ziroeda/designer/src/prefs/settings.js';

afterEach(cleanup);

const UNSPECIFIED: Color4d = { r: 0, g: 0, b: 0, a: 0 };

function open(value: Color4d, allowOpacity = true) {
  saveColorPickerTab('free');
  let done: Color4d | null | undefined;
  const r = render(
    <DialogColorPicker
      value={value}
      defaultColor={UNSPECIFIED}
      allowOpacity={allowOpacity}
      onDone={(c) => {
        done = c;
      }}
    />,
  );
  const spin = (label: string): { input: HTMLInputElement; plus: HTMLButtonElement } => {
    const box = [...r.container.querySelectorAll<HTMLElement>('.ze-cp-spin')].find(
      (el) => el.querySelector('span')?.textContent === label,
    );
    if (!box) throw new Error(`no spin ${label}`);
    const buttons = box.querySelectorAll<HTMLButtonElement>('button');
    return { input: box.querySelector('input') as HTMLInputElement, plus: buttons[1]! };
  };
  const slider = (name: string): HTMLInputElement => r.getByLabelText(name) as HTMLInputElement;
  const hex = (): HTMLInputElement => {
    const el = r.container.querySelector<HTMLElement>('.ze-cp-hex');
    return (el instanceof HTMLInputElement ? el : el?.querySelector('input')) as HTMLInputElement;
  };
  const ok = (): Color4d | null | undefined => {
    fireEvent.click(r.getByRole('button', { name: 'OK' }));
    return done;
  };
  return { ...r, spin, slider, hex, ok };
}

describe('a swatch with no colour opens ready to pick one', () => {
  it('the Value slider is at the top, though the colour is still UNSPECIFIED', () => {
    const p = open(UNSPECIFIED);
    expect(p.slider('Value').value).toBe('255');
    expect(p.hex().value).toBe('#00000000');
  });

  it('OK with no edit hands back no colour', () => {
    expect(open(UNSPECIFIED).ok()).toEqual(UNSPECIFIED);
  });

  it('a colour that has one opens at its own value', () => {
    // (0.5, 0.25, 0, 1): val is max(r, g, b) = 0.5, the slider 128.
    const p = open({ r: 0.5, g: 0.25, b: 0, a: 1 });
    expect(p.slider('Value').value).toBe('128');
  });
});

describe('an edit of the colour makes a transparent colour opaque', () => {
  it('a red spin step', () => {
    const p = open(UNSPECIFIED);
    fireEvent.click(p.spin('Red:').plus);
    expect(p.ok()).toEqual({ r: 1 / 255, g: 0, b: 0, a: 1 });
  });

  it('a hue spin step, at the full value the dialog opened with', () => {
    const p = open(UNSPECIFIED);
    // Hue 0 -> 1, saturation 0: FromHSV of a grey is (val, val, val) = white.
    fireEvent.click(p.spin('Hue:').plus);
    expect(p.ok()).toEqual({ r: 1, g: 1, b: 1, a: 1 });
  });

  it('the Value slider', () => {
    const p = open(UNSPECIFIED);
    fireEvent.change(p.slider('Value'), { target: { value: '51' } });
    // Saturation 0, value 51/255 = 0.2: a grey at 0.2.
    expect(p.ok()).toEqual({ r: 0.2, g: 0.2, b: 0.2, a: 1 });
  });

  it('only an alpha of exactly 0: a half-transparent colour stays half-transparent', () => {
    const p = open({ r: 0, g: 0, b: 0, a: 0.5 });
    fireEvent.click(p.spin('Red:').plus);
    expect(p.ok()?.a).toBe(0.5);
  });
});

describe('the paths that state their own alpha leave it alone', () => {
  it('Clear Color after an edit really clears it', () => {
    const p = open(UNSPECIFIED);
    fireEvent.click(p.spin('Red:').plus);
    fireEvent.click(p.getByRole('button', { name: 'Clear Color' }));
    expect(p.ok()).toEqual(UNSPECIFIED);
  });

  it('a typed hex keeps the alpha it was typed with', () => {
    const p = open(UNSPECIFIED);
    fireEvent.change(p.hex(), { target: { value: '#FF000000' } });
    expect(p.ok()).toEqual({ r: 1, g: 0, b: 0, a: 0 });
  });

  it('the Opacity slider taken to 0 stays at 0', () => {
    const p = open({ r: 1, g: 0, b: 0, a: 1 });
    fireEvent.change(p.slider('Opacity'), { target: { value: '0' } });
    expect(p.ok()).toEqual({ r: 1, g: 0, b: 0, a: 0 });
  });
});

describe('with no opacity control (dialog_color_picker.cpp:70-78)', () => {
  it('a colour opens opaque, the old preview with it', () => {
    const p = open({ r: 1, g: 0, b: 0, a: 0.5 }, false);
    // m_previousColor4D.a = 1.0 too, and updatePreview( m_OldColorRect, ... ) draws it.
    const old = p.container.querySelector<HTMLElement>('.ze-cp-preview');
    expect(old?.style.getPropertyValue('--swatch-color')).toBe('rgba(255, 0, 0, 1)');
    expect(p.ok()).toEqual({ r: 1, g: 0, b: 0, a: 1 });
  });

  it('but no colour is still no colour', () => {
    expect(open(UNSPECIFIED, false).ok()).toEqual(UNSPECIFIED);
  });
});
