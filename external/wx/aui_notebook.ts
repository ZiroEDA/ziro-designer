// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * `wxAuiNotebook`, the model half: pages, their tab text and the selection.
 * wxWidgets, not KiCad code; only what the library-table panels call. A view
 * draws the tabs and the selected page, and redraws when a refresh listener fires.
 */
export class wxAuiNotebook<PAGE> {
  private m_pages: { page: PAGE; text: string }[] = [];
  private m_selection = -1;
  private readonly m_refresh = new Set<() => void>();

  /** `AddPage( page, caption, select )`; the first page is selected regardless. */
  AddPage(aPage: PAGE, aCaption: string, aSelect = false): boolean {
    this.m_pages.push({ page: aPage, text: aCaption });

    if (aSelect || this.m_selection < 0) this.m_selection = this.m_pages.length - 1;

    this.Refresh();
    return true;
  }

  /** A tab dragged to the place of another (`wxAuiTabContainer::MovePage`): the selection goes along. */
  MovePage(aPage: number, aTo: number): void {
    const [page] = aPage === aTo ? [] : this.m_pages.splice(aPage, 1);

    if (!page) return;

    const selected = this.m_selection === aPage ? page : null;
    const rest = this.m_selection - (this.m_selection > aPage ? 1 : 0);

    this.m_pages.splice(aTo, 0, page);
    this.m_selection = selected ? aTo : rest + (rest >= aTo ? 1 : 0);
    this.Refresh();
  }

  /**
   * `DeletePage( page )`. The selected page going, `RemovePage` keeps the same tab index - the
   * page that slid into it - or the last one when it was the last.
   */
  DeletePage(aPage: number): boolean {
    if (aPage < 0 || aPage >= this.m_pages.length) return false;

    this.m_pages.splice(aPage, 1);

    if (this.m_selection > aPage) this.m_selection -= 1;
    else if (this.m_selection === aPage)
      this.m_selection = Math.min(aPage, this.m_pages.length - 1);

    this.Refresh();
    return true;
  }

  DeleteAllPages(): boolean {
    this.m_pages = [];
    this.m_selection = -1;
    this.Refresh();
    return true;
  }

  /** `GetCurrentPage()`: null when there is no page. */
  GetCurrentPage(): PAGE | null {
    return this.m_pages[this.m_selection]?.page ?? null;
  }

  GetPageCount(): number {
    return this.m_pages.length;
  }

  GetPage(aPage: number): PAGE {
    const entry = this.m_pages[aPage];

    if (!entry) throw new RangeError(`wxAuiNotebook: no page ${aPage}`);

    return entry.page;
  }

  /** `GetPageIndex( page )`: wxNOT_FOUND (-1) when it is not a page here. */
  GetPageIndex(aPage: PAGE): number {
    return this.m_pages.findIndex((p) => p.page === aPage);
  }

  GetPageText(aPage: number): string {
    return this.m_pages[aPage]?.text ?? '';
  }

  SetPageText(aPage: number, aText: string): boolean {
    const entry = this.m_pages[aPage];

    if (!entry) return false;

    entry.text = aText;
    this.Refresh();
    return true;
  }

  GetSelection(): number {
    return this.m_selection;
  }

  /** `SetSelection`; the page-changing events are the view's to send. */
  SetSelection(aPage: number): number {
    const old = this.m_selection;

    if (aPage >= 0 && aPage < this.m_pages.length) this.m_selection = aPage;

    this.Refresh();
    return old;
  }

  ChangeSelection(aPage: number): number {
    return this.SetSelection(aPage);
  }

  /** A view's redraw, called on every change; returns its removal. */
  AddRefreshListener(aListener: () => void): () => void {
    this.m_refresh.add(aListener);
    return () => this.m_refresh.delete(aListener);
  }

  Refresh(): void {
    for (const listener of this.m_refresh) listener();
  }
}
