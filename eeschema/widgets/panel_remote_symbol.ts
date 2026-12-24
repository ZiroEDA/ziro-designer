// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `PANEL_REMOTE_SYMBOL` (eeschema/widgets/panel_remote_symbol.{h,cpp}, KiCad 10): a remote
 * provider's web page beside the schematic, and the JSON RPC session between them. The page
 * picks a part; the panel downloads its symbol, footprint and 3D model through
 * `REMOTE_SYMBOL_IMPORT_JOB` and puts the symbol on the cursor.
 *
 * This is the panel's logic; `panel_remote_symbol_ui.tsx` is its window. Upstream talks to the
 * page through wxWebView (`RunScriptAsync( "window.kiclient.postMessage(...)" )` one way, the
 * `kicad` script message handler the other); here the page is an `<iframe>` and both directions
 * are `window.postMessage`, which the window wires to {@link SetTransport} and
 * {@link OnKicadMessage}.
 *
 * [gap] Not ported yet: the data-source choice and `RefreshDataSources` (one provider is handed
 * in), `DIALOG_REMOTE_SYMBOL_CONFIG`, OAuth sign-in (`REMOTE_LOGIN` answers for `auth: none`
 * only), cookies, and the inline-payload commands (`DL_SYMBOL`, `DL_FOOTPRINT`, `DL_3DMODEL`,
 * `DL_SPICE`, and `DL_COMPONENT` / `PLACE_COMPONENT` without an `assets` manifest).
 */
import { GetBuildVersion } from '@ziroeda/common/build_version.js';
import { newKiid } from '@ziroeda/common/kiid.js';
import { REMOTE_PROVIDER_CLIENT } from '@ziroeda/common/remote_provider_client.js';
import {
  REMOTE_PROVIDER_AUTH_TYPE,
  type REMOTE_PROVIDER_METADATA,
} from '@ziroeda/common/remote_provider_metadata.js';
import {
  REMOTE_PROVIDER_ERROR,
  REMOTE_PROVIDER_PART_ASSET,
  REMOTE_PROVIDER_PART_MANIFEST,
} from '@ziroeda/common/remote_provider_models.js';
import { RemoteProviderJsonString } from '@ziroeda/common/remote_provider_utils.js';
import {
  type REMOTE_SYMBOL_IMPORT_CONTEXT,
  type REMOTE_SYMBOL_IMPORT_FRAME,
  REMOTE_SYMBOL_IMPORT_JOB,
} from '../remote_symbol_import_job.js';
import { _ } from '@ziroeda/wx/translation.js';

/** `#define REMOTE_SYMBOL_SESSION_VERSION 1` (panel_remote_symbol.h:51). */
export const REMOTE_SYMBOL_SESSION_VERSION = 1;

type JsonObject = Record<string, unknown>;

/** What the panel reports to its window: a message for the page area, or a finished import. */
export interface PANEL_REMOTE_SYMBOL_EVENTS {
  /** `showMessage( aMessage )`: the page area replaced by this text. */
  showMessage(aMessage: string): void;
  /** The page URL to load (`m_webView->LoadURL`). */
  loadUrl(aUrl: string): void;
  /**
   * A part was imported. With `aPlaced` the symbol is on the cursor already (the docked pane);
   * without it the host places `aNickname:aSymbolName` itself (the Choose Symbol dialog's tab).
   */
  imported?(aNickname: string, aSymbolName: string, aPlaced: boolean): void;
}

export class PANEL_REMOTE_SYMBOL {
  private readonly m_frame: REMOTE_SYMBOL_IMPORT_FRAME | null;
  private readonly m_events: PANEL_REMOTE_SYMBOL_EVENTS;
  private readonly m_providerClient: REMOTE_PROVIDER_CLIENT;
  private m_transport: ((aEnvelope: string) => void) | null = null;
  private m_providerId = '';
  private m_selectedProviderMetadata: REMOTE_PROVIDER_METADATA | null = null;
  private m_pendingHandshake = false;
  private m_sessionId = '';
  private m_messageIdCounter = 0;
  /** Whether a PLACE puts the symbol on the cursor here, or hands it to the host. */
  private readonly m_placeInFrame: boolean;

