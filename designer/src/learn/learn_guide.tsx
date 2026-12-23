// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The Learn guide: a small card over the editors holding a course page from LEARN_URL in an
 * iframe. It stands beside the control the lesson is talking about, so the editors keep their
 * full width and the student looks at one place. The page is a separate program; everything
 * between them goes through learn_protocol.ts.
 */
import { comboFromEvent } from '@ziroeda/common/hotkeys_basic_keys.js';
import { ACTIONS } from '@ziroeda/common/tool/actions.js';
import { cancelTopModal, DialogTitleBar, openModalCount } from '@ziroeda/wx/dialog.js';
import { _ } from '@ziroeda/wx/translation.js';
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { settings } from '../prefs/settings.js';
import { LEARN_URL, setLearn, useLearn } from './learn_flag.js';
import { onDownload } from '../output_downloads.js';
import { learnBoard, learnPcbApi } from './learn_board.js';
import { learnSchApi, schErc, schFrame, summariseSchematic } from './learn_host.js';
import { drawMarks, seenArea } from './learn_marks.js';
import {
  type CourseMessage,
  type HostMessage,
  LEARN_PROTOCOL,
  type LearnBoard,
  type LearnMark,
  type LearnSchematic,
  type LearnView,
} from './learn_protocol.js';
import {
  type CardSpot,
  type Side,
  findTarget,
  isTextBox,
  keyOf,
  placeCard,
  pressFor,
  readTargets,
} from './learn_targets.js';
import './learn_guide.css';

/** [ours] The card: wide enough for two short sentences, and its height until the page says. */
/** [ours] A step's card, narrow enough to stand beside what it points at, and the opening window. */
const CARD_WIDTH = 360;
const START_WIDTH = 580;
/** [ours] Until the page says: about the opening window's, so it does not jump. */
const FIRST_HEIGHT = 560;
/** [ours] How long the pointer rests on a ringed control before it counts as pointing at it. */
const POINT_MS = 450;
/** [ours] Reading the board may take this share of the time, so a big one is read less often. */
const BOARD_SHARE = 0.05;
const RING = 'ze-learn-ring';

/** The shell tokens the page draws its chrome with (common/widgets/shell.css). */
const THEME_TOKENS = [
  '--chrome-bg',
  '--chrome-bg2',
  '--chrome-border',
  '--chrome-fg',
  '--chrome-fg-muted',
  '--chrome-hover',
  '--panel-bg',
  '--panel-header',
  '--panel-list-bg',
  '--content-bg',
  '--ctl-face',
  '--ctl-border',
  '--ctl-height',
  '--ctl-radius',
  '--ctl-pad-x',
  '--ctl-face-disabled',
  '--ctl-fg-disabled',
  '--selection-bg',
  '--selection-fg',
  '--accent-fill-checked',
  '--gauge-fill',
  '--gauge-fill-edge',
  '--gauge-trough',
  '--popup-shadow',
  '--titlebar-bg',
  '--tree-header-fg',
  '--ui-font-family',
  '--ui-font-size',
  '--ui-font-size-info',
  '--ui-font-size-small',
];

function themeTokens(): Record<string, string> {
  const css = getComputedStyle(document.documentElement);
  const out: Record<string, string> = {};
  for (const t of THEME_TOKENS) out[t] = css.getPropertyValue(t).trim();
  return out;
}

/** How many edits Undo can take back in the editor on show; null where there is no Undo. */
function undoCount(view: LearnView): number | null {
  if (view === 'schematic') return learnSchApi()?.undoCount?.() ?? null;
  if (view === 'pcb') return learnPcbApi()?.frame()?.GetUndoCommandCount() ?? null;
  return null;
}

