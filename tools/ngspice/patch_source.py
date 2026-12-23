#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 ZiroEDA and contributors.
"""The changes ngspice 42 needs to run in a browser worker. Usage: patch_source.py <source dir>.

Each edit must find its anchor exactly once, or be there already.
"""
import pathlib, sys

EDITS = [
    # Code models are linked in, not opened (ziro_glue.c).
    ('src/spicelib/devices/dev.c',
     'int load_opus(const char *name)\n{\n',
     'extern int ziro_static_codemodel(const char *name);\n\nint load_opus(const char *name)\n{\n'
     '    if (1) return ziro_static_codemodel(name);\n\n'),
    # A run ends its slice where ^C would have stopped it.
    ('src/frontend/outitf.c',
     'OUTstopnow(void)\n{\n    if (ft_intrpt || shouldstop) {',
     'OUTstopnow(void)\n{\n    extern int ziro_slice_over(void);\n\n'
     '    if (ziro_slice_over() || ft_intrpt || shouldstop) {'),
    # .measure statements wait for the whole run: upstream evaluates them when a run is
    # interrupted, on what there is, and not again when it is resumed.
    ('src/frontend/runcoms.c',
     '    if (!err && ft_curckt->ci_last_an && ft_curckt->ci_meas) {',
     '    if (!err && !ft_curckt->ci_inprogress && ft_curckt->ci_last_an && ft_curckt->ci_meas) {'),
    ('src/frontend/runcoms2.c',
     '        fprintf(cp_err, "simulation aborted\\n");\n        ft_curckt->ci_inprogress = FALSE;\n'
     '    } else {\n        ft_curckt->ci_inprogress = FALSE;\n',
     '        fprintf(cp_err, "simulation aborted\\n");\n        ft_curckt->ci_inprogress = FALSE;\n'
     '    } else {\n        ft_curckt->ci_inprogress = FALSE;\n'
     '        if (ft_curckt->ci_last_an && ft_curckt->ci_meas)\n'
     '            do_measure(ft_curckt->ci_last_an, FALSE);\n'),
    # musl's strtod sets EINVAL for text that is no number, which the lines after this expect to
    # see as endptr == parm; glibc leaves errno alone.
    ('src/spicelib/parser/inpgmod.c',
     '                if ((errno == ERANGE && dval == HUGE_VAL) || errno != 0) {',
     '                if (errno != 0 && endptr != parm) {'),
    # A resumed transient goes on as if it had not been paused: the minimum break it started with
    # (CKTdoJob has just cleared it; upstream sets the one of a build without XSPICE), and the
    # locals that only a start sets.
    ('src/spicelib/analysis/dctran.c',
     '        if(ckt->CKTminBreak==0) ckt->CKTminBreak=ckt->CKTmaxStep*5e-5;\n        firsttime=0;\n',
     '        if(ckt->CKTminBreak==0) ckt->CKTminBreak = 10.0 * ckt->CKTdelmin;\n        firsttime=0;\n'
     '        maxstepsize = MAX(ckt->CKTstep, ckt->CKTmaxStep);\n'
     '        have_autostop = cp_getvar("autostop", CP_BOOL, NULL, 0);\n'),
]

root = pathlib.Path(sys.argv[1])
for name, old, new in EDITS:
    path = root / name
    text = path.read_text(encoding='latin-1')
    if new in text:
        continue
    if text.count(old) != 1:
        sys.exit(f'{name}: anchor found {text.count(old)} times')
    path.write_text(text.replace(old, new), encoding='latin-1')
    print('patched', name)
