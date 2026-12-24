// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The parts inside the account's library folders, for the workspace's Libraries and Modules
 * pages - EasyEDA lists components, not library files: one row per symbol, footprint, 3D model
 * or design block, with a picture.
 *
 * Reads and edits work on the text of the library files. A symbol is one top-level
 * `(symbol "Name" ...)` of a `.kicad_sym`: deleting it removes exactly that span, and every
 * other byte of the file stays as it was - nothing is re-serialised, so a library written by
 * another KiCad version is not rewritten in ours.
 */
import { EMBEDDED_FILES } from '@ziroeda/common/embedded_files.js';
import { readSchematic } from '@ziroeda/eeschema';
import type { LIB_SYMBOL } from '@ziroeda/eeschema/lib_symbol.js';
import { SCH_IO_KICAD_SEXPR_PARSER } from '@ziroeda/eeschema/sch_io/kicad_sexpr/sch_io_kicad_sexpr_parser.js';
import { sheetToSvg } from '@ziroeda/eeschema/sch_plotter.js';
import { KICAD_DEFAULT } from '@ziroeda/eeschema/sch_render_settings.js';
import { symbolUnitSvg } from '@ziroeda/eeschema/eeschema_jobs_handler.js';
import { BOARD } from '@ziroeda/pcbnew/board.js';
import { ADD_MODE } from '@ziroeda/pcbnew/board_item_container.js';
import {
  ParseBoard,
  ParseFootprintFile,
} from '@ziroeda/pcbnew/pcb_io/kicad_sexpr/pcb_io_kicad_sexpr.js';
import { parse } from '@ziroeda/sexpr';
import { plotBoardSvg } from './preview.js';
import type { BridgePart, LibraryKind } from './protocol.js';

/** What the folder listing gives for one file. */
export interface PartFile {
  name: string;
  size: number;
  modified: number;
}

/** One top-level `(symbol ...)` of a `.kicad_sym`: its name, its span, what it derives from. */
export interface SymbolSpan {
  name: string;
  start: number;
  end: number;
  extends?: string;
}

const unquote = (s: string): string => s.replace(/\\(.)/g, '$1');

/**
 * The top-level symbols of a `.kicad_sym`, in file order, by a scan that only counts brackets
 * outside strings - the one thing it has to get right to find where each symbol ends.
 */
export function scanSymbols(text: string): SymbolSpan[] {
  const out: SymbolSpan[] = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      // A string: skip to its closing quote, past escaped characters.
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
      continue;
    }
    if (c === '(') {
      depth++;
      if (depth === 2) start = i;
    } else if (c === ')') {
      if (depth === 2 && start >= 0) {
        const node = text.slice(start, i + 1);
        const head = /^\(symbol\s+"((?:[^"\\]|\\.)*)"/.exec(node);
        if (head) {
          const parent = /\(extends\s+"((?:[^"\\]|\\.)*)"\s*\)/.exec(node);
          out.push({
            name: unquote(head[1]!),
            start,
            end: i + 1,
            ...(parent ? { extends: unquote(parent[1]!) } : {}),
          });
        }
        start = -1;
      }
      depth--;
    }
  }
  return out;
}

/** `text` without `span`, and without the line it leaves empty. */
function cut(text: string, span: { start: number; end: number }): string {
  let a = span.start;
  while (a > 0 && (text[a - 1] === ' ' || text[a - 1] === '\t')) a--;
  let b = span.end;
  if (text[b] === '\r') b++;
  if (text[b] === '\n') b++;
  return text.slice(0, a) + text.slice(b);
}

/**
 * A `.kicad_sym` with only the named symbols - each with the symbol it derives from, which it
 * cannot be read without - under the original file's own header.
 */
