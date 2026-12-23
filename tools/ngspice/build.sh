#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 ZiroEDA and contributors.
#
# Link what configure.sh compiled into ngspice.mjs and ngspice.wasm. Usage:
#   build.sh <ngspice source dir> <build dir> <output dir>
# with emcc on PATH.
set -euo pipefail

HERE=$(realpath "$(dirname "$0")")
SRC=$(realpath "$1")
BUILD=$(realpath "$2")
mkdir -p "$3"
OUT=$(realpath "$3")
ICM=$BUILD/src/xspice/icm
GEN=$BUILD/ziro
CFLAGS="-O2 -sSUPPORT_LONGJMP=wasm -Wno-everything"
CMS="spice2poly analog digital xtradev xtraevt table" # the order of spinit

mkdir -p "$GEN"

# One table of the code models: what each .cm's dlmain.c would have exported.
{
  echo 'struct ziro_codemodel { const char* name; int num; SPICEdev** devs; int numUdns; Evt_Udn_Info_t** udns; };'
  for cm in $CMS; do
    cat "$ICM/$cm/cmextrn.h" "$ICM/$cm/udnextrn.h"
    printf 'static SPICEdev* devs_%s[] = {\n' "$cm"; cat "$ICM/$cm/cminfo.h"; echo 'NULL };'
    printf 'static Evt_Udn_Info_t* udns_%s[] = {\n' "$cm"; cat "$ICM/$cm/udninfo.h"; echo 'NULL };'
  done
  echo 'static const struct ziro_codemodel ziro_codemodels[] = {'
  for cm in $CMS; do
    echo "{ \"$cm.cm\", sizeof(devs_$cm)/sizeof(void*)-1, devs_$cm, sizeof(udns_$cm)/sizeof(void*)-1, udns_$cm },"
  done
  echo '{ NULL } };'
} > "$GEN/ziro_codemodels.h"

INC="-I$GEN -I$BUILD/src/include -I$SRC/src/include -I$SRC/src/spicelib/devices"
emcc $CFLAGS $INC -DSHARED_MODULE -c "$HERE/ziro_glue.c" -o "$GEN/ziro_glue.o"

# dlmain.c is mostly wrappers through which a .cm calls ngspice; linked in, they call it directly.
# What it has of its own starts at fopen_with_path().
{
  sed -n '/^#include/p;/^SPICEdev \*cmDEVices/q' "$SRC/src/xspice/icm/dlmain.c" | grep -v 'cmextrn\|udnextrn'
  echo '#include "ngspice/cmproto.h"'
  echo '#define cm_getvar cp_getvar' # as the wrapper's table has it (dev.c, coreInfo)
  sed -n '/^#define DFLT_BUF_SIZE/p;/^FILE \*fopen_with_path/,$p' "$SRC/src/xspice/icm/dlmain.c"
} > "$GEN/cm_helpers.c"
emcc $CFLAGS $INC -c "$GEN/cm_helpers.c" -o "$GEN/cm_helpers.o"

EXPORTS=_malloc,_free,_ngSpice_Command,_ngSpice_Circ,_ngSpice_CurPlot,_ngSpice_AllPlots
EXPORTS+=,_ngSpice_AllVecs,_ngGet_Vec_Info,_ngCM_Input_Path,_ngGet_Evt_NodeInfo,_ngSpice_AllEvtNodes

# The convenience libraries hold objects of the same name, so they are linked as objects.
find "$BUILD/src" -name '*.o' ! -path '*/icm/*' ! -path '*/cmpp/*' ! -name 'ngspice-*' > "$GEN/objects"
find "$ICM" \( -name cfunc.o -o -name ifspec.o -o -name udnfunc.o \) >> "$GEN/objects"

em++ $CFLAGS @"$GEN/objects" "$GEN/ziro_glue.o" "$GEN/cm_helpers.o" -o "$OUT/ngspice.mjs" \
  -sMODULARIZE -sEXPORT_ES6 -sEXPORT_NAME=createNgspice -sENVIRONMENT=web,worker,node \
  -sALLOW_MEMORY_GROWTH -sMAXIMUM_MEMORY=4GB -sINITIAL_MEMORY=32MB -sSTACK_SIZE=4MB \
  -sEXPORTED_FUNCTIONS=$EXPORTS \
  -sEXPORTED_RUNTIME_METHODS=FS,UTF8ToString,stringToNewUTF8,getValue,setValue,HEAPF64,HEAPU8 \
  -fwasm-exceptions -Wl,--error-limit=0 -sFORCE_FILESYSTEM ${EXTRA_LINK_FLAGS:-}

ls -l "$OUT"
