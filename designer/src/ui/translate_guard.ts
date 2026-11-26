// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * Not KiCad's: the page survives the browser translating it.
 *
 * Chrome's built-in translation swaps each text node it translates for `<font>` wrappers. React
 * still holds the original node as a child of the element it rendered, so its next
 * `removeChild( node )` or `insertBefore( x, node )` finds that node gone or moved inside a
 * wrapper and throws NotFoundError, and the update never lands (facebook/react#11538). Sentry
 * JAVASCRIPT-REACT-G and -26: some 60 events, every one from somebody reading the UI in Thai
 * through the translator, the `font > font` in each breadcrumb.
 *
 * The two calls are made to do what they would have done had the translator not moved the
 * node: a child that is no longer this node's goes from wherever it now is, if anywhere; and an
 * insert before a node the translator wrapped goes before the wrapper that is this node's
 * child, or at the end when there is none. Every other call is the browser's own.
 */

let s_installed = false;

/** Install the guard on `Node.prototype`, once. */
export function installTranslateGuard(): void {
  if (s_installed || typeof Node !== 'function') return;
  s_installed = true;

  const removeChild = Node.prototype.removeChild;
  Node.prototype.removeChild = function guardedRemoveChild<T extends Node>(
    this: Node,
    aChild: T,
  ): T {
    if (aChild.parentNode === this) return removeChild.call(this, aChild) as T;
    // Translated away: gone already, or moved inside a wrapper.
    if (aChild.parentNode) removeChild.call(aChild.parentNode, aChild);
    return aChild;
  };

  const insertBefore = Node.prototype.insertBefore;
  Node.prototype.insertBefore = function guardedInsertBefore<T extends Node>(
    this: Node,
    aNode: T,
    aReference: Node | null,
  ): T {
    let ref = aReference;
    // The reference's ancestor that is this node's child: the translator's wrapper.
    while (ref && ref.parentNode !== this) ref = ref.parentNode;
    return insertBefore.call(this, aNode, ref) as T;
  };
}
