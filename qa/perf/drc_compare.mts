/**
 * Our DRC over a board, written in the shape of `kicad-cli pcb drc --format json`,
 * so the two reports can be diffed item by item.
 *
 *   cd qa
 *   V=../node_modules/.pnpm/vite-node@*\/node_modules/vite-node/vite-node.mjs
 *   node --max-old-space-size=6000 $V perf/drc_compare.mts \
 *       <board.kicad_pcb> <out.json> [netlist.net | ours]
 *
 * The run is `runDrcJob`, the very body the editor's worker runs. Given a
 * netlist (`kicad-cli sch export netlist`), the schematic parity tests run
 * too; `ours` builds it the way the editor does with no schematic frame open
 * (`formatSchematicNetlist` over the project's files). Severities and the `ignore` drop are the project's, as
 * `DRC_ITEMS_PROVIDER` applies them to the report.
 *
 * `DRC_FP_DIR=/usr/share/kicad/footprints` gives the library parity tests the
 * library set kicad-cli reads on this machine (its stock table), through the
 * same snapshot the editor sends its worker. Without it they skip.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { formatSchematicNetlist } from '@ziroeda/eeschema/cross-probing.js';
import { EMBEDDED_FILES } from '@ziroeda/common/embedded_files.js';
import { PGM_BASE, SETTINGS_MANAGER, SetPgm } from '@ziroeda/common/pgm_base.js';
import {
  RPT_SEVERITY_ERROR,
  RPT_SEVERITY_IGNORE,
  RPT_SEVERITY_WARNING,
} from '@ziroeda/common/reporter.js';
import {
  loadBoardForDrc,
  runDrcJob,
  type DRC_JOB_VIOLATION,
} from '@ziroeda/pcbnew/browser/drc_job.js';
import { DRC_ITEM } from '@ziroeda/pcbnew/drc/drc_item.js';
import { SnapshotFootprintLibraries } from '@ziroeda/pcbnew/browser/drc_job_libraries.js';
import { FOOTPRINT_LIBRARY_STORE } from '@ziroeda/pcbnew/footprint_library_adapter.js';

const boardPath = process.argv[2]!;
const outPath = process.argv[3]!;
const netlistPath = process.argv[4];
const base = boardPath.replace(/\.kicad_pcb$/, '');
const read = (p: string): string | null => (existsSync(p) ? readFileSync(p, 'utf8') : null);

function oursNetlist(): string {
  // The schematic frame reads Pgm(), as it does in the app.
  SetPgm(new PGM_BASE(null, new SETTINGS_MANAGER()));
  const dir = dirname(boardPath);
  const files = readdirSync(dir)
    .filter((n) => /\.(kicad_sch|kicad_pro|kicad_sym)$|lib-table$/.test(n))
    .map((n) => ({ name: n, text: readFileSync(`${dir}/${n}`, 'utf8') }));
  const r = formatSchematicNetlist(files, 'needs annotation', `${basename(base)}.kicad_pro`);
  if (!r.ok) throw new Error(`netlist: ${r.error} ${'details' in r ? r.details : ''}`);
  writeFileSync(`${outPath}.net`, r.netlistText);
  return r.netlistText;
}

const request = {
  boardText: readFileSync(boardPath, 'utf8'),
  boardPath,
  boardUuid: '00000000-0000-0000-0000-000000000000',
  projectText: read(`${base}.kicad_pro`),
  rulesText: read(`${base}.kicad_dru`),
  rulesPath: `${base}.kicad_dru`,
  netlistText:
    netlistPath === 'ours' ? oursNetlist() : netlistPath ? readFileSync(netlistPath, 'utf8') : null,
  units: 'mm' as const,
  reportAllTrackErrors: false,
  testFootprints: netlistPath !== undefined,
  footprintLibraries: null as Awaited<ReturnType<typeof SnapshotFootprintLibraries>>,
};

await EMBEDDED_FILES.InitCodec();
const liveBoard = loadBoardForDrc(request);
const bds = liveBoard.GetDesignSettings();
const fpDir = process.env.DRC_FP_DIR;

if (fpDir) {
  const store = new FOOTPRINT_LIBRARY_STORE({
    footprintText: async (lib, name) =>
      readFileSync(`${fpDir}/${lib}.pretty/${name}.kicad_mod`, 'utf8'),
    flipLeftRight: () => false,
  } as ConstructorParameters<typeof FOOTPRINT_LIBRARY_STORE>[0]);

  for (const dir of readdirSync(fpDir).filter((d) => d.endsWith('.pretty'))) {
    const names = readdirSync(`${fpDir}/${dir}`)
      .filter((n) => n.endsWith('.kicad_mod'))
      .map((n) => n.replace(/\.kicad_mod$/, ''));
    store.AddGlobalLibrary(dir.replace(/\.pretty$/, ''), names);
  }

  request.footprintLibraries = await SnapshotFootprintLibraries(liveBoard, store);
}
const found: DRC_JOB_VIOLATION[] = [];
const t0 = performance.now();

await runDrcJob(request, {
  onPhase: (m) => process.stderr.write(`  ${m}\n`),
  onProgress: () => {},
  onViolation: (v) => found.push(v),
});

const sevName = (s: number): string =>
  s === RPT_SEVERITY_IGNORE
    ? 'ignore'
    : s === RPT_SEVERITY_WARNING
      ? 'warning'
      : s === RPT_SEVERITY_ERROR
        ? 'error'
        : `sev${s}`;

const out = found.map((v) => {
  const item = DRC_ITEM.Create(v.errorCode)!;
  return {
    type: item.GetSettingsKey(),
    severity: sevName(bds.GetSeverity(v.errorCode)),
    description: v.errorMessage,
    pos: { x: v.pos.x / 1e6, y: v.pos.y / 1e6 },
    layer: v.layer,
    rule: v.ruleName,
    items: v.ids.map((uuid) => ({ uuid })),
  };
});

writeFileSync(outPath, JSON.stringify({ violations: out }, null, 1));
process.stderr.write(
  `${out.length} raw violations in ${((performance.now() - t0) / 1000).toFixed(1)} s\n`,
);