/** Undo until \a to edits are left. A dialog or a tool in use would be in the way, so they go first. */
function undoTo(view: LearnView, to: number): void {
  const n = (undoCount(view) ?? 0) - to;
  if (n <= 0) return;
  for (let i = openModalCount(); i > 0; i--) cancelTopModal();
  const frame = view === 'schematic' ? schFrame() : learnPcbApi()?.frame();
  for (let i = 0; i < 2; i++) frame?.GetToolManager()?.RunAction(ACTIONS.cancelInteractive);
  // The schematic's record edits are undone on the next render, so its count only drops later:
  // ask as often as needed.
  for (let i = 0; i < n; i++) (view === 'schematic' ? learnSchApi() : learnPcbApi())?.undo?.();
  // Undo selects what it put back, as in KiCad. The next M would then move that part and not the one
  // the step asks the student to point at.
  frame?.GetToolManager()?.RunAction(ACTIONS.selectionClear);
}

/** The page, told which path the student picked. */
function pageUrl(path: string | null): string {
  const url = new URL(LEARN_URL);
  if (path) url.searchParams.set('path', path);
  return url.href;
}

/**
 * Ring the first of these controls that is showing, or with \a all every one that is; the editors
 * re-render, so this re-runs.
 */
function applyRings(ids: readonly string[], all: boolean): void {
  const found = ids.flatMap(findTarget);
  const want = new Set<Element>(all ? found : found.slice(0, 1));
  for (const el of document.querySelectorAll(`.${RING}`))
    if (!want.has(el)) el.classList.remove(RING);
  for (const el of want) el.classList.add(RING);
}

const boxOf = (el: Element) => {
  const { left, top, width, height } = el.getBoundingClientRect();
  return { left, top, width, height };
};

/** The box round all of these. */
const around = (els: Element[]) => {
  const r = els.map((el) => el.getBoundingClientRect());
  const left = Math.min(...r.map((b) => b.left));
  const top = Math.min(...r.map((b) => b.top));
  return {
    left,
    top,
    width: Math.max(...r.map((b) => b.right)) - left,
    height: Math.max(...r.map((b) => b.bottom)) - top,
  };
};