export function symbolsOnly(text: string, names: readonly string[]): string {
  const spans = scanSymbols(text);
  const byName = new Map(spans.map((s) => [s.name, s]));
  const keep = new Set<string>();
  const want = (n: string): void => {
    const s = byName.get(n);
    if (!s || keep.has(n)) return;
    keep.add(n);
    if (s.extends) want(s.extends);
  };
  for (const n of names) want(n);
  const first = spans[0];
  const head = first ? text.slice(0, first.start).replace(/[ \t]*$/, '') : '(kicad_symbol_lib\n';
  const body = spans
    .filter((s) => keep.has(s.name))
    .map((s) => `\t${text.slice(s.start, s.end)}\n`)
    .join('');
  return `${head.endsWith('\n') ? head : `${head}\n`}${body})\n`;
}

/**
 * A `.kicad_sym` without the named symbol. Refused while another symbol derives from it, as
 * the symbol editor refuses to leave a derived symbol without its parent.
 */
export function withoutSymbol(text: string, name: string): string {
  const spans = scanSymbols(text);
  const it = spans.find((s) => s.name === name);
  if (!it) throw new Error(`"${name}" is not in this library.`);
  const child = spans.find((s) => s.extends === name);
  if (child)
    throw new Error(`"${child.name}" is derived from "${name}". Delete "${child.name}" first.`);
  return cut(text, it);
}

/** The extension a top-level library entry of each kind has (`Mine.pretty`, ...). */
const isSymLib = (n: string): boolean => n.endsWith('.kicad_sym');
const isSymDir = (n: string): boolean => n.endsWith('.kicad_symdir');
const isFpLib = (n: string): boolean => n.endsWith('.pretty');
const isBlockLib = (n: string): boolean => n.endsWith('.kicad_blocks');
const stem = (n: string): string => n.replace(/\.[^./]+$/, '');

/**
 * Every part in a library folder of `kind`, read from its files. `read` is asked only for the
 * symbol libraries, whose symbols are inside the file.
 */
export async function listParts(
  kind: LibraryKind,
  files: readonly PartFile[],
  read: (name: string) => Promise<string | null>,
): Promise<BridgePart[]> {
  const out: BridgePart[] = [];
  if (kind === 'symbols') {
    for (const f of files) {
      const [top = '', inner] = f.name.split('/');
      const lib = isSymLib(top) && inner === undefined ? top : isSymDir(top) ? top : null;
      if (!lib || !f.name.endsWith('.kicad_sym')) continue;
      const text = await read(f.name);
      if (text === null) continue;
      for (const s of scanSymbols(text))
        out.push({
          lib,
          name: s.name,
          file: f.name,
          modified: f.modified,
          bytes: s.end - s.start,
          ...(s.extends ? { extends: s.extends } : {}),
        });
    }
  } else if (kind === 'footprints') {
    for (const f of files) {
      const [lib = '', name, more] = f.name.split('/');
      if (!isFpLib(lib) || !name?.endsWith('.kicad_mod') || more !== undefined) continue;
      out.push({ lib, name: stem(name), file: f.name, modified: f.modified, bytes: f.size });
    }
  } else if (kind === 'models3d') {
    for (const f of files) {
      const parts = f.name.split('/');
      const name = parts.pop()!;
      if (!/\.(step|stp|wrl|wrz|stpz|glb)$/i.test(name)) continue;
      out.push({ lib: parts.join('/'), name, file: f.name, modified: f.modified, bytes: f.size });
    }
  } else {
    const blocks = new Map<string, BridgePart>();
    for (const f of files) {
      const [lib = '', block, inner] = f.name.split('/');
      if (!isBlockLib(lib) || !block?.endsWith('.kicad_block') || !inner) continue;
      const key = `${lib}/${block}`;
      const b = blocks.get(key) ?? {
        lib,
        name: stem(block),
        file: key,
        modified: 0,
        bytes: 0,
      };
      b.modified = Math.max(b.modified, f.modified);
      b.bytes += f.size;
      if (inner.endsWith('.kicad_sch')) b.schematic = true;
      if (inner.endsWith('.kicad_pcb')) b.board = true;
      blocks.set(key, b);
    }
    out.push(...blocks.values());
  }
  return out.sort((a, b) =>
    a.name.toLowerCase() < b.name.toLowerCase()
      ? -1
      : a.name.toLowerCase() > b.name.toLowerCase()
        ? 1
        : 0,
  );
}

