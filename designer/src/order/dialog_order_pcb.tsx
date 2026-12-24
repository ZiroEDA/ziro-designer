// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * [ours] Order PCB: what the manufacturers charge for this board and how long they take, the zip to
 * upload, and the way to the order page. Nothing is ordered or paid here: a page cannot put a
 * file into another site, so the person downloads the zip and drops it on the manufacturer's page.
 */
import { type JSX, useEffect, useState } from 'react';
import { DialogShim } from '@ziroeda/common/dialog_shim.js';
import { Button, Choice, ListCtrl, StaticText } from '@ziroeda/wx/controls.js';
import {
  wxALIGN_CENTER_VERTICAL,
  wxALL,
  wxEXPAND,
  wxHORIZONTAL,
  wxLEFT,
  wxRIGHT,
  wxVERTICAL,
} from '@ziroeda/wx/defs.js';
import { BoxSizer, FlexGridSizer, SizerItem, StaticBoxSizer } from '@ziroeda/wx/sizer.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import type { BOARD_FACTS } from './fab_files.js';
import {
  type FAB_BOARD,
  type FAB_DELIVERY,
  type FAB_OFFER,
  type FAB_ROW,
  fetchFabQuotes,
} from './fab_quotes.js';

/** [data] The quantities offered: manufacturers sell prototypes in fives. */
const QUANTITIES = [5, 10, 15, 20, 25, 30, 50, 100] as const;

/** [data] Manufacturer, service, making, arrival, price, GST, delivery, total. */
const COLUMNS = [115, 95, 80, 85, 80, 75, 75, 85] as const;
/** The whole table shows, with room for its frame: a wxListCtrl scrolls rather than widens. */
const TABLE_WIDTH = COLUMNS.reduce((sum, w) => sum + w, 0) + 12;

const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});
const charge = (aRupees: number): string => (aRupees === 0 ? _('Free') : inr.format(aRupees));
const span = ([lo, hi]: readonly [number, number]): string =>
  lo === hi ? wxFormat(_('%d days'), lo) : wxFormat(_('%d-%d days'), lo, hi);

interface LINE {
  fab: FAB_ROW;
  offer: FAB_OFFER | null;
}

/** One line per service, and one for a manufacturer that gave no price. */
export const quoteLines = (aFabs: readonly FAB_ROW[]): LINE[] =>
  aFabs.flatMap((fab): LINE[] =>
    fab.offers.length ? fab.offers.map((offer) => ({ fab, offer })) : [{ fab, offer: null }],
  );

/** The delivery picked, on every line that has it; a line without it shows its usual one. */
const deliveryOf = (aOffer: FAB_OFFER, aId: string | null): FAB_DELIVERY | undefined =>
  aOffer.delivery.find((d) => d.id === aId) ?? aOffer.delivery[0];

function cells({ fab, offer }: LINE, aDelivery: string | null): string[] {
  if (!offer) {
    const why = fab.status === 'manual' ? _('On request') : _('No answer');
    return [fab.name, why, '-', '-', '-', '-', '-', '-'];
  }

  const delivery = deliveryOf(offer, aDelivery);

  return [
    fab.name,
    offer.label,
    span(offer.days),
    delivery?.days
      ? span([offer.days[0] + delivery.days[0], offer.days[1] + delivery.days[1]])
      : '-',
    inr.format(offer.price),
    inr.format(offer.gst),
    delivery ? charge(delivery.price) : '-',
    inr.format(offer.price + offer.gst + (delivery?.price ?? 0)),
  ];
}

const deliveryLabel = (d: FAB_DELIVERY): string =>
  d.days
    ? wxFormat(_('%s, %s: %s'), d.label, span(d.days), charge(d.price))
    : wxFormat(_('%s: %s'), d.label, charge(d.price));

type QUOTES = { state: 'asking' | 'failed'; fabs: [] } | { state: 'ready'; fabs: FAB_ROW[] };

export interface DIALOG_ORDER_PCB_PROPS {
  /** Null when the board has no closed outline. */
  facts: BOARD_FACTS | null;
  /** DRC markers on the board that are not excluded. */
  violations: number;
  onRunDrc: () => void;
  /** Makes and downloads the zip; its name, or null when the person called it off. */
  onDownload: () => Promise<string | null>;
  onOpenPage: (aUrl: string) => void;
  onClose: () => void;
  fetchQuotes?: (aBoard: FAB_BOARD, aSignal: AbortSignal) => Promise<FAB_ROW[]>;
}