  constructor(
    aFrame: REMOTE_SYMBOL_IMPORT_FRAME | null,
    aEvents: PANEL_REMOTE_SYMBOL_EVENTS,
    aOptions: { placeInFrame?: boolean; client?: REMOTE_PROVIDER_CLIENT } = {},
  ) {
    this.m_frame = aFrame;
    this.m_events = aEvents;
    this.m_placeInFrame = aOptions.placeInFrame ?? true;
    this.m_providerClient = aOptions.client ?? new REMOTE_PROVIDER_CLIENT();
  }

  /** How an envelope reaches the page (`RunScriptAsync( "window.kiclient.postMessage(...)" )`). */
  SetTransport(aTransport: ((aEnvelope: string) => void) | null): void {
    this.m_transport = aTransport;
  }

  /** The provider's metadata once `LoadProvider` found it. */
  Metadata(): REMOTE_PROVIDER_METADATA | null {
    return this.m_selectedProviderMetadata;
  }

  /**
   * `loadProvider( aIndex )` (panel_remote_symbol.cpp:388-416) for one provider: discover its
   * metadata, then load its page.
   */
  async LoadProvider(aProviderId: string, aMetadataUrl: string): Promise<boolean> {
    const error = new REMOTE_PROVIDER_ERROR();
    const metadata = await this.m_providerClient.DiscoverProvider(aMetadataUrl, error);

    if (!metadata) {
      this.m_events.showMessage(error.message || _('Unable to load remote provider metadata.'));
      return false;
    }

    this.m_providerId = aProviderId;
    this.m_selectedProviderMetadata = metadata;
    this.m_pendingHandshake = true;
    this.loadProviderPage(metadata);
    return true;
  }

  /** `loadProviderPage( aMetadata, aAccessToken )` (:419-434), without a session bootstrap. */
  private loadProviderPage(aMetadata: REMOTE_PROVIDER_METADATA): void {
    this.m_pendingHandshake = true;
    this.m_events.loadUrl(aMetadata.panel_url);
  }

  /** `onWebViewLoaded( aEvent )` (:475-492): a page finished loading; start the session once. */
  OnPageLoaded(aUrl: string): void {
    if (!this.m_pendingHandshake || aUrl.startsWith('file://')) return;

    // CallAfter
    setTimeout(() => {
      this.m_pendingHandshake = false;
      this.beginSessionHandshake();
    }, 0);
  }

  /** `beginSessionHandshake()` (:495-508). */
  private beginSessionHandshake(): void {
    this.m_sessionId = newKiid();
    this.m_messageIdCounter = 0;

    this.sendRpcNotification('NEW_SESSION', {
      client_name: 'KiCad',
      client_version: GetBuildVersion(),
      supported_versions: [REMOTE_SYMBOL_SESSION_VERSION],
    });
  }

  /** `sendRpcEnvelope( aEnvelope )` (:511-519). */
  private sendRpcEnvelope(aEnvelope: JsonObject): void {
    this.m_transport?.(JSON.stringify(aEnvelope));
  }

  /** `sendRpcReply( aCommand, aResponseTo, aParameters )` (:522-537). */
  private sendRpcReply(aCommand: string, aResponseTo: number, aParameters?: JsonObject): void {
    const envelope: JsonObject = {
      version: REMOTE_SYMBOL_SESSION_VERSION,
      session_id: this.m_sessionId,
      message_id: ++this.m_messageIdCounter,
      command: aCommand,
      status: 'OK',
      response_to: aResponseTo,
    };

    if (aParameters && Object.keys(aParameters).length > 0) envelope.parameters = aParameters;

    this.sendRpcEnvelope(envelope);
  }

  /** `sendRpcError( aCommand, aResponseTo, aErrorCode, aErrorMessage )` (:540-553). */
  private sendRpcError(
    aCommand: string,
    aResponseTo: number,
    aErrorCode: string,
    aErrorMessage: string,
  ): void {
    this.sendRpcEnvelope({
      version: REMOTE_SYMBOL_SESSION_VERSION,
      session_id: this.m_sessionId,
      message_id: ++this.m_messageIdCounter,
      command: aCommand,
      status: 'ERROR',
      response_to: aResponseTo,
      error_code: aErrorCode,
      error_message: aErrorMessage,
    });
  }

  /** `sendRpcNotification( aCommand, aParameters )` (:556-569). */
  private sendRpcNotification(aCommand: string, aParameters?: JsonObject): void {
    const envelope: JsonObject = {
      version: REMOTE_SYMBOL_SESSION_VERSION,
      session_id: this.m_sessionId,
      message_id: ++this.m_messageIdCounter,
      command: aCommand,
      status: 'OK',
    };

    if (aParameters && Object.keys(aParameters).length > 0) envelope.parameters = aParameters;

    this.sendRpcEnvelope(envelope);
  }