/** Parsed symbol libraries by file and content, so a page of pictures parses each once. */
const parsed = new Map<string, Map<string, LIB_SYMBOL>>();

function symbolsOf(file: string, text: string): Map<string, LIB_SYMBOL> {
  const key = `${file}\u0000${text.length}\u0000${text.slice(0, 64)}${text.slice(-64)}`;
  const hit = parsed.get(key);
  if (hit) return hit;
  const map = new Map<string, LIB_SYMBOL>();
  new SCH_IO_KICAD_SEXPR_PARSER(text, file).ParseLib(map);
  parsed.set(key, map);
  while (parsed.size > 8) parsed.delete(parsed.keys().next().value!);
  return map;
}

/** The layers a footprint's picture is drawn from, back to front. */
const FOOTPRINT_LAYERS = ['B.Cu', 'F.Cu', 'F.Fab', 'F.SilkS'] as const;

/**
 * An SVG's viewBox drawn in to what is on it: the plotter puts a design block's few items on a
 * whole page, and a thumbnail of the page shows a speck. The page's own background rectangle
 * is not content.
 */
export function cropToContent(svg: string, margin = 0.06): string {
  const vb = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg);
  if (!vb) return svg;
  const [pw, ph] = [Number(vb[3]), Number(vb[4])];
  const xs: number[] = [];
  const ys: number[] = [];
  const add = (x: number, y: number): void => {
    if (Number.isFinite(x) && Number.isFinite(y)) {
      xs.push(x);
      ys.push(y);
    }
  };
  for (const m of svg.matchAll(/[ML]\s*([-\d.]+)[ ,]([-\d.]+)/g)) add(Number(m[1]), Number(m[2]));
  for (const m of svg.matchAll(
    /<rect x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)"/g,
  )) {
    const [x, y, w, h] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    if (w >= pw * 0.95 && h >= ph * 0.95) continue;
    add(x, y);
    add(x + w, y + h);
  }
  for (const m of svg.matchAll(/<circle cx="([-\d.]+)" cy="([-\d.]+)" r="([\d.]+)"/g)) {
    const [x, y, r] = [Number(m[1]), Number(m[2]), Number(m[3])];
    add(x - r, y - r);
    add(x + r, y + r);
  }
  for (const m of svg.matchAll(/<text x="([-\d.]+)" y="([-\d.]+)"/g))
    add(Number(m[1]), Number(m[2]));
  if (xs.length === 0) return svg;
  let [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const pad = Math.max(x1 - x0, y1 - y0, 1) * margin;
  x0 -= pad;
  y0 -= pad;
  x1 += pad;
  y1 += pad;
  const w = (x1 - x0).toFixed(4);
  const h = (y1 - y0).toFixed(4);
  return svg
    .replace(vb[0], `viewBox="${x0.toFixed(4)} ${y0.toFixed(4)} ${w} ${h}"`)
    .replace(/width="[\d.]+mm" height="[\d.]+mm"/, `width="${w}mm" height="${h}mm"`);
}

/**
 * A part's picture: a symbol's first unit as `sym export svg` draws it, a footprint as
 * `fp export svg` does (a board of its own, fit to it), a design block's schematic - or its
 * board, when it has no schematic - drawn in to its contents. A 3D model has none here.
 */
