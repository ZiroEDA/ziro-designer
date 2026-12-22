// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * [ours] `bridge.html`'s entry: the auth layer and the store, with no editor and nothing drawn,
 * answering the account workspace (see `protocol.ts` for why it exists).
 *
 * Deliberately not `main.tsx`. That entry installs the editors' globals - the frame presenters,
 * the GAL, the outline fonts, the language - none of which a list of projects needs, and a hidden
 * frame that loaded them would cost every workspace visit the editor's start-up.
 */
import { StrictMode, useEffect, useRef, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { AuthProvider, useAuth } from '../auth/AuthProvider.js';
import { profilePhotoUrl } from '../auth/profile.js';
import { authEnabled } from '../auth/supabaseClient.js';
import { setCloudBackend } from '../cloud/cloudStore.js';
import { supabaseBackend } from '../cloud/supabaseBackend.js';
import { handleRequest } from './handlers.js';
import {
  BRIDGE_PROTOCOL,
  type BridgeEvent,
  type BridgeReply,
  type BridgeSession,
  originAllowed,
  parseEnvelope,
  parseOrigins,
} from './protocol.js';

/** Who may ask. Production is the one workspace origin; the dev server also admits loopback. */
const ALLOWED = parseOrigins(
  import.meta.env.VITE_WORKSPACE_ORIGINS ?? 'https://workspace.ziroeda.com',
);
const LOOPBACK = import.meta.env.DEV;

/** The page that framed this one, if the browser says and it may be spoken to. */
function parentOrigin(): string | null {
  if (window.parent === window) return null;
  const ancestors = window.location.ancestorOrigins;
  let origin = ancestors && ancestors.length > 0 ? ancestors[0]! : '';
  if (!origin && document.referrer) {
    try {
      origin = new URL(document.referrer).origin;
    } catch {
      origin = '';
    }
  }
  return origin && originAllowed(origin, ALLOWED, LOOPBACK) ? origin : null;
}

function BridgeHost(): JSX.Element | null {
  const { session, loading, keyState, signOut } = useAuth();
  const current: BridgeSession = {
    signedIn: !!session,
    keyState,
    user: session
      ? {
          id: session.user.id,
          email: session.user.email ?? '',
          photo: profilePhotoUrl(session.user.user_metadata),
          createdAt: session.user.created_at ?? null,
        }
      : null,
  };
  const settled = !loading && keyState !== 'loading';
  const sessionRef = useRef(current);
  sessionRef.current = current;
  const signOutRef = useRef(signOut);
  signOutRef.current = signOut;

  // A request that arrives before the session has resolved waits for it: answering "signed
  // out" to the first question of every visit would flash the workspace's sign-in screen.
  const waiters = useRef<(() => void)[]>([]);
  const settledRef = useRef(settled);
  settledRef.current = settled;
  useEffect(() => {
    if (!settled) return;
    for (const w of waiters.current.splice(0)) w();
  }, [settled]);

  useEffect(() => {
    const whenSettled = (): Promise<void> =>
      settledRef.current ? Promise.resolve() : new Promise((r) => waiters.current.push(r));
    const ctx = {
      session: () => sessionRef.current,
      signOut: () => signOutRef.current('local'),
    };
    const onMessage = (e: MessageEvent): void => {
      if (!originAllowed(e.origin, ALLOWED, LOOPBACK)) return;
      if (e.source !== window.parent) return;
      const env = parseEnvelope(e.data);
      if (!env) return;
      const reply = (r: BridgeReply): void => window.parent.postMessage(r, e.origin);
      void whenSettled()
        .then(() => handleRequest(ctx, env.request))
        .then(
          (value) => reply({ zw: BRIDGE_PROTOCOL, id: env.id, ok: true, value: value ?? null }),
          (err: unknown) =>
            reply({
              zw: BRIDGE_PROTOCOL,
              id: env.id,
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            }),
        );
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Tell the workspace when the session settles and whenever it changes: a sign-in in another
  // tab reaches this frame through the shared storage, and the workspace should not need a
  // reload to see it.
  const said = useRef<string>('');
  const key = JSON.stringify(current);
  useEffect(() => {
    if (!settled) return;
    const to = parentOrigin();
    if (!to) return;
    const event: BridgeEvent = {
      zw: BRIDGE_PROTOCOL,
      event: said.current === '' ? 'ready' : 'session',
      value: sessionRef.current,
    };
    if (said.current === key) return;
    said.current = key;
    window.parent.postMessage(event, to);
  }, [settled, key]);

  return null;
}

if (authEnabled) setCloudBackend(supabaseBackend());

const root = document.getElementById('root');
if (root)
  createRoot(root).render(
    <StrictMode>
      <AuthProvider>
        <BridgeHost />
      </AuthProvider>
    </StrictMode>,
  );
