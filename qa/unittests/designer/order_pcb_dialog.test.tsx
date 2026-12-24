// @vitest-environment happy-dom
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/** The Order PCB window as drawn and clicked. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DialogOrderPcb,
  type DIALOG_ORDER_PCB_PROPS,
} from '@ziroeda/designer/src/order/dialog_order_pcb.js';
import {
  type FAB_BOARD,
  type FAB_ROW,
  fetchFabQuotes,
} from '@ziroeda/designer/src/order/fab_quotes.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const URL_A = 'https://a.test/quote?layers=4';
const DELIVERY: FAB_ROW['offers'][0]['delivery'] = [
  { id: 'std', label: 'Post', price: 0, days: [2, 3] },
  { id: 'plus', label: 'Express', price: 300, days: [1, 2] },
];
const FABS: FAB_ROW[] = [
  {
    id: 'a',
    name: 'Fab A',
    orderUrl: URL_A,
    status: 'ok',
    offers: [
      {
        id: 's',
        label: 'Standard',
        days: [7, 8],
        units: 5,
        price: 4303,
        gst: 775,
        delivery: DELIVERY,
      },
      {
        id: 'r',
        label: 'Rush',
        days: [5, 6],
        units: 5,
        price: 7745,
        gst: 1394,
        delivery: DELIVERY,
      },
    ],
  },
  { id: 'b', name: 'Fab B', orderUrl: 'https://b.test/', status: 'manual', offers: [] },
];

function open(over: Partial<DIALOG_ORDER_PCB_PROPS> = {}) {
  const props = {
    facts: { widthMm: 68.6, heightMm: 53.3, layers: 4 },
    violations: 0,
    onRunDrc: vi.fn(),
    onDownload: vi.fn(async () => 'x-gerbers.zip' as string | null),
    onOpenPage: vi.fn(),
    onClose: vi.fn(),
    fetchQuotes: vi.fn(async (_board: FAB_BOARD, _signal: AbortSignal) => FABS),
    ...over,
  };
  render(<DialogOrderPcb {...props} />);
  return props;
}
const button = (label: string) => screen.getByRole('button', { name: label }) as HTMLButtonElement;

describe('Order PCB', () => {
  it('asks for this board and shows price, days and total', async () => {
    const p = open();
    await screen.findByText('₹4,303');
    expect(vi.mocked(p.fetchQuotes).mock.calls[0]![0]).toEqual({
      widthMm: 68.6,
      heightMm: 53.3,
      layers: 4,
      qty: 5,
    });
    expect(screen.getByText('7-8 days')).toBeTruthy();
    expect(screen.getByText('₹5,078')).toBeTruthy();
    expect(screen.getByText('On request')).toBeTruthy();
  });
  it('opens the page of the manufacturer picked and names the service', async () => {
    const p = open();
    await screen.findByText('₹4,303');
    expect(screen.getByText(/choose Standard build time and Post delivery/)).toBeTruthy();
    fireEvent.click(screen.getByText('Rush'));
    expect(screen.getByText(/choose Rush build time and Post delivery/)).toBeTruthy();
    fireEvent.click(button('Open Fab A'));
    expect(p.onOpenPage).toHaveBeenCalledWith(URL_A);
    fireEvent.click(screen.getByText('Fab B'));
    fireEvent.click(button('Open Fab B'));
    expect(p.onOpenPage).toHaveBeenLastCalledWith('https://b.test/');
  });
  it('adds the delivery picked to the total and the days', async () => {
    open();
    await screen.findByText('₹4,303');
    expect(screen.getByText('9-11 days')).toBeTruthy();
    expect(screen.getByText(/bare boards, without parts or assembly/)).toBeTruthy();
    expect(screen.getAllByText('Free').length).toBe(2);
    fireEvent.click(button('Delivery'));
    fireEvent.mouseDown(await screen.findByRole('option', { name: 'Express, 1-2 days: ₹300' }));
    await screen.findByText('₹5,378');
    expect(screen.getByText('8-10 days')).toBeTruthy();
    expect(screen.getByText(/choose Standard build time and Express delivery/)).toBeTruthy();
  });
  it('downloads the zip, and says so when it could not be made', async () => {
    const onDownload = vi.fn(async (): Promise<string | null> => 'x-gerbers.zip');
    open({ onDownload });
    fireEvent.click(button('Download Zip'));
    await screen.findByText('Downloaded x-gerbers.zip');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    onDownload.mockRejectedValueOnce(new Error('no'));
    fireEvent.click(button('Download Zip'));
    await screen.findByText('The files could not be made. Nothing was downloaded.');
  });
  it('without prices still gives the zip, and asks again', async () => {
    const fetchQuotes = vi.fn(async (): Promise<FAB_ROW[]> => FABS);
    fetchQuotes.mockRejectedValueOnce(new Error('down'));
    open({ fetchQuotes });
    await screen.findByText('Prices are not available right now.');
    expect(button('Download Zip').disabled).toBe(false);
    expect(button('Open Order Page').disabled).toBe(true);
    fireEvent.click(button('Try Again'));
    await screen.findByText('₹4,303');
  });
  it('asks nothing and makes nothing for a board with no closed outline', async () => {
    const p = open({ facts: null });
    await waitFor(() =>
      expect(screen.getByText(/outline on Edge.Cuts is not closed/)).toBeTruthy(),
    );
    expect(p.fetchQuotes).not.toHaveBeenCalled();
    expect(button('Download Zip').disabled).toBe(true);
  });
  it('says what DRC has found', () => {
    const p = open({ violations: 3 });
    expect(screen.getByText('3 known DRC violations')).toBeTruthy();
    fireEvent.click(button('Run DRC...'));
    expect(p.onRunDrc).toHaveBeenCalled();
  });
});

describe('the quote service', () => {
  const board = { widthMm: 1, heightMm: 2, layers: 2, qty: 5 };
  const reply = (body: unknown, status = 200) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(body, { status })),
    );

  it('is sent the size, layers and quantity and nothing else', async () => {
    reply({ fabs: FABS });
    await fetchFabQuotes(board, new AbortController().signal, 'https://q.test/');
    const init = vi.mocked(fetch).mock.calls[0]![1]!;
    expect(JSON.parse(String(init.body))).toEqual(board);
  });
  it('cannot send the person to anything but an https page', async () => {
    reply({ fabs: [{ ...FABS[0], orderUrl: 'javascript:alert(1)' }, FABS[1]] });
    const got = await fetchFabQuotes(board, new AbortController().signal, 'https://q.test/');
    expect(got.map((f) => f.id)).toEqual(['b']);
  });
  it('fails on an error or an unreadable answer', async () => {
    const ask = () => fetchFabQuotes(board, new AbortController().signal, 'https://q.test/');
    reply({}, 500);
    await expect(ask()).rejects.toThrow('500');
    reply({ hello: 1 });
    await expect(ask()).rejects.toThrow('unreadable');
  });
});