export async function partSvg(
  kind: LibraryKind,
  part: { lib: string; name: string },
  files: readonly PartFile[],
  read: (name: string) => Promise<string | null>,
): Promise<string | null> {
  if (kind === 'symbols') {
    const f = files.find(
      (x) =>
        x.name.endsWith('.kicad_sym') && (x.name === part.lib || x.name.startsWith(`${part.lib}/`)),
    );
    const candidates = isSymDir(part.lib)
      ? files.filter((x) => x.name.startsWith(`${part.lib}/`) && x.name.endsWith('.kicad_sym'))
      : f
        ? [f]
        : [];
    for (const c of candidates) {
      const text = await read(c.name);
      if (text === null) continue;
      const sym = symbolsOf(c.name, text).get(part.name);
      if (sym) return symbolUnitSvg(sym, 1, 1, `${part.name}.svg`);
    }
    return null;
  }
  if (kind === 'footprints') {
    const text = await read(`${part.lib}/${part.name}.kicad_mod`);
    if (text === null) return null;
    await EMBEDDED_FILES.InitCodecFor(text);
    // `doFpExportSvg`: a board of its own with the footprint at the origin, unrotated.
    const fp = ParseFootprintFile(text, `${part.name}.kicad_mod`);
    fp.SetOrientationDegrees(0);
    fp.SetPosition({ x: 0, y: 0 });
    const board = new BOARD();
    board.Add(fp, ADD_MODE.INSERT, true);
    return plotBoardSvg(board, `${part.name}.kicad_mod`, FOOTPRINT_LAYERS);
  }
  if (kind === 'designBlocks') {
    const dir = `${part.lib}/${part.name}.kicad_block/`;
    const inBlock = files.filter((x) => x.name.startsWith(dir));
    const sch = inBlock.find((x) => x.name.endsWith('.kicad_sch'));
    if (sch) {
      const text = await read(sch.name);
      if (text === null) return null;
      const doc = { ...readSchematic(parse(text)), fileName: sch.name };
      const svg = sheetToSvg(doc, KICAD_DEFAULT, {
        color: true,
        drawingSheet: false,
        background: true,
        defaultPenIU: 1524,
        pageNumber: '1',
      });
      return cropToContent(svg);
    }
    const pcb = inBlock.find((x) => x.name.endsWith('.kicad_pcb'));
    if (pcb) {
      const text = await read(pcb.name);
      if (text === null) return null;
      return plotBoardSvg(ParseBoard(text), pcb.name);
    }
    return null;
  }
  return null;
}

/** A part's path in the folder: a 3D model with no library sits at the top. */
const pathOf = (kind: LibraryKind, p: { lib: string; name: string }): string =>
  kind === 'footprints'
    ? `${p.lib}/${p.name}.kicad_mod`
    : kind === 'designBlocks'
      ? `${p.lib}/${p.name}.kicad_block`
      : p.lib
        ? `${p.lib}/${p.name}`
        : p.name;

/**
 * The files that deleting `refs` leaves: rewritten symbol libraries, and paths to remove - a
 * footprint's `.kicad_mod`, a model, a design block's folder, a symbol of a folder library.
 * A parent and the symbols derived from it go together; a parent whose children stay is
 * refused, as {@link withoutSymbol} refuses it.
 */