export function DialogOrderPcb({
  facts,
  violations,
  onRunDrc,
  onDownload,
  onOpenPage,
  onClose,
  fetchQuotes = fetchFabQuotes,
}: DIALOG_ORDER_PCB_PROPS): JSX.Element {
  const [qtyIndex, setQtyIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [quotes, setQuotes] = useState<QUOTES>({ state: 'asking', fabs: [] });
  const [row, setRow] = useState(0);
  const [deliveryId, setDeliveryId] = useState<string | null>(null);
  const [zip, setZip] = useState<{ busy: boolean; note: string }>({ busy: false, note: '' });

  const qty = QUANTITIES[qtyIndex]!;
  const width = facts?.widthMm;
  const height = facts?.heightMm;
  const layers = facts?.layers;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is the trigger of Try Again.
  useEffect(() => {
    if (width === undefined || height === undefined || layers === undefined) return;

    const ask = new AbortController();
    setQuotes({ state: 'asking', fabs: [] });
    setRow(0);
    fetchQuotes({ widthMm: width, heightMm: height, layers, qty }, ask.signal).then(
      (fabs) => {
        if (!ask.signal.aborted)
          setQuotes(fabs.length ? { state: 'ready', fabs } : { state: 'failed', fabs: [] });
      },
      () => {
        if (!ask.signal.aborted) setQuotes({ state: 'failed', fabs: [] });
      },
    );

    return () => ask.abort();
  }, [width, height, layers, qty, attempt, fetchQuotes]);

  const lines = quoteLines(quotes.fabs);
  const picked = lines[row] ?? null;

  const download = async (): Promise<void> => {
    setZip({ busy: true, note: '' });
    try {
      const name = await onDownload();
      setZip({ busy: false, note: name ? wxFormat(_('Downloaded %s'), name) : '' });
    } catch (e) {
      console.error(e);
      setZip({ busy: false, note: _('The files could not be made. Nothing was downloaded.') });
    }
  };

  const status = !facts
    ? _('The board outline on Edge.Cuts is not closed, so the board cannot be priced or made.')
    : quotes.state === 'asking'
      ? _('Asking for prices...')
      : quotes.state === 'failed'
        ? _('Prices are not available right now.')
        : _(
            'Live prices for bare boards, without parts or assembly: green, HASL, 1.6 mm, 1 oz. Days are working days. The final price is confirmed at checkout.',
          );

  const choices = picked?.offer?.delivery ?? [];
  const delivery = picked?.offer ? deliveryOf(picked.offer, deliveryId) : undefined;
  const fabName = picked?.fab.name ?? _('the order page');
  const step3 = picked?.offer
    ? wxFormat(
        _('3. Drop the zip in, choose %s build time and %s delivery, and check out.'),
        picked.offer.label,
        delivery?.label ?? '-',
      )
    : _('3. Drop the zip in and check out.');

  // The window is measured once, before the prices are in: everything that can change its size
  // afterwards asks for another Fit().
  const fitKey = [status, step3, lines.length, violations].join('|');

  return (
    <DialogShim title={_('Order PCB')} onClose={onClose} fitKey={fitKey}>
      <BoxSizer orient={wxVERTICAL}>
        <SizerItem flag={wxEXPAND | wxALL} border={10}>
          <FlexGridSizer cols={2} vgap={5} hgap={10} growableCols={[1]}>
            <SizerItem flag={wxALIGN_CENTER_VERTICAL}>
              <StaticText label={_('Board:')} />
            </SizerItem>
            <SizerItem flag={wxALIGN_CENTER_VERTICAL}>
              <StaticText
                label={
                  facts
                    ? wxFormat(
                        _('%s x %s mm, %d copper layers'),
                        String(facts.widthMm),
                        String(facts.heightMm),
                        facts.layers,
                      )
                    : '-'
                }
              />
            </SizerItem>
            <SizerItem flag={wxALIGN_CENTER_VERTICAL}>
              <StaticText label={_('Quantity:')} />
            </SizerItem>
            <SizerItem flag={wxALIGN_CENTER_VERTICAL}>
              <Choice
                choices={QUANTITIES.map(String)}
                choice={{ value: qtyIndex, onChange: setQtyIndex }}
                ariaLabel={_('Quantity')}
              />
            </SizerItem>
            <SizerItem flag={wxALIGN_CENTER_VERTICAL}>
              <StaticText label={_('Delivery:')} />
            </SizerItem>
            <SizerItem flag={wxALIGN_CENTER_VERTICAL}>
              <Choice
                choices={choices.length ? choices.map(deliveryLabel) : ['-']}
                choice={{
                  value: delivery ? choices.indexOf(delivery) : 0,
                  onChange: (i) => setDeliveryId(choices[i]?.id ?? null),
                }}
                ariaLabel={_('Delivery')}
              />
            </SizerItem>
            <SizerItem flag={wxALIGN_CENTER_VERTICAL}>
              <StaticText label={_('Design check:')} />
            </SizerItem>
            <SizerItem flag={wxALIGN_CENTER_VERTICAL}>
              <BoxSizer orient={wxHORIZONTAL}>
                <SizerItem flag={wxALIGN_CENTER_VERTICAL | wxRIGHT} border={10}>
                  <Button label={_('Run DRC...')} onClick={onRunDrc} />
                </SizerItem>
                <SizerItem flag={wxALIGN_CENTER_VERTICAL}>
                  <StaticText
                    label={
                      violations
                        ? wxFormat(_('%d known DRC violations'), violations)
                        : _('Run it before you order.')
                    }
                  />
                </SizerItem>
              </BoxSizer>
            </SizerItem>
          </FlexGridSizer>
        </SizerItem>
        <SizerItem
          proportion={1}
          flag={wxEXPAND | wxLEFT | wxRIGHT}
          border={10}
          minSize={[TABLE_WIDTH, 150]}
        >
          <ListCtrl
            headers={[
              _('Manufacturer'),
              _('Service'),
              _('Made in'),
              _('Arrives in'),
              _('Price'),
              _('GST'),
              _('Delivery'),
              _('Total'),
            ]}
            rows={lines.map((l) => cells(l, deliveryId))}
            columnWidths={COLUMNS}
            selection={row}
            onSelect={setRow}
            ariaLabel={_('Manufacturers')}
          />
        </SizerItem>
        <SizerItem flag={wxEXPAND | wxALL} border={10}>
          <BoxSizer orient={wxHORIZONTAL}>
            <SizerItem proportion={1} flag={wxALIGN_CENTER_VERTICAL}>
              <StaticText label={status} font="info" wrap={600} />
            </SizerItem>
            <SizerItem
              flag={wxALIGN_CENTER_VERTICAL | wxLEFT}
              border={10}
              shown={
                quotes.state === 'failed' || quotes.fabs.some((f) => f.status === 'unreachable')
              }
            >
              <Button label={_('Try Again')} onClick={() => setAttempt((n) => n + 1)} />
            </SizerItem>
          </BoxSizer>
        </SizerItem>
        <SizerItem flag={wxEXPAND | wxLEFT | wxRIGHT} border={10}>
          <StaticBoxSizer label={_('How to order')} orient={wxVERTICAL}>
            <SizerItem flag={wxEXPAND | wxALL} border={5}>
              <FlexGridSizer cols={2} vgap={8} hgap={15} growableCols={[0]}>
                <SizerItem flag={wxALIGN_CENTER_VERTICAL}>
                  <StaticText
                    label={_('1. Download your board files: Gerbers and drills in one zip.')}
                  />
                </SizerItem>
                <SizerItem flag={wxEXPAND}>
                  <Button
                    label={_('Download Zip')}
                    disabled={!facts || zip.busy}
                    onClick={() => void download()}
                  />
                </SizerItem>
                <SizerItem flag={wxALIGN_CENTER_VERTICAL}>
                  <StaticText
                    label={wxFormat(
                      _('2. Open %s. Size, layers and quantity are already filled in.'),
                      fabName,
                    )}
                  />
                </SizerItem>
                <SizerItem flag={wxEXPAND}>
                  <Button
                    label={picked ? wxFormat(_('Open %s'), picked.fab.name) : _('Open Order Page')}
                    disabled={!picked}
                    onClick={() => picked && onOpenPage(picked.fab.orderUrl)}
                  />
                </SizerItem>
                <SizerItem flag={wxALIGN_CENTER_VERTICAL}>
                  <StaticText label={step3} />
                </SizerItem>
                <SizerItem>
                  <StaticText label="" />
                </SizerItem>
              </FlexGridSizer>
            </SizerItem>
          </StaticBoxSizer>
        </SizerItem>
        <SizerItem flag={wxEXPAND | wxALL} border={10}>
          {/* Never empty: the line keeps its height, so the window does not grow under the click. */}
          <StaticText label={zip.busy ? _('Making the files...') : zip.note || '\u00a0'} />
        </SizerItem>
      </BoxSizer>
    </DialogShim>
  );
}
