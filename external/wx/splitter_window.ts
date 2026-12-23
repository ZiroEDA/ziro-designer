// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from wxWidgets (wxWindows Library Licence).
/**
 * `wxSplitterWindow` (wx/generic/splitter.h), the model half: where the sash is, and what moves it.
 * splitter.tsx's `SplitterWindowView` draws it and reports the size it is given.
 */
export class wxSplitterWindow {
  private m_sashPosition = 0;
  private m_requestedSashPosition: number | null;
  private m_sashGravity = 0;
  private m_minimumPaneSize = 0;
  private m_size = 0;
  private readonly m_shown: [boolean, boolean] = [true, true];
  private m_onChange: (() => void) | null = null;

  /**
   * `SplitVertically( window1, window2, sashPosition )` (side by side) or `SplitHorizontally`
   * (stacked): a position of 0 is the middle, a negative one counts from the far side.
   */
  constructor(
    readonly m_split: 'vertical' | 'horizontal',
    aSashPosition: number,
  ) {
    this.m_requestedSashPosition = aSashPosition;
  }

  SetChangeListener(aListener: (() => void) | null): void {
    this.m_onChange = aListener;
  }

  SetSashGravity(aGravity: number): void {
    this.m_sashGravity = aGravity;
  }

  SetMinimumPaneSize(aSize: number): void {
    this.m_minimumPaneSize = aSize;
  }

  GetSashPosition(): number {
    return this.m_requestedSashPosition ?? this.m_sashPosition;
  }

  /** A position set before the window has a size waits for one, as wx's requested position does. */
  SetSashPosition(aPosition: number): void {
    if (this.m_size === 0) this.m_requestedSashPosition = aPosition;
    else this.m_sashPosition = this.convert(aPosition);

    this.m_onChange?.();
  }

  /** `GetWindow1()->Show()`, `GetWindow2()->Show()`: the other window has the splitter alone. */
  ShowWindow(aWindow: 1 | 2, aShow: boolean): void {
    this.m_shown[aWindow - 1] = aShow;
    this.m_onChange?.();
  }

  IsWindowShown(aWindow: 1 | 2): boolean {
    return this.m_shown[aWindow - 1]!;
  }

  /** Whether `OnSize` has come: until then there is nothing to lay the panes out in. */
  HasSize(): boolean {
    return this.m_size > 0;
  }

  /** `OnSize`: a window that grows gives its first pane the gravity's share. */
  OnSize(aSize: number): void {
    if (aSize <= 0 || aSize === this.m_size) return;

    const old = this.m_size;

    this.m_size = aSize;

    if (this.m_requestedSashPosition !== null) {
      this.m_sashPosition = this.convert(this.m_requestedSashPosition);
      this.m_requestedSashPosition = null;
    } else {
      this.m_sashPosition = this.adjust(
        this.m_sashPosition + Math.trunc((aSize - old) * this.m_sashGravity),
      );
    }

    this.m_onChange?.();
  }

  /** `ConvertSashPosition` */
  private convert(aPosition: number): number {
    if (aPosition > 0) return this.adjust(aPosition);

    return this.adjust(aPosition < 0 ? this.m_size + aPosition : Math.trunc(this.m_size / 2));
  }

  /** `AdjustSashPosition`: neither pane below the minimum, the first one last. */
  private adjust(aPosition: number): number {
    return Math.max(
      Math.min(aPosition, this.m_size - this.m_minimumPaneSize),
      this.m_minimumPaneSize,
    );
  }
}
