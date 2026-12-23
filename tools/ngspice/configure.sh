#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 ZiroEDA and contributors.
#
# Configure and compile ngspice's objects with Emscripten. Usage:
#   configure.sh <ngspice source dir> <build dir>
# with emcc on PATH. build.sh links the result.
#
# KiCad's libngspice, less what a browser worker cannot have: no threads (the worker is the
# background thread), no OpenMP, no OSDI (it dlopen()s compiled Verilog-A).
set -euo pipefail

SRC=$(realpath "$1")
HERE=$(realpath "$(dirname "$0")")
mkdir -p "$2"
cd "$2"

python3 "$HERE/patch_source.py" "$SRC"

CFLAGS="-O2 -sSUPPORT_LONGJMP=wasm -Wno-everything"

[ -f config.status ] || \
ac_cv_lib_pthread_pthread_create=no ac_cv_func_malloc_0_nonnull=yes ac_cv_func_realloc_0_nonnull=yes \
emconfigure "$SRC/configure" --host=wasm32-unknown-emscripten --build="$("$SRC/config.guess")" \
  --with-ngshared --enable-xspice --enable-cider --enable-klu --disable-openmp --disable-osdi \
  --disable-debug --without-x --with-readline=no --disable-shared --enable-static \
  CFLAGS="$CFLAGS" CC_FOR_BUILD=gcc CPPFLAGS=-DHAVE_LIBPTHREAD=1

# The .cm code models are shared objects upstream; -k carries on past linking them, since only
# their objects are wanted here.
#
# HAVE_LIBPTHREAD: sharedspice.c, alloc.c and dvec.c do not compile without a mutex type;
# Emscripten's pthread calls are stand-ins when it builds without threads.
#
# STATIC: --with-ngshared makes every directory compile with libtool -shared, which this target
# has no answer to.
# The code models ask for cmpp by a path that is only right when it is not cross-compiled.
CMPP=$PWD/src/xspice/cmpp/build/cmpp
emmake make -k -j"${JOBS:-4}" V=0 STATIC=-static cmpp="$CMPP" CMPP="$CMPP" || true
