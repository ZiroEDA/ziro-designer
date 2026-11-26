// @vitest-environment happy-dom
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The page survives the browser translating it (designer/src/ui/translate_guard.ts): Chrome's
 * translator swaps React's text nodes for `<font>` wrappers, and React's next update of them
 * threw NotFoundError (Sentry JAVASCRIPT-REACT-G / -26, every event from a translated page).
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { installTranslateGuard } from '@ziroeda/designer/src/ui/translate_guard.js';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  installTranslateGuard();
});

const hosts: HTMLElement[] = [];
afterEach(() => {
  for (const h of hosts.splice(0)) h.remove();
});

/** What Chrome's translator does to a text node: `<font><font>translated</font></font>`. */
function translate(aText: Text, aTo: string): HTMLElement {
  const outer = document.createElement('font');
  const inner = document.createElement('font');
  inner.textContent = aTo;
  outer.appendChild(inner);
  aText.parentNode!.replaceChild(outer, aText);
  return outer;
}

function textNodes(aRoot: Node): Text[] {
  const out: Text[] = [];
  const walk = (n: Node): void => {
    if (n.nodeType === Node.TEXT_NODE) out.push(n as Text);
    for (const c of n.childNodes) walk(c);
  };
  walk(aRoot);
  return out;
}

function Label({ busy, name }: { busy: boolean; name: string }) {
  // A conditional text node beside a static one: the shape React removes and inserts around.
  return (
    <span className="lbl">
      {busy ? 'Loading ' : null}
      {name}
      {busy ? null : ' ready'}
    </span>
  );
}

describe('a translated page', () => {
  it('React removes and inserts text the translator wrapped, without throwing', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    hosts.push(host);
    const root = createRoot(host);

    act(() => root.render(<Label busy name="Board" />));
    for (const t of textNodes(host)) translate(t, `[th]${t.data}`);

    // 'Loading ' goes (removeChild of a node the translator replaced) and ' ready' comes
    // (insertBefore / appendChild beside wrapped siblings).
    expect(() => act(() => root.render(<Label busy={false} name="Board" />))).not.toThrow();
    expect(() => act(() => root.render(<Label busy name="Board" />))).not.toThrow();
    expect(() => act(() => root.unmount())).not.toThrow();
  });

  it('removes a child moved inside a wrapper from where it now is', () => {
    const parent = document.createElement('p');
    const text = document.createTextNode('x');
    parent.appendChild(text);
    const font = document.createElement('font');
    parent.replaceChild(font, text);
    font.appendChild(text);

    expect(parent.removeChild(text)).toBe(text);
    expect(text.parentNode).toBeNull();
    expect(font.childNodes.length).toBe(0);
  });

  it('inserts before the wrapper that holds the reference, or at the end without one', () => {
    const parent = document.createElement('p');
    const a = document.createTextNode('a');
    const b = document.createTextNode('b');
    parent.append(a, b);
    const wrapper = translate(b, 'B');
    const inner = wrapper.firstChild!;

    const n = document.createTextNode('n');
    parent.insertBefore(n, inner);
    expect([...parent.childNodes]).toEqual([a, n, wrapper]);

    const m = document.createTextNode('m');
    parent.insertBefore(m, document.createTextNode('elsewhere'));
    expect(parent.lastChild).toBe(m);
  });

  it("leaves the browser's own behaviour alone for a node's real children", () => {
    const parent = document.createElement('p');
    const a = document.createTextNode('a');
    const b = document.createTextNode('b');
    parent.append(a, b);
    const n = document.createTextNode('n');
    parent.insertBefore(n, b);
    expect([...parent.childNodes]).toEqual([a, n, b]);
    expect(parent.removeChild(a)).toBe(a);
    expect([...parent.childNodes]).toEqual([n, b]);
  });
});