export async function partDeletion(
  kind: LibraryKind,
  refs: readonly { lib: string; name: string }[],
  files: readonly PartFile[],
  read: (name: string) => Promise<string | null>,
): Promise<{ write: { name: string; bytes: Uint8Array }[]; remove: string[] }> {
  const write: { name: string; bytes: Uint8Array }[] = [];
  const remove: string[] = [];
  if (kind !== 'symbols') {
    for (const r of refs) {
      const path = pathOf(kind, r);
      const there = files.some((f) => f.name === path || f.name.startsWith(`${path}/`));
      if (!there) throw new Error(`"${r.name}" is not in your library.`);
      remove.push(path);
    }
    return { write, remove };
  }
  const byFile = new Map<string, Set<string>>();
  for (const r of refs) {
    if (isSymDir(r.lib)) {
      // A folder library keeps each symbol in its own file, named for it.
      const f = files.find((x) => x.name === `${r.lib}/${r.name}.kicad_sym`);
      if (!f) throw new Error(`"${r.name}" is not in your library.`);
      remove.push(f.name);
      continue;
    }
    const names = byFile.get(r.lib) ?? new Set<string>();
    names.add(r.name);
    byFile.set(r.lib, names);
  }
  for (const [file, names] of byFile) {
    let text = await read(file);
    if (text === null) throw new Error(`${file} could not be read.`);
    // Children before parents: each pass deletes what nothing left in the file derives from.
    let left = [...names];
    while (left.length) {
      const spans = scanSymbols(text);
      const parents = new Set(spans.map((s) => s.extends).filter((e): e is string => !!e));
      const now = left.filter((n) => !parents.has(n));
      if (now.length === 0) {
        // Every one left is somebody's parent, and that somebody is staying.
        text = withoutSymbol(text, left[0]!);
        break;
      }
      for (const n of now) text = withoutSymbol(text, n);
      left = left.filter((n) => !now.includes(n));
    }
    write.push({ name: file, bytes: new TextEncoder().encode(text) });
  }
  return { write, remove };
}

/** A library folder as {@link partMove} reads it: its files, and each file's text or bytes. */
export interface PartFolder {
  files: readonly PartFile[];
  text: (name: string) => Promise<string | null>;
  bytes: (name: string) => Promise<Uint8Array | null>;
}

/**
 * Moving `refs` into another library folder of the same kind - Batch Transfer, from the account's
 * own library into a team's: the files to write there, and what taking the parts out leaves here.
 *
 * A symbol of a `.kicad_sym` goes into the library of the same name there, after its symbols,
 * with the symbol it derives from when that is not there already; a library it does not have is
 * made, under this one's header. Every other part is its files, under the same paths. A part
 * already there is refused - nothing is overwritten - and so is a parent whose derived symbols
 * stay behind, which could not be read without it. The text of everything else is kept byte for
 * byte, as {@link partDeletion} keeps it.
 */
export async function partMove(
  kind: LibraryKind,
  refs: readonly { lib: string; name: string }[],
  from: PartFolder,
  to: PartFolder,
): Promise<{
  to: { name: string; bytes: Uint8Array }[];
  from: { write: { name: string; bytes: Uint8Array }[]; remove: string[] };
}> {
  const enc = new TextEncoder();
  const out: { name: string; bytes: Uint8Array }[] = [];
  const has = (folder: PartFolder, path: string): boolean =>
    folder.files.some((f) => f.name === path || f.name.startsWith(`${path}/`));
  const taken = (name: string): Error => new Error(`The team's library already has "${name}".`);

  if (kind === 'symbols') {
    const byFile = new Map<string, string[]>();
    for (const r of refs) {
      if (isSymDir(r.lib)) {
        // A folder library keeps each symbol in a file of its own, named for it.
        const file = `${r.lib}/${r.name}.kicad_sym`;
        if (!has(from, file)) throw new Error(`"${r.name}" is not in your library.`);
        if (has(to, file)) throw taken(r.name);
        const bytes = await from.bytes(file);
        if (!bytes) throw new Error(`${file} could not be read.`);
        out.push({ name: file, bytes });
        continue;
      }
      byFile.set(r.lib, [...(byFile.get(r.lib) ?? []), r.name]);
    }
    for (const [file, names] of byFile) {
      const text = await from.text(file);
      if (text === null) throw new Error(`${file} could not be read.`);
      const spans = scanSymbols(text);
      const moving = new Set(names);
      for (const n of names) {
        if (!spans.some((x) => x.name === n)) throw new Error(`"${n}" is not in your library.`);
        const child = spans.find((x) => x.extends === n && !moving.has(x.name));
        if (child)
          throw new Error(
            `"${child.name}" is derived from "${n}". Transfer "${child.name}" with it.`,
          );
      }
      const there = has(to, file) ? await to.text(file) : null;
      if (there === null && has(to, file)) throw new Error(`The team's ${file} could not be read.`);
      const thereNames = new Set(there === null ? [] : scanSymbols(there).map((x) => x.name));
      for (const n of names) if (thereNames.has(n)) throw taken(n);
      // The parts and the symbols they derive from, less those the library there already has.
      const wanted = scanSymbols(symbolsOnly(text, names))
        .map((x) => x.name)
        .filter((n) => !thereNames.has(n));
      if (there === null) {
        out.push({ name: file, bytes: enc.encode(symbolsOnly(text, wanted)) });
      } else {
        const add = spans
          .filter((x) => wanted.includes(x.name))
          .map((x) => `\t${text.slice(x.start, x.end)}\n`)
          .join('');
        const close = there.lastIndexOf(')');
        const before = there.slice(0, close);
        out.push({
          name: file,
          bytes: enc.encode(
            `${before.endsWith('\n') ? before : `${before}\n`}${add}${there.slice(close)}`,
          ),
        });
      }
    }
  } else {
    for (const r of refs) {
      const path = pathOf(kind, r);
      const under = from.files.filter((f) => f.name === path || f.name.startsWith(`${path}/`));
      if (under.length === 0) throw new Error(`"${r.name}" is not in your library.`);
      if (has(to, path)) throw taken(r.name);
      for (const f of under) {
        const bytes = await from.bytes(f.name);
        if (!bytes) throw new Error(`${f.name} could not be read.`);
        out.push({ name: f.name, bytes });
      }
    }
  }
  return { to: out, from: await partDeletion(kind, refs, from.files, from.text) };
}

