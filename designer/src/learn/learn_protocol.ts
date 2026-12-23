// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The wire format between the Learn guide and a course page: a separate program served from its
 * own origin into the guide card's iframe, talking to the app only through these window messages
 * (the way the AI pane talks to its agent server over HTTP). The course keeps its own copy of
 * these types; change both together and bump LEARN_PROTOCOL.
 *
 * The app reports what the user is doing (which editor is shown, which tool is on, what the
 * sheet and the board hold, which button was pressed, which named controls are showing, which
 * file was downloaded) and does a few things for the page (ring a control and stand beside it, mark
 * a place on the sheet or the board, run ERC). It never runs code the page sends.
 */

export const LEARN_PROTOCOL = 10;

/** Which window the user has in front of them. */
export type LearnView =
  | 'home'
  | 'schematic'
  | 'pcb'
  | 'symbol_editor'
  | 'footprint_editor'
  | 'viewer3d'
  | 'other';

/** One symbol on the sheet on screen. */
export interface LearnSymbol {
  ref: string;
  value: string;
  /** Library id, `Device:R`. */
  lib: string;
  footprint: string;
  /** A power symbol (GND, +5V): it names a net rather than being a part. */
  power: boolean;
}

/** One net: its name and the pins on it, `REF.PIN` by pin number. */
export interface LearnNet {
  name: string;
  pins: string[];
}

/** What the sheet on screen holds, recomputed whenever it changes. */
export interface LearnSchematic {
  file: string;
  symbols: LearnSymbol[];
  nets: LearnNet[];
  wires: number;
  /** Net labels' text (local, global and hierarchical; not free text). */
  labels: string[];
  /** Pins on no net and with no no-connect flag, `REF.PIN`. */
  unconnected: string[];
  /** Drawn rectangles, in mm. */
  boxes: LearnBox[];
  /** Free text, and where it is anchored, in mm. */
  texts: { text: string; x: number; y: number }[];
  /** The title block's text. */
  title: { title: string; date: string; rev: string; company: string };
}

export interface LearnErcLine {
  severity: 'error' | 'warning';
  code: string;
  message: string;
}

export interface LearnBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What the open board holds; places are in mm, y down, angles in degrees. */
export interface LearnBoard {
  parts: {
    ref: string;
    x: number;
    y: number;
    angle: number;
    /** The room it needs: its courtyard. */
    box: LearnBox;
    /** It is wholly within a closed board edge. */
    inside: boolean;
  }[];
  /** Something is on the mouse, not yet put down. */
  moving: boolean;
  /** The board edge, once it closes into one shape. */
  outline: LearnBox | null;
  /** How many items are on Edge.Cuts. */
  edges: number;
  /** The circles on Edge.Cuts. */
  holes: { x: number; y: number; r: number }[];
  /** Pads joined by copper, as groups of `REF.PAD`. */
  joined: string[][];
  tracks: number;
  /** Connections still to be made. */
  unrouted: number;
  zones: { net: string; filled: boolean }[];
  /** The nets, and the track width their net class gives them. */
  nets: { name: string; track: number }[];
  /** The design rules set for it, in mm: the limits, the listed track widths and the net classes. */
  rules: {
    clearance: number;
    widths: number[];
    classes: { name: string; track: number | null }[];
    assigned: { net: string; to: string }[];
  };
  texts: { text: string; layer: string; x: number; y: number }[];
  /** What the last DRC left on the board. */
  markers: { severity: string; message: string }[];
}

/**
 * A place on the sheet or board in front, drawn over it: a pin or pad, a part, the longest straight
 * piece of the wire from a pin, or an area (mm).
 */
export type LearnMark =
  | { kind: 'pin'; ref: string; pin: string }
  | { kind: 'part'; ref: string }
  | { kind: 'wire'; ref: string; pin: string }
  | ({ kind: 'box'; label?: string; round?: boolean } & LearnBox);

/** A named control on screen (learn_targets.ts). */
export interface LearnTarget {
  /** It is the chosen one of its list. */
  on: boolean;
  /** What is typed in it, for a text field; else what it says. */
  value?: string;
  /** It cannot be pressed now. */
  disabled?: boolean;
  /** The shortcut its tooltip or its menu line gives: `A`, `Ctrl+Shift+Z`. */
  key?: string;
}

/** Sent by the app. */
export type HostMessage =
  | {
      type: 'hello';
      protocol: number;
      /** The shell's theme tokens (`--chrome-bg` ...), so the page draws in the app's chrome. */
      theme: Record<string, string>;
      /** Sections finished as bits, by the path's name, as the app kept them. */
      progress: Record<string, number>;
    }
  | {
      type: 'state';
      view: LearnView;
      /** The open project's name; null on the home screen with none open. */
      project: string | null;
      /** The schematic editor's current toolbar tool (`select`, `drawWire` ...). */
      schTool: string | null;
      schematic: LearnSchematic | null;
      /** The board editor's current toolbar tool, and the layer it draws on. */
      pcbTool: string | null;
      pcbLayer: string | null;
      board: LearnBoard | null;
      /** The part of the sheet or board on screen, in mm. */
      seen: LearnBox | null;
      /** How many edits Undo can take back in the editor on show; null where there is no Undo. */
      undo: number | null;
      /** The named controls on screen; one that is not showing is absent. */
      targets: Record<string, LearnTarget>;
    }
  /** A toolbar button the user pressed, by its toolbar id; or a watched control, by its name. */
  | { type: 'pressed'; id: string }
  /** The space bar, while the page has asked for it. */
  | { type: 'space' }
  /** The pointer rested on a ringed control. */
  | { type: 'pointed'; id: string }
  /** A file the app handed to the browser's downloads. */
  | { type: 'saved'; name: string }
  | { type: 'reply'; id: number; ok: boolean; data?: unknown; error?: string };

/** Sent by the course page. */
export type CourseMessage =
  | { type: 'ready'; protocol: number }
  /**
   * Ring the first of these controls that is showing (toolbar ids, or names from
   * learn_targets.ts) and stand the card beside it, on \a side when there is room; an empty list
   * clears the ring.
   */
  /** \a at: a control to stand beside instead of the ringed one, or 'corner' for the window's. */
  /** How far each path has got, for the app to keep: sections finished as bits, by the path's name. */
  | { type: 'progress'; id: string; done: number }
  /** Go to the other path. */
  | { type: 'path'; path: 'tour' | 'project' }
  /** \a all: ring every one of them, not only the first: a group of buttons. */
  | {
      type: 'highlight';
      ids: string[];
      side?: 'right' | 'left' | 'below' | 'above';
      at?: string;
      all?: boolean;
    }
  /** Places to mark on the sheet or the board; an empty list clears them. */
  | { type: 'mark'; marks: LearnMark[] }
  /** Controls to report on besides the app's own table, by name (learn_targets.ts). */
  | { type: 'watch'; ids: string[] }
  /** The card's title, how tall its page is, and whether it stands in the middle of the window. */
  | { type: 'card'; title: string; height: number; center: boolean }
  /** Ask the app for something; it answers with a `reply` of the same id. */
  | { type: 'request'; id: number; what: 'erc' }
  /** Undo in \a view until only \a to edits are left to take back, closing what is in the way. */
  | { type: 'undo'; view: LearnView; to: number }
  /** Whether the space bar goes to the page. */
  | { type: 'keys'; space: boolean }
  /** Press a control for the student. */
  | { type: 'press'; id: string }
  | { type: 'close' };
