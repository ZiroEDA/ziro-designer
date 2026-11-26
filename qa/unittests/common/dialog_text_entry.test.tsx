// @vitest-environment happy-dom
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * WX_TEXT_ENTRY_DIALOG (common/dialogs/dialog_text_entry.cpp), and the two
 * "Exclusion Comment" callers that used the browser's prompt() instead.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ShowTextEntryModal,
  WX_TEXT_ENTRY_DIALOG,
} from '@ziroeda/common/dialogs/dialog_text_entry.js';
import { FOOTPRINT_NAME_VALIDATOR } from '@ziroeda/common/validators.js';

afterEach(cleanup);

const entry = (): HTMLInputElement => screen.getByRole('textbox') as HTMLInputElement;

describe('WX_TEXT_ENTRY_DIALOG', () => {
  it('titles itself with the caption and seeds the entry with the default', () => {
    render(
      <WX_TEXT_ENTRY_DIALOG
        label=""
        caption="Exclusion Comment"
        defaultValue="old"
        onResult={() => {}}
      />,
    );
    expect(screen.getByText('Exclusion Comment')).toBeTruthy();
    expect(entry().value).toBe('old');
  });

  it('hides m_label when the label is empty, and shows it otherwise', () => {
    const { container, unmount } = render(
      <WX_TEXT_ENTRY_DIALOG label="" caption="C" onResult={() => {}} />,
    );
    expect(container.ownerDocument.querySelector('.ze-modal')?.textContent).not.toContain('Name:');
    unmount();
    render(<WX_TEXT_ENTRY_DIALOG label="Name:" caption="C" onResult={() => {}} />);
    expect(screen.getByText('Name:')).toBeTruthy();
  });

  it('gives the entry its 300 px minimum, or 700 for aExtraWidth', () => {
    const { unmount } = render(<WX_TEXT_ENTRY_DIALOG label="" caption="C" onResult={() => {}} />);
    expect((entry().parentElement as HTMLElement).style.minWidth).toBe('300px');
    unmount();
    render(<WX_TEXT_ENTRY_DIALOG label="" caption="C" extraWidth onResult={() => {}} />);
    expect((entry().parentElement as HTMLElement).style.minWidth).toBe('700px');
  });

  // SetInitialFocus( m_textCtrl ). Open Project from GitHub came up with the frame focused (its
  // border lit) and the link had to be clicked into before it could be pasted.
  it('gives the entry the focus once it is shown', async () => {
    render(<WX_TEXT_ENTRY_DIALOG label="Link:" caption="C" onResult={() => {}} />);
    await waitFor(() => expect(document.activeElement).toBe(entry()));
  });

  it('OK returns the text, Enter too, and Cancel returns null', () => {
    const onResult = vi.fn();
    render(<WX_TEXT_ENTRY_DIALOG label="" caption="C" onResult={onResult} />);
    fireEvent.change(entry(), { target: { value: 'why' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    fireEvent.keyDown(entry(), { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onResult.mock.calls).toEqual([['why'], ['why'], [null]]);
  });

  it('puts its notes under the entry, one point each', () => {
    render(
      <WX_TEXT_ENTRY_DIALOG
        label="Link:"
        caption="C"
        notes={['one.', 'two.']}
        onResult={() => {}}
      />,
    );
    const one = screen.getByText('one.');
    expect(screen.getByText('two.')).toBeTruthy();
    expect(entry().compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('applies its validator as the text is typed', () => {
    render(
      <WX_TEXT_ENTRY_DIALOG
        label=""
        caption="C"
        validator={new FOOTPRINT_NAME_VALIDATOR()}
        onResult={() => {}}
      />,
    );
    fireEvent.change(entry(), { target: { value: 'a/b:c' } });
    expect(entry().value).toBe('abc');
  });
});

// wxTextEntryDialog( parent, aMessage, aCaption, aValue ).ShowModal() for the callers that had
// used the browser's prompt(): Save As, Rename, Change filename, the 3D viewer's preset and
// viewport names. A browser that refuses prompt() threw "prompt() is not supported" out of
// Save As (Sentry JAVASCRIPT-REACT-25).
describe('ShowTextEntryModal', () => {
  it('shows the message, caption and value, and resolves the entry on OK', async () => {
    const asked = ShowTextEntryModal({
      message: 'Layer preset name:',
      caption: 'Save Layer Preset',
      value: 'mine',
    });
    await waitFor(() => expect(screen.getByText('Save Layer Preset')).toBeTruthy());
    expect(screen.getByText('Layer preset name:')).toBeTruthy();
    expect(entry().value).toBe('mine');
    fireEvent.change(entry(), { target: { value: 'top only' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(await asked).toBe('top only');
    // Its root goes with it: nothing of the dialog is left in the page.
    await waitFor(() => expect(screen.queryByText('Save Layer Preset')).toBeNull());
  });

  it('resolves null on Cancel', async () => {
    const asked = ShowTextEntryModal({ message: '', caption: 'Rename Project', value: 'a' });
    await waitFor(() => expect(screen.getByText('Rename Project')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await asked).toBeNull();
    await waitFor(() => expect(screen.queryByText('Rename Project')).toBeNull());
  });
});

describe('the Exclusion Comment callers', () => {
  const read = (rel: string): string => readFileSync(resolve(process.cwd(), '..', rel), 'utf8');

  for (const file of ['eeschema/sch_edit_frame_ui.tsx', 'pcbnew/pcb_edit_frame_ui.tsx']) {
    it(`${file.split('/').pop()} asks with WX_TEXT_ENTRY_DIALOG, never prompt()`, () => {
      const src = read(file);
      expect(src).toContain('<WX_TEXT_ENTRY_DIALOG');
      expect(src).not.toMatch(/prompt\(\s*['"]Exclusion Comment/);
      expect(src).not.toMatch(/textEntry:\s*async\s*\([^)]*\)\s*=>\s*globalThis\.prompt/);
    });
  }
});