/**
 * What downloading `refs` gives: one part as its own file - a symbol as a one-symbol library
 * named for it, a footprint's `.kicad_mod`, a model - and several, or a design block (a folder),
 * as one zip laid out as the folder is.
 */
export async function partDownload(
  kind: LibraryKind,
  refs: readonly { lib: string; name: string }[],
  files: readonly PartFile[],
  read: (name: string) => Promise<Uint8Array | null>,
  zip: (entries: Record<string, Uint8Array>) => Uint8Array,
): Promise<{ name: string; bytes: Uint8Array }> {
  const entries: Record<string, Uint8Array> = {};
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  if (kind === 'symbols') {
    const byFile = new Map<string, string[]>();
    for (const r of refs) {
      const file = isSymDir(r.lib) ? `${r.lib}/${r.name}.kicad_sym` : r.lib;
      byFile.set(file, [...(byFile.get(file) ?? []), r.name]);
    }
    for (const [file, names] of byFile) {
      const bytes = await read(file);
      if (!bytes) throw new Error(`${file} could not be read.`);
      const one = names.length === 1 && byFile.size === 1;
      const out = one ? `${names[0]}.kicad_sym` : `${stem(file.split('/').pop()!)}.kicad_sym`;
      entries[out] = enc.encode(symbolsOnly(dec.decode(bytes), names));
    }
  } else {
    for (const r of refs) {
      const path = pathOf(kind, r);
      const under = files.filter((f) => f.name === path || f.name.startsWith(`${path}/`));
      if (under.length === 0) throw new Error(`"${r.name}" is not in your library.`);
      for (const f of under) {
        const bytes = await read(f.name);
        if (bytes) entries[kind === 'designBlocks' ? f.name : f.name.split('/').pop()!] = bytes;
      }
    }
  }
  const names = Object.keys(entries);
  if (names.length === 1 && kind !== 'designBlocks')
    return { name: names[0]!, bytes: entries[names[0]!]! };
  const label =
    refs.length === 1
      ? refs[0]!.name
      : {
          symbols: 'symbols',
          footprints: 'footprints',
          models3d: '3d-models',
          designBlocks: 'design-blocks',
        }[kind];
  return { name: `${label}.zip`, bytes: zip(entries) };
}
