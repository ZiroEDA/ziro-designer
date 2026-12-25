// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { useCallback, useState } from 'react';
import { DialogShim } from '@ziroeda/common/dialog_shim.js';
import type { PublicCatalogPart } from '@ziroeda/ziropart';
import { ZiroPartBomModal } from './ZiroPartBomModal.js';
import { ZiroPartCatalogPanel } from './ZiroPartCatalogPanel.js';
import {
  getActiveSchBomRows,
  hasActiveSchematic,
  placeZiroPartInActiveSchematic,
} from './store.js';
import './ziropart.css';

export function ZiroPartDock(): JSX.Element {
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogQuery, setCatalogQuery] = useState('');
  const [bomOpen, setBomOpen] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handlePlace = useCallback(async (part: PublicCatalogPart) => {
    const res = await placeZiroPartInActiveSchematic(part);
    setStatusMsg(res.message);
    if (res.ok) {
      setCatalogOpen(false);
    }
  }, []);

  return (
    <>
      <div className="zp-dock-pill" role="region" aria-label="ZIROPART Quick Tools">
        <span className="zp-brand-tag">ZIROPART</span>
        <button
          type="button"
          className="zp-btn"
          onClick={() => {
            setCatalogQuery('');
            setStatusMsg(null);
            setCatalogOpen(true);
          }}
        >
          Component Catalog
        </button>
        <button
          type="button"
          className="zp-btn"
          onClick={() => {
            setStatusMsg(null);
            setBomOpen(true);
          }}
        >
          BOM Cost
        </button>
        {statusMsg && (
          <span className="zp-muted" style={{ fontSize: 11, marginLeft: 4 }}>
            {statusMsg}
          </span>
        )}
      </div>

      {catalogOpen && (
        <DialogShim
          title="ZIROPART — Electronic Component Catalog & Price Engine"
          onClose={() => setCatalogOpen(false)}
          style={{ width: 1020, height: 660 }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
            <div style={{ flex: 1, minHeight: 0 }}>
              <ZiroPartCatalogPanel
                initialQuery={catalogQuery}
                onPlacePart={handlePlace}
                placingLabel={hasActiveSchematic() ? 'Place on Schematic' : 'Place'}
              />
            </div>
            {statusMsg && (
              <div
                style={{
                  padding: '6px 10px',
                  background: '#2c2c2c',
                  borderTop: '1px solid #1e1e1e',
                  display: 'flex',
                  justifyContent: 'space-between',
                }}
              >
                <span>{statusMsg}</span>
                <button type="button" className="zp-btn" onClick={() => setCatalogOpen(false)}>
                  Close
                </button>
              </div>
            )}
          </div>
        </DialogShim>
      )}

      {bomOpen && (
        <ZiroPartBomModal
          rows={getActiveSchBomRows()}
          onClose={() => setBomOpen(false)}
          onOpenCatalog={(q) => {
            setBomOpen(false);
            setCatalogQuery(q ?? '');
            setCatalogOpen(true);
          }}
        />
      )}
    </>
  );
}
