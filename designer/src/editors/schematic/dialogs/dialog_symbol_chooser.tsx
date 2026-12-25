// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * The Choose Symbol dialog wrapper: title with the lazy-load item count, the
 * chooser panel, and the button row with the "Place repeated copies" /
 * "Place all units" checkboxes ahead of the standard OK/Cancel buttons.
 * Mirrors kicad/eeschema/dialogs/dialog_symbol_chooser.cpp
 * (DIALOG_SYMBOL_CHOOSER).
 *
 * ZIRO: with a remote symbol provider the body is a notebook - KiCad's libraries first, the
 * chooser exactly as upstream has it, and ZIRO Parts second (the provider's catalogue, drawn with
 * the chooser's own widgets). OK on ZIRO Parts downloads the selected part into the
 * project's remote library and hands it back as if it had been picked in the chooser.
 */
import { Button, CheckBox } from '@ziroeda/wx/controls.js';
import { Notebook } from '@ziroeda/wx/notebook_ui.js';
import { useCallback, useMemo, useRef, useState } from 'react';
import { DisplayErrorMessage } from '@ziroeda/common/confirm.js';
import {
  PanelZiroParts,
  type PanelZiroPartsHandle,
} from '@ziroeda/eeschema/widgets/panel_ziro_parts.js';
import {
  PanelSymbolChooser,
  type PanelSymbolChooserHandle,
} from '@ziroeda/eeschema/widgets/panel_symbol_chooser.js';
import { SYMBOL_CHOOSER_APP } from '../symbol_chooser_app.js';
import type { DialogSymbolChooserProps } from '@ziroeda/eeschema/picksymbol.js';
import { useDialogControl } from '../../../ui/useDialogControl.js';
import { DialogShim } from '@ziroeda/common/dialog_shim.js';
import { _ } from '@ziroeda/wx/translation.js';
import type { PublicCatalogPart } from '@ziroeda/ziropart';
import { ZiroPartCatalogPanel } from '../../../ziropart/ZiroPartCatalogPanel.js';
import { buildChooserResultFromPart, resolveLibSymbolForPart } from '../../../ziropart/store.js';
import { loadSymbol } from '../symbols/index.js';

/** [data] The dialog with a ZIRO Parts tab: room for its categories, list and previews side by
 *  side. Without that tab it is KiCad's own size (`.ze-symbol-chooser`). */
const ZIRO_PARTS_SIZE = { width: 1120, height: 720 } as const;

export function DialogSymbolChooser({
  powerFilter = false,
  showFootprints = true,
  historyList = [],
  alreadyPlaced = [],
  getPlacedLibSymbol,
  remoteProvider,
  onOk,
  onCancel,
}: DialogSymbolChooserProps): JSX.Element {
  const panelRef = useRef<PanelSymbolChooserHandle>(null);
  const [itemCount, setItemCount] = useState(0);
  const [mode, setMode] = useState<'libraries' | 'ziropart'>('libraries');

  // onLazyLoadUpdate runs once in the constructor, so the count is in the title
  // from the outset, including the "(0 items loaded)" of an empty tree.
  const originalTitle = powerFilter ? _('Choose Power Symbol') : _('Choose Symbol');
  const title = `${originalTitle} (${itemCount} items loaded)`;

  // The defaults are the constructor's: m_keepSymbol is created with no
  // SetValue and so starts unchecked, m_useUnits gets SetValue( true )
  // (eeschema/dialogs/dialog_symbol_chooser.cpp:79, :83). Nothing in that file
  // remembers either one — DIALOG_SHIM does, for every dialog, and this hook is
  // that. Keyed off the *displayed* title, item count and all: stripping the
  // "(1234 items loaded)" suffix is `getDialogKeyFromTitle`'s whole purpose,
  // and Choose Symbol and Choose Power Symbol key apart on their own.
  const [keepSymbol, setKeepSymbol] = useDialogControl(title, 'keepSymbol', false);
  const [placeAllUnits, setPlaceAllUnits] = useDialogControl(title, 'placeAllUnits', true);

  const accept = useCallback(() => {
    const selected = panelRef.current?.getSelected() ?? null;
    onOk(
      selected && {
        symbol: selected.symbol,
        unit: selected.unit,
        fields: selected.fields,
        keepSymbol,
        placeAllUnits,
      },
    );
  }, [onOk, keepSymbol, placeAllUnits]);

  // Opens on the tab used last, KiCad's libraries the first time.
  const [page, setPage] = useDialogControl(title, 'page', 0);
  const onZiroTab = !!remoteProvider && page === 1;
  // The notebook keeps every page mounted, and this one loads a catalogue: built when its tab is
  // first opened, so A on KiCad costs what it does without it.
  const [ziroOpened, setZiroOpened] = useState(onZiroTab);
  const ziroRef = useRef<PanelZiroPartsHandle>(null);

  const acceptZiroPart = useCallback(
    async (part: PublicCatalogPart) => {
      const libSym = await resolveLibSymbolForPart(part, loadSymbol);
      onOk(buildChooserResultFromPart(part, libSym, keepSymbol, placeAllUnits));
    },
    [onOk, keepSymbol, placeAllUnits],
  );
  // `SetInitialFocus( m_chooserPanel->GetFocusTarget() )` (dialog_symbol_chooser.cpp:102): the
  // filter, read when the dialog is shown - the tree's own focus() on mount lands while the
  // window is still hidden for its first layout, and a hidden control takes no focus, so
  // typing right after A went nowhere (blinky555, I-3).
  const focusTarget = useMemo(
    () => ({
      get current(): HTMLElement | null {
        return (onZiroTab ? ziroRef : panelRef).current?.GetFocusTarget() ?? null;
      },
    }),
    [onZiroTab],
  );

  // Not controls, so not remembered: the selected ZIRO part, and OK's download of it.
  const [ziroPart, setZiroPart] = useState<string | null>(null);
  const [download, setDownload] = useState<'idle' | 'running'>('idle');

  // OK on ZIRO Parts: the part is downloaded into the project's remote library, so it is picked
  // the way the chooser picks, and the place tool takes it from there.
  const acceptZiro = useCallback(() => {
    void (async () => {
      setDownload('running');
      try {
        const imported = await ziroRef.current?.accept();
        if (!imported) return;
        await SYMBOL_CHOOSER_APP.loadIndex();
        const symbol = await SYMBOL_CHOOSER_APP.loadSymbol(imported.nickname, imported.name);
        if (symbol) onOk({ symbol, unit: 0, fields: [], keepSymbol, placeAllUnits });
      } finally {
        setDownload('idle');
      }
    })();
  }, [onOk, keepSymbol, placeAllUnits]);

  const chooser = (
    <PanelSymbolChooser
      app={SYMBOL_CHOOSER_APP}
      ref={panelRef}
      powerFilter={powerFilter}
      showFootprints={showFootprints}
      historyList={historyList}
      alreadyPlaced={alreadyPlaced}
      getPlacedLibSymbol={getPlacedLibSymbol}
      onAccept={accept}
      onItemCountChanged={setItemCount}
    />
  );

  return (
    <DialogShim
      title={mode === 'ziropart' ? _('ZIROPART Component Catalog') : title}
      onClose={onCancel}
      className="ze-symbol-chooser"
      initialFocus={focusTarget}
      // One size for both tabs, so switching never moves the window.
      {...(remoteProvider ? { style: ZIRO_PARTS_SIZE } : {})}
    >
      {!powerFilter && (
        <div className="zp-mode-bar" role="tablist" aria-label={_('Symbol source')}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'libraries'}
            className={`zp-mode-tab${mode === 'libraries' ? ' active' : ''}`}
            onClick={() => setMode('libraries')}
          >
            {_('KiCad Libraries')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'ziropart'}
            className={`zp-mode-tab${mode === 'ziropart' ? ' active' : ''}`}
            onClick={() => setMode('ziropart')}
          >
            ZIROPART Catalog
          </button>
        </div>
      )}
      <div className="ze-modal-body">
        <div style={{ display: mode === 'libraries' ? 'contents' : 'none' }}>
          {remoteProvider ? (
            <Notebook
              selection={page}
              onPageChanged={(aPage) => {
                setPage(aPage);
                if (aPage === 1) setZiroOpened(true);
              }}
              pages={[
                { text: 'KiCad', content: chooser },
                {
                  text: 'ZIRO Parts',
                  content: ziroOpened && (
                    <PanelZiroParts
                      ref={ziroRef}
                      app={SYMBOL_CHOOSER_APP}
                      provider={remoteProvider.choice}
                      frame={remoteProvider.frame}
                      onSelectionChanged={setZiroPart}
                      onAccept={acceptZiro}
                      onSearchKiCad={(aQuery) => {
                        setPage(0);
                        panelRef.current?.SetSearchString(aQuery);
                      }}
                      onError={DisplayErrorMessage}
                    />
                  ),
                },
              ]}
            />
          ) : (
            chooser
          )}
        </div>
        {mode === 'ziropart' && <ZiroPartCatalogPanel onPlacePart={acceptZiroPart} />}
      </div>
      <div className="ze-modal-footer ze-chooser-footer">
        <CheckBox
          label={_('Place repeated copies')}
          checked={keepSymbol}
          title={_('Keep the symbol selected for subsequent clicks.')}
          onChange={(aChecked) => setKeepSymbol(aChecked)}
        />
        <CheckBox
          label={_('Place all units')}
          checked={placeAllUnits}
          title={_('Sequentially place all units of the symbol.')}
          onChange={(aChecked) => setPlaceAllUnits(aChecked)}
        />
        <span className="ze-chooser-footer-spacer" />
        {/* Cancel then OK, the order wxStdDialogButtonSizer lays out on GTK
          and the order every other dialog here already uses. This one had
          them the other way round. */}
        <Button label={_('Cancel')} onClick={onCancel} />
        <Button
          label={_('OK')}
          isDefault
          disabled={onZiroTab && (ziroPart === null || download === 'running')}
          onClick={onZiroTab ? acceptZiro : accept}
        />
      </div>
    </DialogShim>
  );
}
