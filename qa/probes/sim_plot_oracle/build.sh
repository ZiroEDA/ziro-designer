#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Build the oracle: build.sh <output dir>. Then, as qa/probes/README.md says to run a wx probe:
#   <output dir>/sim_plot_oracle qa/data/eeschema/sim_plot/<name>.txt > qa/data/eeschema/sim_plot/<name>.out
set -euo pipefail
HERE=$(realpath "$(dirname "$0")"); K=${KICAD_SOURCE:-/home/akshay/kicad-reference}; OUT=$(realpath "$1")
FLAGS="-std=c++20 -O1 -w -ffunction-sections -I$OUT -I$HERE/stub -I$K/include -I$K/eeschema -I$K/eeschema/sim
 -I$K/libs/core/include -I$K/libs/kimath/include -I$K/libs/kiplatform/include -I$K/thirdparty/nlohmann_json
 -I$K/thirdparty/fmt/include $(wx-config --cxxflags)"
cd "$OUT"
# Copies, so that their quoted includes find the stubs and not the real headers beside them.
cp $K/eeschema/sim/sim_{plot_tab,tab,plot_colors}.{h,cpp} .
for f in "$HERE/oracle.cpp" $K/common/widgets/mathplot.cpp sim_{plot_tab,tab,plot_colors}.cpp \
         $K/eeschema/sim/spice_value.cpp $K/common/gal/color4d.cpp; do
  g++ $FLAGS -c "$f" -o "$(basename "$f" .cpp).o" &
done
for job in $(jobs -p); do wait "$job"; done
g++ -Wl,--gc-sections oracle.o mathplot.o sim_plot_tab.o sim_tab.o sim_plot_colors.o spice_value.o color4d.o \
  $(wx-config --libs core,base) -o sim_plot_oracle
