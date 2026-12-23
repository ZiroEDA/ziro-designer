// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/** The Worker ngspice runs in: an NGSPICE_ENGINE (ngspice_engine.ts) and its messages. */
import { NGSPICE_ENGINE, type NGSPICE_REQUEST } from './ngspice_engine.js';

const scope = self as unknown as {
  postMessage(aMessage: unknown, aTransfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<NGSPICE_REQUEST>) => void) | null;
};

// A message to itself comes after those already sent; setTimeout would add 4 ms to every slice.
const channel = new MessageChannel();
let deferred: (() => void) | null = null;

channel.port1.onmessage = (): void => deferred?.();

const engine = new NGSPICE_ENGINE(
  (message, transfer) => scope.postMessage(message, transfer),
  (what) => {
    deferred = what;
    channel.port2.postMessage(null);
  },
);

scope.onmessage = (e): void => engine.Ask(e.data);
