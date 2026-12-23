// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from wxWidgets (wxWindows Library Licence).
/**
 * `wxPropertyGridManager` with its one page and grid (wx/propgrid/), the model half: categories and
 * properties in rows, the selected one with its editor, and columns past the value. The view is
 * propgrid_ui.tsx.
 */

/** What edits a property's value (`wxPGEditor`). */
export type PG_EDITOR = 'text' | 'choice' | 'checkbox' | null;

/** The columns wxPropertyGrid itself fills: the label, the value, and `wxPG_ATTR_UNITS`. */
const LABEL = 0;
const VALUE = 1;
const UNITS = 2;

export abstract class wxPGProperty {
  private readonly m_cells = new Map<number, string>();
  private m_units = '';
  /** `wxPG_PROP_HIDDEN`, `wxPG_PROP_COLLAPSED`. */
  m_hidden = false;
  m_expanded = true;
  m_parent: wxPGProperty | null = null;
  readonly m_children: wxPGProperty[] = [];

  constructor(
    private readonly m_label: string,
    private readonly m_name: string,
  ) {}

  abstract GetEditor(): PG_EDITOR;
  abstract GetValueAsString(): string;
  /** The value from its text (`StringToValue`, `IntToValue`, or a checkbox's '1' and '0'). */
  abstract SetValueFromString(aText: string): void;

  IsCategory(): boolean {
    return false;
  }

  GetLabel(): string {
    return this.m_label;
  }

  GetName(): string {
    return this.m_name;
  }

  /** `SetAttribute( wxPG_ATTR_UNITS, aUnits )`. */
  SetUnits(aUnits: string): void {
    this.m_units = aUnits;
  }

  SetCell(aColumn: number, aText: string): void {
    this.m_cells.set(aColumn, aText);
  }

  /** `GetDisplayInfo( aColumn, … )`'s text. */
  GetCellText(aColumn: number): string {
    const cell = this.m_cells.get(aColumn);

    if (cell !== undefined) return cell;
    if (aColumn === LABEL) return this.m_label;
    if (aColumn === VALUE) return this.GetValueAsString();

    return aColumn === UNITS ? this.m_units : '';
  }

  /** `GetChoices()`' labels, for a choice editor. */
  GetChoices(): readonly string[] {
    return [];
  }

  /** The editor takes the focus (`OnEvent( wxEVT_SET_FOCUS )`): the text it starts with. */
  OnEditorFocus(): string {
    return this.GetValueAsString();
  }

  /** The editor loses it (`OnEvent( wxEVT_KILL_FOCUS )`), its text already taken. */
  OnEditorKillFocus(): void {}
}

/** `wxPropertyCategory`: a caption its properties hang under. */
export class wxPropertyCategory extends wxPGProperty {
  constructor(aLabel: string) {
    super(aLabel, aLabel);
  }

  override IsCategory(): boolean {
    return true;
  }

  GetEditor(): PG_EDITOR {
    return null;
  }

  GetValueAsString(): string {
    return '';
  }

  SetValueFromString(): void {}
}

/** `wxStringProperty`. */
export class wxStringProperty extends wxPGProperty {
  protected m_value = '';

  GetEditor(): PG_EDITOR {
    return 'text';
  }

  GetValueAsString(): string {
    return this.m_value;
  }

  SetValueFromString(aText: string): void {
    this.m_value = aText;
  }
}

/** `wxBoolProperty` with `wxPG_BOOL_USE_CHECKBOX`. */
export class wxBoolProperty extends wxPGProperty {
  private m_value = false;

  GetEditor(): PG_EDITOR {
    return 'checkbox';
  }

  GetBool(): boolean {
    return this.m_value;
  }

  SetValue(aValue: boolean): void {
    this.m_value = aValue;
    this.OnSetValue();
  }

  GetValueAsString(): string {
    return this.m_value ? 'True' : 'False';
  }

  SetValueFromString(aText: string): void {
    this.SetValue(aText === '1' || aText.toLowerCase() === 'true');
  }

  protected OnSetValue(): void {}
}

/** `wxEnumProperty`: one of its choices, or none (-1). */
export class wxEnumProperty extends wxPGProperty {
  protected m_selection = -1;

  constructor(
    aLabel: string,
    aName: string,
    protected readonly m_choices: readonly string[],
  ) {
    super(aLabel, aName);
  }

  GetEditor(): PG_EDITOR {
    return 'choice';
  }

  override GetChoices(): readonly string[] {
    return this.m_choices;
  }

  GetValueAsString(): string {
    return this.m_choices[this.m_selection] ?? '';
  }

  SetValueFromString(aText: string): void {
    this.m_selection = this.m_choices.indexOf(aText);
  }

  /** `IntToValue( … )`: the user picked \a aNumber. */
  IntToValue(aNumber: number): void {
    this.m_selection = aNumber;
  }
}

export class wxPropertyGridManager {
  private m_root: wxPGProperty[] = [];
  private m_titles: string[] = [];
  private m_columnCount = 2;
  private m_selected: wxPGProperty | null = null;
  /** The text in the editor control; null when the selected property has no text editor. */
  private m_editorText: string | null = null;
  private m_onChange: (() => void) | null = null;
  private m_onSelected: (() => void) | null = null;