export function LearnGuide({
  view,
  project,
}: {
  view: LearnView;
  project: string | null;
}): JSX.Element {
  const { open, path } = useLearn();
  const [height, setHeight] = useState(FIRST_HEIGHT);
  const [title, setTitle] = useState('');
  const [center, setCenter] = useState(true);
  const [spot, setSpot] = useState<CardSpot | null>(null);
  const [dragging, setDragging] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const markLayer = useRef<HTMLDivElement>(null);
  const [marks, setMarks] = useState<LearnMark[]>([]);
  const watch = useRef<string[]>([]);
  const ready = useRef(false);
  const wantsSpace = useRef(false);
  const rings = useRef<{ ids: string[]; all: boolean; side: Side | null; at: string | null }>({
    ids: [],
    all: false,
    side: null,
    at: null,
  });
  /** Where the student dragged the card; it stays there until the lesson points elsewhere. */
  const moved = useRef<{ left: number; top: number } | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const projectRef = useRef(project);
  projectRef.current = project;
  const origin = new URL(LEARN_URL).origin;

  const post = useCallback(
    (m: HostMessage) => {
      if (ready.current) frame.current?.contentWindow?.postMessage(m, origin);
    },
    [origin],
  );

  useEffect(() => {
    if (!open) {
      ready.current = false;
      wantsSpace.current = false;
      applyRings([], false);
      setMarks([]);
      watch.current = [];
    }
  }, [open]);

  const place = useCallback(() => {
    const el = card.current;
    if (!el) return;
    const size = { width: el.offsetWidth, height: el.offsetHeight };
    const { innerWidth: width, innerHeight } = window;
    let next: CardSpot;
    if (moved.current) {
      const { left, top } = moved.current;
      next = {
        left: Math.min(Math.max(left, 0), Math.max(0, width - size.width)),
        top: Math.min(Math.max(top, 0), Math.max(0, innerHeight - size.height)),
        side: null,
        pointer: 0,
      };
    } else if (center) {
      next = {
        left: (width - size.width) / 2,
        top: Math.max(0, (innerHeight - size.height) / 2),
        side: null,
        pointer: 0,
      };
    } else {
      const bar = [...document.querySelectorAll('#root .ze-statusbar')].find((e) =>
        e.checkVisibility(),
      );
      // A message box is what the student has to deal with first, so the card stands beside it
      // rather than over it.
      const message = findTarget('message')[0];
      const beside = rings.current.at ? findTarget(rings.current.at)[0] : undefined;
      const corner = rings.current.at === 'corner';
      const target =
        message ?? beside ?? (corner ? undefined : rings.current.ids.flatMap(findTarget)[0]);
      const group =
        rings.current.all && target && target === rings.current.ids.flatMap(findTarget)[0];
      next = placeCard(
        group ? around(rings.current.ids.flatMap(findTarget)) : target ? boxOf(target) : null,
        size,
        { width, height: innerHeight, bottom: bar ? bar.getBoundingClientRect().height : 0 },
        message ? 'below' : rings.current.side,
      );
      // Its pointer would point at a control the step is not about.
      if (beside && !message) next = { ...next, side: null };
    }
    setSpot((s) =>
      s &&
      s.left === next.left &&
      s.top === next.top &&
      s.side === next.side &&
      s.pointer === next.pointer
        ? s
        : next,
    );
  }, [center]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new height moves the card, though place() reads it from the DOM
  useLayoutEffect(place, [place, height, open]);

  // Messages from the page: only from our iframe, only from LEARN_URL's origin.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== origin || e.source !== frame.current?.contentWindow) return;
      const m = e.data as CourseMessage;
      switch (m?.type) {
        case 'ready':
          ready.current = m.protocol === LEARN_PROTOCOL;
          post({
            type: 'hello',
            protocol: LEARN_PROTOCOL,
            theme: themeTokens(),
            progress: settings.learn.done,
          });
          last.current = null;
          break;
        case 'highlight': {
          const ids = Array.isArray(m.ids) ? m.ids.filter((i) => typeof i === 'string') : [];
          if (ids.join() !== rings.current.ids.join()) moved.current = null;
          rings.current = {
            ids,
            all: m.all === true,
            side: m.side ?? null,
            at: typeof m.at === 'string' ? m.at : null,
          };
          applyRings(ids, rings.current.all);
          place();
          break;
        }
        case 'card':
          if (Number.isFinite(m.height) && m.height > 0) setHeight(Math.ceil(m.height));
          setCenter(m.center === true);
          if (typeof m.title === 'string') setTitle(m.title);
          break;
        case 'progress':
          if (typeof m.id === 'string' && Number.isInteger(m.done) && m.done >= 0)
            settings.updateLearn((s) => {
              s.done[m.id] = m.done;
            });
          break;
        case 'path':
          if (m.path === 'tour' || m.path === 'project') setLearn({ open: true, path: m.path });
          break;
        case 'keys':
          wantsSpace.current = m.space === true;
          break;
        case 'undo':
          if (m.view === viewRef.current && Number.isInteger(m.to) && m.to >= 0) {
            undoTo(m.view, m.to);
            board.current.next = 0;
          }
          break;
        case 'press':
          if (typeof m.id === 'string') pressFor(m.id);
          break;
        case 'mark':
          setMarks(Array.isArray(m.marks) ? m.marks : []);
          break;
        case 'watch':
          watch.current = Array.isArray(m.ids) ? m.ids.filter((i) => typeof i === 'string') : [];
          break;
        case 'request':
          if (m.what === 'erc') post({ type: 'reply', id: m.id, ok: true, data: schErc() });
          else post({ type: 'reply', id: m.id, ok: false, error: 'unknown request' });
          break;
        case 'close':
          setLearn({ open: false, path: null });
          break;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [origin, post, place]);

  // What the user is doing, sent whenever any of it changes.
  const last = useRef<{
    view: LearnView;
    project: string | null;
    tool: string | null;
    doc: unknown;
    pcbTool: string | null;
    pcbLayer: string | null;
    board: string;
    rest: string;
  } | null>(null);
  const summary = useRef<LearnSchematic | null>(null);
  const board = useRef<{ now: LearnBoard | null; next: number }>({ now: null, next: 0 });
  useEffect(() => {
    if (!open) return;
    const tick = () => {
      applyRings(rings.current.ids, rings.current.all);
      place();
      if (!ready.current) return;
      const api = learnSchApi();
      const doc = api?.doc() ?? null;
      const tool = api?.activeTool?.() ?? null;
      const v = viewRef.current;
      const proj = projectRef.current;
      const pcb = v === 'pcb' ? learnPcbApi() : null;
      const pcbTool = pcb?.activeTool?.() ?? null;
      const layerId = pcb?.frame()?.GetActiveLayer();
      const pcbLayer = layerId === undefined ? null : (pcb?.board()?.GetLayerName(layerId) ?? null);
      const now = performance.now();
      if (v === 'pcb' && now >= board.current.next) {
        const read = learnBoard();
        board.current = {
          now: read,
          next: now + (performance.now() - now) / BOARD_SHARE,
        };
      }
      const targets = readTargets(watch.current);
      const seen = seenArea(v);
      const undo = undoCount(v);
      const boardKey = JSON.stringify(board.current.now);
      const rest = JSON.stringify([targets, seen, undo]);
      const prev = last.current;
      if (
        prev &&
        prev.view === v &&
        prev.project === proj &&
        prev.tool === tool &&
        prev.doc === doc &&
        prev.pcbTool === pcbTool &&
        prev.pcbLayer === pcbLayer &&
        prev.board === boardKey &&
        prev.rest === rest
      )
        return;
      if (!prev || prev.doc !== doc)
        summary.current = doc && api ? summariseSchematic(doc, api.currentFile?.() ?? '') : null;
      last.current = {
        view: v,
        project: proj,
        tool,
        doc,
        pcbTool,
        pcbLayer,
        board: boardKey,
        rest,
      };
      post({
        type: 'state',
        view: v,
        project: proj,
        schTool: tool,
        schematic: summary.current,
        pcbTool,
        pcbLayer,
        board: board.current.now,
        seen,
        undo,
        targets,
      });
    };
    const id = setInterval(tick, 250);
    window.addEventListener('resize', place);
    return () => {
      clearInterval(id);
      window.removeEventListener('resize', place);
    };
  }, [open, post, place]);

  // A toolbar button pressed anywhere in the editors, and the pointer resting on a ringed control.
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      const btn = (e.target as Element | null)?.closest?.('#root [data-tool-id]');
      const id = btn?.getAttribute('data-tool-id');
      if (id) post({ type: 'pressed', id });
      for (const w of watch.current)
        if (findTarget(w).some((el) => el.contains(e.target as Node)))
          post({ type: 'pressed', id: w });
    };
    // Any movement on the control counts, not only entering it: the pointer may already be there
    // when the step begins. Moving on within the control does not restart the wait.
    let over: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onMove = (e: PointerEvent) => {
      const at = e.target as Node | null;
      const id =
        rings.current.ids.find((i) => findTarget(i).some((el) => at && el.contains(at))) ?? null;
      if (id === over && timer !== undefined) return;
      over = id;
      clearTimeout(timer);
      timer = id
        ? setTimeout(() => {
            timer = undefined;
            post({ type: 'pointed', id });
          }, POINT_MS)
        : undefined;
    };
    // A shortcut does what its button does, so it is reported as the button.
    const onShortcut = (e: KeyboardEvent) => {
      if (e.repeat || isTextBox(e.target) || openModalCount() > 0) return;
      const combo = comboFromEvent(e);
      for (const id of watch.current) {
        const el = findTarget(id)[0];
        if (el && keyOf(el) === combo) post({ type: 'pressed', id });
      }
    };
    window.addEventListener('keydown', onShortcut, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('pointermove', onMove, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onShortcut, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('pointermove', onMove, true);
    };
  }, [open, post]);

  // The space bar moves the lesson on. A box the student is typing in keeps it, but one that a
  // window put the focus in when the lesson opened it does not.
  useEffect(() => {
    if (!open) return;
    let theirs = true;
    let held = false;
    const onKey = (e: KeyboardEvent) => {
      const plain = e.code === 'Space' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
      if (e.type === 'keyup') {
        // A focused button is pressed by the key coming up.
        if (plain && held) e.preventDefault();
        if (plain) held = false;
        return;
      }
      if (!plain || !wantsSpace.current || (theirs && isTextBox(e.target))) {
        theirs = true;
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      held = true;
      theirs = false;
      if (!e.repeat) post({ type: 'space' });
    };
    const onDown = (e: MouseEvent) => {
      if (e.isTrusted) theirs = true;
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    window.addEventListener('mousedown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
      window.removeEventListener('mousedown', onDown, true);
    };
  }, [open, post]);

  // Files the editors hand to the browser: plots, drill files, the parts list.
  useEffect(() => {
    if (!open) return;
    return onDownload((name) => post({ type: 'saved', name }));
  }, [open, post]);

  // The marks follow the view as it zooms and scrolls.
  useEffect(() => {
    if (!open || marks.length === 0) return;
    let id = 0;
    const draw = () => {
      if (markLayer.current) drawMarks(markLayer.current, marks, viewRef.current);
      id = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(id);
  }, [open, marks]);

  // Dragging the card by its caption.
  const grab = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as Element).closest('.x') || !card.current) return;
    const { left, top } = boxOf(card.current);
    const dx = e.clientX - left;
    const dy = e.clientY - top;
    const caption = e.currentTarget;
    caption.setPointerCapture(e.pointerId);
    setDragging(true);
    const move = (ev: PointerEvent) => {
      moved.current = { left: ev.clientX - dx, top: ev.clientY - dy };
      place();
    };
    const up = () => {
      caption.removeEventListener('pointermove', move);
      caption.removeEventListener('lostpointercapture', up);
      setDragging(false);
    };
    caption.addEventListener('pointermove', move);
    caption.addEventListener('lostpointercapture', up);
  };

  return createPortal(
    <>
      {open && marks.length > 0 && (
        <div ref={markLayer} className="ze-app ze-learn-marks" aria-hidden="true">
          {marks.map((m) => (
            <div
              key={JSON.stringify(m)}
              className={`ze-learn-mark ${m.kind}${m.kind === 'box' && m.round ? ' round' : ''}`}
            >
              {m.kind === 'box' && m.label ? <span>{m.label}</span> : null}
            </div>
          ))}
        </div>
      )}
      {open && (
        <div
          ref={card}
          className={`ze-app ze-learn-card${dragging ? ' dragging' : ''}`}
          style={{
            width: center ? START_WIDTH : CARD_WIDTH,
            maxWidth: '100%',
            left: spot?.left ?? 0,
            top: spot?.top ?? 0,
            visibility: spot ? undefined : 'hidden',
          }}
        >
          {spot?.side && (
            <span
              className={`ze-learn-pointer ${spot.side}`}
              style={
                spot.side === 'left' || spot.side === 'right'
                  ? { top: spot.pointer }
                  : { left: spot.pointer }
              }
            />
          )}
          <DialogTitleBar
            title={title || _('Learn')}
            onClose={() => setLearn({ open: false, path })}
            onPointerDown={grab}
          />
          <iframe
            ref={frame}
            className="ze-learn-frame"
            title={_('Learn')}
            key={path}
            src={pageUrl(path)}
            sandbox="allow-scripts allow-same-origin allow-popups"
            // Its short sounds play once the student has clicked anywhere in the app.
            allow="autoplay"
            style={{ height, pointerEvents: dragging ? 'none' : undefined }}
          />
        </div>
      )}
    </>,
    document.body,
  );
}
