// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `GENERATOR_TOOL` (`pcbnew/tools/generator_tool.{h,cpp}`): runs the
 * generators (the tuning patterns) on the live BOARD - the regenerate commands
 * and the edit hooks the move tool and the point editor call.
 *
 * Not here: `ShowGeneratorsManager`. Its only entry is the Tools menu's block
 * under `ADVANCED_CFG::m_EnableGenerators`, which is false in a release build.
 */
import { CHANGE_TYPE, type COMMIT } from '@ziroeda/common/commit.js';
import type { EDA_ITEM } from '@ziroeda/common/eda_item.js';
import { PROPERTY_MANAGER } from '@ziroeda/common/properties/property_mgr.js';
import type { SELECTION } from '@ziroeda/common/tool/selection.js';
import { SELECTION_CONDITIONS } from '@ziroeda/common/tool/selection_conditions.js';
import type { TOOL_EVENT } from '@ziroeda/common/tool/tool_event.js';
import { SYNC_HANDLER, type TOOL_INTERACTIVE } from '@ziroeda/common/tool/tool_interactive.js';
import { KICAD_T } from '@ziroeda/core/typeinfo.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import { APPEND_UNDO, BOARD_COMMIT } from '../board_commit.js';
import { BOARD_ITEM } from '../board_item.js';
import type { PCB_BASE_EDIT_FRAME } from '../pcb_base_edit_frame.js';
import { PCB_GENERATOR } from '../pcb_generator.js';
import { GENERATOR_TOOL_PNS_PROXY } from './generator_tool_pns_proxy.js';
import { PCB_ACTIONS } from './pcb_actions.js';
import type { PCB_SELECTION_TOOL } from './pcb_selection_tool.js';

export class GENERATOR_TOOL extends GENERATOR_TOOL_PNS_PROXY {
  constructor() {
    super('pcbnew.Generators');

    const propMgr = PROPERTY_MANAGER.Instance();

    // The manager outlives this frame (upstream it dies with the process), so a
    // closed window's tool must not keep answering.
    propMgr.UnregisterListeners(BOARD_ITEM);
    propMgr.UnregisterListeners(PCB_GENERATOR);

    // Special case: propagate lock from generated items to parent generator
    propMgr.RegisterListener(BOARD_ITEM, (aItem, aProperty, aCommit) => {
      if (!(aItem instanceof BOARD_ITEM) || aProperty.Name() !== 'Locked') return;

      const generator = aItem.GetParentGroup();
      const commit = aCommit as COMMIT;

      if (generator instanceof PCB_GENERATOR) {
        if (commit.GetStatus(generator) !== CHANGE_TYPE.CHT_MODIFY) commit.Modify(generator);

        // Must set generator to unlocked first or item->IsLocked() will just
        // return the parent's locked state.
        generator.SetLocked(false);
        generator.SetLocked(aItem.IsLocked());
      }
    });

    // Special case: regenerate generators when their properties change
    propMgr.RegisterListener(PCB_GENERATOR, (aItem, _aProperty, aCommit) => {
      if (aItem instanceof PCB_GENERATOR) this.regenerate(aItem, aCommit as BOARD_COMMIT);
    });
  }

  private regenerate(aGenerator: PCB_GENERATOR, aCommit: BOARD_COMMIT): void {
    aGenerator.EditStart(this, this.board(), aCommit);
    aGenerator.Update(this, this.board(), aCommit);
    aGenerator.EditFinish(this, this.board(), aCommit);
  }

  private refreshCanvas(): void {
    this.frame<PCB_BASE_EDIT_FRAME>().GetCanvas()?.Refresh();
  }

  override Init(): boolean {
    const tuningPatternCondition = (aSel: SELECTION): boolean => {
      for (const item of aSel.GetItems()) {
        if (item instanceof PCB_GENERATOR && item.GetGeneratorType() === 'tuning_pattern')
          return true;
      }

      return false;
    };

    // Add the generator control menus to relevant other tools
    const selTool = this.m_toolMgr!.FindTool(
      'common.InteractiveSelection',
    ) as TOOL_INTERACTIVE | null;

    selTool
      ?.GetToolMenu()
      .GetMenu()
      .AddItem(PCB_ACTIONS.regenerateAllTuning, tuningPatternCondition, 100);

    const routerTool = this.m_toolMgr!.FindTool(
      'pcbnew.InteractiveRouter',
    ) as TOOL_INTERACTIVE | null;

    routerTool
      ?.GetToolMenu()
      .GetMenu()
      .AddItem(PCB_ACTIONS.regenerateAllTuning, SELECTION_CONDITIONS.ShowAlways, 100);

    return true;
  }