  SetChangeListener(aListener: (() => void) | null): void {
    this.m_onChange = aListener;
  }

  /** `Bind( wxEVT_PG_SELECTED, … )`. */
  BindSelected(aHandler: () => void): void {
    this.m_onSelected = aHandler;
  }

  // ---- columns -------------------------------------------------------------------------------

  SetColumnCount(aCount: number): void {
    this.m_columnCount = aCount;
  }

  GetColumnCount(): number {
    return this.m_columnCount;
  }

  SetColumnTitle(aColumn: number, aTitle: string): void {
    this.m_titles[aColumn] = aTitle;
  }

  /** The header's text over \a aColumn; '' for one that was given none. */
  GetColumnTitle(aColumn: number): string {
    return this.m_titles[aColumn] ?? '';
  }

  // ---- properties ----------------------------------------------------------------------------

  Clear(): void {
    this.m_root = [];
    this.m_selected = null;
    this.m_editorText = null;
    this.Refresh();
  }

  Append<T extends wxPGProperty>(aProperty: T): T {
    this.m_root.push(aProperty);
    this.Refresh();
    return aProperty;
  }

  /** `Insert( aBefore, aProperty )`, ahead of a property at the root. */
  Insert(aBefore: wxPGProperty, aProperty: wxPGProperty): void {
    this.m_root.splice(this.m_root.indexOf(aBefore), 0, aProperty);
    this.Refresh();
  }

  AppendIn(aCategory: string, aProperty: wxPGProperty): void {
    const category = this.category(aCategory);

    aProperty.m_parent = category;
    category.m_children.push(aProperty);
    this.Refresh();
  }

  HideProperty(aCategory: string, aHide = true): void {
    this.category(aCategory).m_hidden = aHide;
    this.Refresh();
  }

  CollapseAll(): void {
    for (const property of this.m_root) if (property.IsCategory()) this.Collapse(property);
  }

  Collapse(aProperty: wxPGProperty): void {
    if (this.m_selected?.m_parent === aProperty) this.SelectProperty(null);

    aProperty.m_expanded = false;
    this.Refresh();
  }

  Expand(aProperty: wxPGProperty | string): void {
    const property = typeof aProperty === 'string' ? this.category(aProperty) : aProperty;

    property.m_expanded = true;
    this.Refresh();
  }

  /** `GetIterator()`: every property, categories included. */
  Properties(): wxPGProperty[] {
    return this.m_root.flatMap((property) => [property, ...property.m_children]);
  }

  /** `GetIterator( wxPG_ITERATE_VISIBLE )`: the rows. */
  VisibleRows(): wxPGProperty[] {
    return this.m_root
      .filter((property) => !property.m_hidden)
      .flatMap((property) => [property, ...(property.m_expanded ? property.m_children : [])]);
  }

  // ---- selection and editor ------------------------------------------------------------------

  GetSelection(): wxPGProperty | null {
    return this.m_selected;
  }

  /** `SelectProperty( aProperty, wxPG_SEL_FOCUS )`: what the old row's editor holds is taken first. */
  SelectProperty(aProperty: wxPGProperty | null): void {
    if (aProperty === this.m_selected) return;

    this.CommitChangesFromEditor();
    this.m_selected?.OnEditorKillFocus();
    this.m_selected = aProperty;
    this.m_editorText = aProperty?.GetEditor() === 'text' ? aProperty.OnEditorFocus() : null;
    this.Refresh();

    if (aProperty) this.m_onSelected?.();
  }

  /** The row \a aDelta below the selected one (`WXK_UP` and `WXK_DOWN`). */
  Navigate(aDelta: 1 | -1): void {
    const rows = this.VisibleRows();
    const next = rows[(this.m_selected ? rows.indexOf(this.m_selected) : -1) + aDelta];

    if (next) this.SelectProperty(next);
    else this.CommitChangesFromEditor();
  }

  GetEditorText(): string | null {
    return this.m_editorText;
  }

  SetEditorText(aText: string): void {
    this.m_editorText = aText;
    this.Refresh();
  }

  /** `wxPG_ACTION_CANCEL_EDIT`: the editor's text is dropped. */
  CancelEdit(): void {
    this.m_editorText = null;
    this.m_selected = null;
    this.Refresh();
  }

  /** The text of the open editor into its property; only one the user changed is written. */
  CommitChangesFromEditor(): boolean {
    const property = this.m_selected;

    if (property && this.m_editorText !== null) {
      if (this.m_editorText !== property.GetValueAsString()) {
        property.SetValueFromString(this.m_editorText);
        this.m_editorText = property.GetValueAsString();
      }

      this.Refresh();
    }

    return true;
  }

  Refresh(): void {
    this.m_onChange?.();
  }

  private category(aName: string): wxPGProperty {
    const category = this.m_root.find((p) => p.IsCategory() && p.GetName() === aName);

    if (!category) throw new RangeError(`wxPropertyGrid: no category ${aName}`);

    return category;
  }
}
