// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `REMOTE_PROVIDER_CLIENT` (common/remote_provider_client.cpp, include/remote_provider_client.h):
 * the HTTP side of a remote symbol provider - discovering its metadata.
 *
 * Asynchronous here, because every request is a `fetch`; the handler seam is upstream's
 * `REMOTE_PROVIDER_HTTP_HANDLER`, so a test hands in its own.
 *
 * [gap] The OAuth half (`FetchOAuthServerMetadata`, `ExchangeAuthorizationCode`,
 * `RefreshAccessToken`, `RevokeToken`, `GetSignInState`, `ExchangeBootstrapNonce`) and
 * `FetchManifest` are not ported: the providers used so far declare `auth: none` and hand the
 * panel their manifests inline.
 */
import { REMOTE_PROVIDER_METADATA } from './remote_provider_metadata.js';
import { REMOTE_PROVIDER_ERROR, REMOTE_PROVIDER_ERROR_TYPE } from './remote_provider_models.js';

/** `REMOTE_PROVIDER_HTTP_METHOD`. */
export enum REMOTE_PROVIDER_HTTP_METHOD {
  GET,
  POST,
}

/** `REMOTE_PROVIDER_HTTP_HEADER`. */
export interface REMOTE_PROVIDER_HTTP_HEADER {
  name: string;
  value: string;
}

/** `REMOTE_PROVIDER_HTTP_REQUEST`. */
export class REMOTE_PROVIDER_HTTP_REQUEST {
  method = REMOTE_PROVIDER_HTTP_METHOD.GET;
  url = '';
  body = '';
  headers: REMOTE_PROVIDER_HTTP_HEADER[] = [];
}

/** `REMOTE_PROVIDER_HTTP_RESPONSE`. */
export class REMOTE_PROVIDER_HTTP_RESPONSE {
  status_code = 0;
  body = '';
}

/** `REMOTE_PROVIDER_HTTP_HANDLER`: the transport; false (with the reason) when nothing came back. */
export type REMOTE_PROVIDER_HTTP_HANDLER = (
  aRequest: REMOTE_PROVIDER_HTTP_REQUEST,
  aResponse: REMOTE_PROVIDER_HTTP_RESPONSE,
  aError: { value: string },
) => Promise<boolean>;

/** The default transport: `fetch`, where upstream uses `KICAD_CURL_EASY`. */
const defaultHandler: REMOTE_PROVIDER_HTTP_HANDLER = async (aRequest, aResponse, aError) => {
  try {
    const response = await fetch(aRequest.url, {
      method: aRequest.method === REMOTE_PROVIDER_HTTP_METHOD.POST ? 'POST' : 'GET',
      headers: Object.fromEntries(aRequest.headers.map((h) => [h.name, h.value])),
      body: aRequest.method === REMOTE_PROVIDER_HTTP_METHOD.POST ? aRequest.body : undefined,
    });
    aResponse.status_code = response.status;
    aResponse.body = await response.text();
    return true;
  } catch (e) {
    aError.value = e instanceof Error ? e.message : String(e);
    return false;
  }
};

export class REMOTE_PROVIDER_CLIENT {
  private readonly m_handler: REMOTE_PROVIDER_HTTP_HANDLER;

  constructor(aHandler: REMOTE_PROVIDER_HTTP_HANDLER = defaultHandler) {
    this.m_handler = aHandler;
  }

  /**
   * `MetadataDiscoveryUrl( aProviderUrl )` (remote_provider_client.cpp:104-117): the provider URL
   * with `/.well-known/kicad-remote-provider` appended, unless it already ends with it.
   */
  static MetadataDiscoveryUrl(aProviderUrl: string): string {
    const suffix = '/.well-known/kicad-remote-provider';

    if (aProviderUrl.endsWith(suffix)) return aProviderUrl;

    let base = aProviderUrl;

    while (base.endsWith('/')) base = base.slice(0, -1);

    return base + suffix;
  }

  /** `DiscoverProvider( aProviderUrl, aMetadata, aError )` (:120-147). */
  async DiscoverProvider(
    aProviderUrl: string,
    aError: REMOTE_PROVIDER_ERROR,
  ): Promise<REMOTE_PROVIDER_METADATA | null> {
    aError.Clear();

    const request = new REMOTE_PROVIDER_HTTP_REQUEST();
    request.method = REMOTE_PROVIDER_HTTP_METHOD.GET;
    request.url = REMOTE_PROVIDER_CLIENT.MetadataDiscoveryUrl(aProviderUrl);
    request.headers.push({ name: 'Accept', value: 'application/json' });

    const responseJson = await this.FetchJson(request, aError);

    if (responseJson === undefined) return null;

    const error = { value: '' };
    const metadata = REMOTE_PROVIDER_METADATA.FromJson(responseJson, error);

    if (!metadata) {
      aError.type = REMOTE_PROVIDER_ERROR_TYPE.INVALID_RESPONSE;
      aError.message = error.value;
      return null;
    }

    return metadata;
  }

  /** `SendRequest( aRequest, aResponse, aError )` (:379-413). */
  private async SendRequest(
    aRequest: REMOTE_PROVIDER_HTTP_REQUEST,
    aResponse: REMOTE_PROVIDER_HTTP_RESPONSE,
    aError: REMOTE_PROVIDER_ERROR,
  ): Promise<boolean> {
    const transportError = { value: '' };

    if (!(await this.m_handler(aRequest, aResponse, transportError))) {
      aError.type = REMOTE_PROVIDER_ERROR_TYPE.NETWORK;
      aError.message = transportError.value;
      return false;
    }

    aError.http_status = aResponse.status_code;

    if (aResponse.status_code < 200 || aResponse.status_code >= 300) {
      if (aResponse.status_code === 401) aError.type = REMOTE_PROVIDER_ERROR_TYPE.AUTH_REQUIRED;
      else if (aResponse.status_code === 403)
        aError.type = REMOTE_PROVIDER_ERROR_TYPE.ACCESS_DENIED;
      else if (aResponse.status_code === 404) aError.type = REMOTE_PROVIDER_ERROR_TYPE.NOT_FOUND;
      else if (aResponse.status_code >= 500) aError.type = REMOTE_PROVIDER_ERROR_TYPE.SERVER;
      else aError.type = REMOTE_PROVIDER_ERROR_TYPE.INVALID_RESPONSE;

      aError.message = `Remote provider request failed with HTTP ${aResponse.status_code}.`;
      return false;
    }

    return true;
  }

  /** `FetchJson( aRequest, aJson, aError )` (:416-437): undefined on failure. */
  private async FetchJson(
    aRequest: REMOTE_PROVIDER_HTTP_REQUEST,
    aError: REMOTE_PROVIDER_ERROR,
  ): Promise<unknown> {
    const response = new REMOTE_PROVIDER_HTTP_RESPONSE();

    if (!(await this.SendRequest(aRequest, response, aError))) return undefined;

    try {
      return JSON.parse(response.body) as unknown;
    } catch (e) {
      aError.type = REMOTE_PROVIDER_ERROR_TYPE.INVALID_RESPONSE;
      aError.message = `Remote provider returned invalid JSON: ${e instanceof Error ? e.message : String(e)}`;
      return undefined;
    }
  }
}