  /** `onKicadMessage( aMessage )` (:572-587): a message from the page. */
  async OnKicadMessage(aMessage: string): Promise<void> {
    if (!aMessage) return;

    let parsed: unknown;

    try {
      parsed = JSON.parse(aMessage);
    } catch (e) {
      console.warn(`Remote symbol RPC parse error: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }

    await this.handleRpcMessage(parsed);
  }

  /** `handleRpcMessage( aMessage )` (:737-990). */
  private async handleRpcMessage(aMessage: unknown): Promise<void> {
    if (!aMessage || typeof aMessage !== 'object' || Array.isArray(aMessage)) return;

    const message = aMessage as JsonObject;
    const command = RemoteProviderJsonString(message, 'command');

    if (command === '') return;

    const messageId = message.message_id;

    if (typeof messageId !== 'number' || !Number.isInteger(messageId)) return;

    const version = typeof message.version === 'number' ? message.version : 0;

    if (version !== REMOTE_SYMBOL_SESSION_VERSION) {
      this.sendRpcError(
        command,
        messageId,
        'UNSUPPORTED_VERSION',
        `Unsupported RPC version ${version}.`,
      );
      return;
    }

    const sessionId = RemoteProviderJsonString(message, 'session_id');

    if (sessionId === '') {
      this.sendRpcError(command, messageId, 'INVALID_PARAMETERS', _('Missing session identifier.'));
      return;
    }

    if (sessionId !== this.m_sessionId) {
      this.sendRpcError(
        command,
        messageId,
        'SESSION_MISMATCH',
        _('Session identifier did not match the active provider session.'),
      );
      return;
    }

    const paramsValue = message.parameters;
    const params: JsonObject =
      paramsValue && typeof paramsValue === 'object' && !Array.isArray(paramsValue)
        ? (paramsValue as JsonObject)
        : {};

    if (command === 'NEW_SESSION') {
      this.sendRpcReply(command, messageId, {
        client_name: 'KiCad',
        client_version: GetBuildVersion(),
        supported_versions: [REMOTE_SYMBOL_SESSION_VERSION],
      });
      return;
    }

    if (command === 'GET_KICAD_VERSION') {
      this.sendRpcReply(command, messageId, { kicad_version: GetBuildVersion() });
      return;
    }

    if (command === 'LIST_SUPPORTED_VERSIONS') {
      this.sendRpcReply(command, messageId, {
        supported_versions: [REMOTE_SYMBOL_SESSION_VERSION],
      });
      return;
    }

    if (command === 'CAPABILITIES') {
      this.sendRpcReply(command, messageId, {
        commands: [
          'NEW_SESSION',
          'GET_KICAD_VERSION',
          'LIST_SUPPORTED_VERSIONS',
          'CAPABILITIES',
          'GET_SOURCE_INFO',
          'REMOTE_LOGIN',
          'DL_SYMBOL',
          'DL_COMPONENT',
          'DL_FOOTPRINT',
          'DL_SPICE',
          'DL_3DMODEL',
          'PLACE_COMPONENT',
        ],
        compression: ['NONE', 'ZSTD'],
        max_message_size: 0,
      });
      return;
    }

    const metadata = this.m_selectedProviderMetadata;

    if (command === 'GET_SOURCE_INFO') {
      this.sendRpcReply(command, messageId, {
        provider_id: this.m_providerId,
        provider_name: metadata ? metadata.provider_name : '',
        panel_url: metadata ? metadata.panel_url : '',
        authenticated: false,
        auth_type:
          metadata && metadata.auth.type === REMOTE_PROVIDER_AUTH_TYPE.OAUTH2 ? 'oauth2' : 'none',
        supports_direct_downloads: !!metadata && metadata.direct_downloads_v1,
        supports_inline_payloads: !!metadata && metadata.inline_payloads_v1,
      });
      return;
    }

    if (command === 'REMOTE_LOGIN') {
      if (!metadata) {
        this.sendRpcError(
          command,
          messageId,
          'NO_PROVIDER',
          _('No remote provider is currently selected.'),
        );
        return;
      }

      if (metadata.auth.type !== REMOTE_PROVIDER_AUTH_TYPE.OAUTH2) {
        this.sendRpcReply(command, messageId, { authenticated: false, auth_type: 'none' });
        return;
      }

      this.sendRpcError(command, messageId, 'LOGIN_FAILED', 'Provider sign-in is not supported.');
      return;
    }

    if (
      command === 'PLACE_COMPONENT' ||
      command === 'DL_COMPONENT' ||
      command === 'DL_SYMBOL' ||
      command === 'DL_FOOTPRINT' ||
      command === 'DL_3DMODEL' ||
      command === 'DL_SPICE'
    ) {
      const placeSymbol =
        command === 'PLACE_COMPONENT' ||
        RemoteProviderJsonString(params, 'mode').toUpperCase() === 'PLACE';
      const isComponent = command === 'DL_COMPONENT' || command === 'PLACE_COMPONENT';
      const error = { value: '' };
      let ok = false;

      if (isComponent && Array.isArray(params.assets)) {
        ok = await this.receiveComponentManifest(params, placeSymbol, error);
      } else {
        error.value = 'Inline provider payloads are not supported yet.';
      }

      if (ok) this.sendRpcReply(command, messageId);
      else
        this.sendRpcError(
          command,
          messageId,
          'IMPORT_FAILED',
          error.value || _('Unable to process provider payload.'),
        );

      return;
    }

    this.sendRpcError(
      command,
      messageId,
      'UNKNOWN_COMMAND',
      _("Command '%s' is not supported.").replace('%s', () => command),
    );
  }

  /** `receiveComponentManifest( aParams, aPlaceSymbol, aError )` (:1384-1445). */
  private async receiveComponentManifest(
    aParams: JsonObject,
    aPlaceSymbol: boolean,
    aError: { value: string },
  ): Promise<boolean> {
    const metadata = this.m_selectedProviderMetadata;

    if (!metadata) {
      aError.value = _('Remote provider metadata is not loaded.');
      return false;
    }

    const manifest = new REMOTE_PROVIDER_PART_MANIFEST();
    manifest.part_id = RemoteProviderJsonString(aParams, 'part_id');
    manifest.display_name = RemoteProviderJsonString(aParams, 'display_name');
    manifest.summary = RemoteProviderJsonString(aParams, 'summary');
    manifest.license = RemoteProviderJsonString(aParams, 'license');

    for (const assetJson of aParams.assets as unknown[]) {
      const asset = new REMOTE_PROVIDER_PART_ASSET();
      asset.asset_type = RemoteProviderJsonString(assetJson, 'asset_type');
      asset.name = RemoteProviderJsonString(assetJson, 'name');
      asset.target_library = RemoteProviderJsonString(assetJson, 'target_library');
      asset.target_name = RemoteProviderJsonString(assetJson, 'target_name');
      asset.content_type = RemoteProviderJsonString(assetJson, 'content_type');
      asset.download_url = RemoteProviderJsonString(assetJson, 'download_url');
      asset.sha256 = RemoteProviderJsonString(assetJson, 'sha256');
      const json = (assetJson ?? {}) as JsonObject;
      asset.required = typeof json.required === 'boolean' ? json.required : false;

      if (typeof json.size_bytes === 'number' && Number.isInteger(json.size_bytes))
        asset.size_bytes = json.size_bytes;

      if (
        asset.asset_type === '' ||
        asset.content_type === '' ||
        asset.download_url === '' ||
        asset.size_bytes <= 0
      ) {
        aError.value = _(
          'Manifest assets require asset_type, content_type, size_bytes, and download_url.',
        );
        return false;
      }

      manifest.assets.push(asset);
    }

    const context: REMOTE_SYMBOL_IMPORT_CONTEXT = {
      symbol_name: RemoteProviderJsonString(aParams, 'symbol_name'),
      library_name: RemoteProviderJsonString(aParams, 'library_name'),
    };

    if (context.symbol_name === '') {
      for (const asset of manifest.assets) {
        if (asset.asset_type === 'symbol') {
          context.symbol_name = asset.target_name;
          context.library_name = asset.target_library;
          break;
        }
      }
    }

    const job = new REMOTE_SYMBOL_IMPORT_JOB(this.m_frame);
    const placeHere = aPlaceSymbol && this.m_placeInFrame;
    const result = await job.Import(metadata, context, manifest, placeHere, aError);

    if (result && aPlaceSymbol) {
      const placed = job.ImportedSymbol();

      if (placed) this.m_events.imported?.(placed.nickname, placed.name, placeHere);
    }

    return result;
  }
}