  RegenerateAllOfType(aEvent: TOOL_EVENT): number {
    const generatorType = aEvent.Parameter<string>();
    const commit = new BOARD_COMMIT(this);
    let commitMsg = '';
    let commitFlags = 0;

    if (generatorType === '*') commitMsg = _('Regenerate All');

    for (const generator of [...this.board().Generators()]) {
      if (generatorType === '*' || generator.GetGeneratorType() === generatorType) {
        if (commitMsg === '') commitMsg = wxFormat(_('Update %s'), generator.GetPluralName());

        this.regenerate(generator, commit);

        commit.Push(commitMsg, commitFlags);
        commitFlags |= APPEND_UNDO;
      }
    }

    this.refreshCanvas();
    return 0;
  }

  /** `BOARD_COMMIT commit( frame )` for a generator, whose own module a worker loads. */
  NewCommit(): BOARD_COMMIT {
    return new BOARD_COMMIT(this);
  }

  RegenerateSelected(_aEvent: TOOL_EVENT): number {
    const commit = new BOARD_COMMIT(this);
    let commitFlags = 0;

    const selTool = this.m_toolMgr!.FindTool(
      'common.InteractiveSelection',
    ) as unknown as PCB_SELECTION_TOOL;

    const sel = selTool.RequestSelection((_aPt, aCollector) => {
      // Iterate from the back so we don't have to worry about removals.
      for (let i = aCollector.GetCount() - 1; i >= 0; --i) {
        if (aCollector.At(i)!.Type() !== KICAD_T.PCB_GENERATOR_T) aCollector.Remove(i);
      }
    });

    const generators = [...sel.GetItems()].filter(
      (item: EDA_ITEM): item is PCB_GENERATOR => item instanceof PCB_GENERATOR,
    );

    for (const gen of generators) {
      this.regenerate(gen, commit);

      commit.Push(_('Regenerate Selected'), commitFlags);
      commitFlags |= APPEND_UNDO;
    }

    this.refreshCanvas();
    return 0;
  }

  GenEditAction(aEvent: TOOL_EVENT): number {
    const commit = aEvent.Commit() as BOARD_COMMIT | null;

    if (!commit) return 0;

    const gen = aEvent.Parameter<PCB_GENERATOR>();
    const board = this.board();

    if (aEvent.IsAction(PCB_ACTIONS.genStartEdit)) gen.EditStart(this, board, commit);
    else if (aEvent.IsAction(PCB_ACTIONS.genUpdateEdit)) gen.Update(this, board, commit);
    else if (aEvent.IsAction(PCB_ACTIONS.genFinishEdit)) gen.EditFinish(this, board, commit);
    else if (aEvent.IsAction(PCB_ACTIONS.genCancelEdit)) gen.EditCancel(this, board, commit);
    else if (aEvent.IsAction(PCB_ACTIONS.genRemove)) gen.Remove(this, board, commit);

    return 0;
  }

  protected override setTransitions(): void {
    const S = SYNC_HANDLER;

    this.Go(S(this.RegenerateAllOfType), PCB_ACTIONS.regenerateAllTuning.MakeEvent());
    this.Go(S(this.RegenerateAllOfType), PCB_ACTIONS.regenerateAll.MakeEvent());
    this.Go(S(this.RegenerateSelected), PCB_ACTIONS.regenerateSelected.MakeEvent());

    this.Go(S(this.GenEditAction), PCB_ACTIONS.genStartEdit.MakeEvent());
    this.Go(S(this.GenEditAction), PCB_ACTIONS.genUpdateEdit.MakeEvent());
    this.Go(S(this.GenEditAction), PCB_ACTIONS.genFinishEdit.MakeEvent());
    this.Go(S(this.GenEditAction), PCB_ACTIONS.genCancelEdit.MakeEvent());
    this.Go(S(this.GenEditAction), PCB_ACTIONS.genRemove.MakeEvent());
  }
}
