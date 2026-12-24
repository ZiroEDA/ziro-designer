// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `GENERATOR_TOOL_PNS_PROXY` (`pcbnew/tools/generator_tool_pns_proxy.{h,cpp}`):
 * a router of its own for the generators, whose interface collects the board
 * changes instead of committing them. The generator puts them in its commit.
 */
import type { BOARD_ITEM } from '../board_item.js';
import type { PAD } from '../pad.js';
import { PnsKind, type PnsItem } from '../router/pns_item.js';
import { PNS_KICAD_IFACE, type PNS_KICAD_IFACE_DEPS } from '../router/pns_kicad_iface.js';
import type { PnsNode } from '../router/pns_node.js';
import type { PnsSolid } from '../router/pns_solid.js';
import { PNS_TOOL_BASE } from '../router/pns_tool_base.js';
import type { BOARD } from '../board.js';

export interface GENERATOR_PNS_CHANGES {
  addedItems: Set<BOARD_ITEM>;
  removedItems: Set<BOARD_ITEM>;
}

const newChanges = (): GENERATOR_PNS_CHANGES => ({
  addedItems: new Set(),
  removedItems: new Set(),
});

export class PNS_KICAD_IFACE_GENERATOR extends PNS_KICAD_IFACE {
  private m_changes: GENERATOR_PNS_CHANGES[] = [newChanges()];

  /** `SetHostTool( aTool )` leaves `m_commit` null. */
  constructor(aBoard: BOARD, aDeps: PNS_KICAD_IFACE_DEPS) {
    super(aBoard, { ...aDeps, commitHost: null });
  }

  override commit(): void {
    this.m_changes.push(newChanges());
  }

  ClearCommits(): void {
    this.m_changes = [newChanges()];
  }

  override addItem(aItem: PnsItem): void {
    const brdItem = this.createBoardItem(aItem);

    if (brdItem) {
      aItem.setParent(brdItem as unknown as Parameters<PnsItem['setParent']>[0]);
      brdItem.ClearFlags();

      this.m_changes[this.m_changes.length - 1]!.addedItems.add(brdItem);
    }
  }

  override updateItem(aItem: PnsItem): void {
    this.modifyBoardItem(aItem);
  }

  override removeItem(aItem: PnsItem): void {
    const parent = aItem.parent() as unknown as BOARD_ITEM | null;

    if (aItem.ofKind(PnsKind.SOLID_T)) {
      this.fpOffset(parent as PAD).p_old = { ...(aItem as PnsSolid).pos() };
      return;
    }

    if (parent) this.m_changes[this.m_changes.length - 1]!.removedItems.add(parent);
  }

  Changes(): GENERATOR_PNS_CHANGES[] {
    return this.m_changes;
  }
}

export abstract class GENERATOR_TOOL_PNS_PROXY extends PNS_TOOL_BASE {
  protected override newInterface(aDeps: PNS_KICAD_IFACE_DEPS): PNS_KICAD_IFACE {
    return new PNS_KICAD_IFACE_GENERATOR(this.board(), aDeps);
  }

  /** The world the last preview synced, and the board it was synced from. */
  private m_previewWorld: { world: PnsNode; board: BOARD; timeStamp: number } | null = null;

  /**
   * `Router()->SyncWorld()`. A preview (no commit) on a board that has not changed since the last
   * one gets that world rewound instead: upstream syncs again for every mouse move, and here
   * that is a third of a second on a large board. Anything committed starts from a fresh sync.
   */
  SyncRouterWorld(aPreview: boolean): void {
    const router = this.Router()!;
    const board = this.board();
    const last = this.m_previewWorld;

    if (
      aPreview &&
      last &&
      last.world === router.world() &&
      last.board === board &&
      last.timeStamp === board.GetTimeStamp() &&
      router.rewindWorld()
    )
      return;

    router.syncWorld();
    if (aPreview) router.world().startJournal();

    this.m_previewWorld = aPreview
      ? { world: router.world(), board, timeStamp: board.GetTimeStamp() }
      : null;
  }

  /** A tool is starting: whatever was synced for the last one is stale. */
  DropPreviewWorld(): void {
    this.m_previewWorld = null;
  }

  ClearRouterChanges(): void {
    (this.GetInterface() as PNS_KICAD_IFACE_GENERATOR).ClearCommits();
  }

  GetRouterChanges(): readonly GENERATOR_PNS_CHANGES[] {
    return (this.GetInterface() as PNS_KICAD_IFACE_GENERATOR).Changes();
  }
}
