// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The footprint libraries a DRC job checks the board against, carried across
 * the thread boundary.
 *
 * `DRC_TEST_PROVIDER_LIBRARY_PARITY::Run` asks
 * `PROJECT_PCB::FootprintLibAdapter( project )` directly - upstream it is the
 * same process. The DRC worker has no library store: the program's store
 * lives in the window, reads the project's `fp-lib-table` and fetches a hosted
 * `.kicad_mod` the first time it is asked. So the window asks the store every
 * question the provider will ask, for the libraries and footprints this board
 * names, and the answers cross as plain data, as the board itself does
 * (`drc_job.ts`: "the request is the load, not the board").
 *
 * Without it the worker's board had no adapter, the provider took its "No
 * project loaded" exit, and `lib_footprint_issues` / `lib_footprint_mismatch`
 * never appeared where KiCad's DRC shows them.
 *
 * Browser-only: no KiCad file.
 */
import type { BOARD } from '../board.js';
import {
  FootprintFromLibraryText,
  type FOOTPRINT_LIBRARY_ADAPTER,
  type LIBRARY_TABLE_ROW,
} from '../footprint_library_adapter.js';
import type { FOOTPRINT } from '../footprint.js';

/** What the provider asks of one library nickname the board names, answered in the window. */
export interface DRC_JOB_FOOTPRINT_LIBRARY {
  nickname: string;
  /** `GetRow( nickname )`; null when no table lists it. */
  row: { uri: string; type: string; enabled: boolean } | null;
  /** `HasLibrary( nickname, true )`. */
  hasEnabled: boolean;
  /** `IsLibraryLoaded( nickname )`. */
  loaded: boolean;
  /** `GetFullURI( row, true )`. */
  fullUri: string;
  /** Each footprint the board takes from this library: its file text, null when there is none. */
  footprints: { name: string; text: string | null }[];
}

/**
 * The window's library store, as the snapshot reads it: the adapter's questions, and a
 * footprint's file text fetched when it is not resident yet (`FOOTPRINT_LIBRARY_STORE`).
 */
export type DRC_JOB_LIBRARY_SOURCE = Pick<
  FOOTPRINT_LIBRARY_ADAPTER,
  'GetRow' | 'HasLibrary' | 'IsLibraryLoaded' | 'GetFullURI'
> & {
  FootprintText(aNickname: string, aName: string): Promise<string | null>;
  GetLibraryNames(): string[];
};

/**
 * The provider's questions, asked of \a aSource for every footprint of \a aBoard, in its own
 * order: no row, not enabled, not loaded, and only then the footprint itself.
 *
 * Null when the source lists no library at all: that is a store whose hosted index never
 * arrived (offline), and reporting every footprint's library as missing would be the network's
 * failure, not the design's. The provider then skips, as it does upstream with no project.
 */
export async function SnapshotFootprintLibraries(
  aBoard: BOARD,
  aSource: DRC_JOB_LIBRARY_SOURCE,
): Promise<DRC_JOB_FOOTPRINT_LIBRARY[] | null> {
  if (aSource.GetLibraryNames().length === 0) return null;

  const libs = new Map<string, DRC_JOB_FOOTPRINT_LIBRARY>();
  const fetches: Promise<void>[] = [];

  for (const footprint of aBoard.Footprints()) {
    const fpID = footprint.GetFPID();
    const libName = fpID.GetLibNickname();
    const fpName = fpID.GetLibItemName();

    // "Not much we can do here", the provider says, and asks nothing.
    if (libName === '') continue;

    let lib = libs.get(libName);

    if (!lib) {
      const row = aSource.GetRow(libName);

      lib = {
        nickname: libName,
        row: row ? { uri: row.uri, type: row.type, enabled: row.enabled } : null,
        hasEnabled: row !== null && aSource.HasLibrary(libName, true),
        loaded: row !== null && aSource.IsLibraryLoaded(libName),
        fullUri: row ? aSource.GetFullURI(row, true) : '',
        footprints: [],
      };
      libs.set(libName, lib);
    }

    if (!lib.row || !lib.hasEnabled || !lib.loaded) continue;
    if (lib.footprints.some((f) => f.name === fpName)) continue;

    const entry: DRC_JOB_FOOTPRINT_LIBRARY['footprints'][number] = { name: fpName, text: null };

    lib.footprints.push(entry);
    fetches.push(
      aSource.FootprintText(libName, fpName).then(
        (text) => {
          entry.text = text;
        },
        () => {
          // An IO_ERROR: the provider reports the footprint as not found, as upstream does.
        },
      ),
    );
  }

  await Promise.all(fetches);

  return [...libs.values()];
}

/**
 * The worker's `FOOTPRINT_LIBRARY_ADAPTER`: the window's answers, read back. Only the provider's
 * questions have real answers; nothing in a DRC run writes a library.
 */
export class DRC_JOB_LIBRARY_ADAPTER implements FOOTPRINT_LIBRARY_ADAPTER {
  private readonly m_libs = new Map<string, DRC_JOB_FOOTPRINT_LIBRARY>();

  constructor(aLibraries: readonly DRC_JOB_FOOTPRINT_LIBRARY[]) {
    for (const lib of aLibraries) this.m_libs.set(lib.nickname, lib);
  }

  GetRow(aNickname: string): LIBRARY_TABLE_ROW | null {
    const row = this.m_libs.get(aNickname)?.row;

    if (!row) return null;

    return {
      nickname: aNickname,
      uri: row.uri,
      type: row.type,
      enabled: row.enabled,
      GetOptionsMap: () => new Map(),
    };
  }

  HasLibrary(aNickname: string, aCheckEnabled = false): boolean {
    const lib = this.m_libs.get(aNickname);

    if (!lib?.row) return false;

    return aCheckEnabled ? lib.hasEnabled : true;
  }

  IsLibraryLoaded(aNickname: string): boolean {
    return this.m_libs.get(aNickname)?.loaded ?? false;
  }

  LoadFootprint(aNickname: string, aName: string, aKeepUUID: boolean): FOOTPRINT | null {
    const text = this.textOf(aNickname, aName);

    if (text === null) return null;

    return FootprintFromLibraryText(aNickname, aName, text, aKeepUUID);
  }

  FootprintExists(aNickname: string, aName: string): boolean {
    return this.textOf(aNickname, aName) !== null;
  }

  LoadOne(_aNickname: string): void {}

  ProjectTable(): null {
    return null;
  }

  GetFullURI(aRow: LIBRARY_TABLE_ROW, _aSubstituted = false): string {
    return this.m_libs.get(aRow.nickname)?.fullUri ?? aRow.uri;
  }

  private textOf(aNickname: string, aName: string): string | null {
    return this.m_libs.get(aNickname)?.footprints.find((f) => f.name === aName)?.text ?? null;
  }
}
