// What sim_tab.cpp and sim_plot_tab.cpp take from the simulator's headers.
#pragma once
#include <gal/color4d.h>
#include <wx/settings.h>
#include <math/util.h>
#include "spice_value.h"
using KIGFX::COLOR4D;
struct NETLIST_EXPORTER_SPICE { enum { OPTION_DEFAULT_FLAGS = 0 }; };
namespace KIUI
{
inline wxFont GetStatusFont( wxWindow* w ) { return w->GetFont(); }
inline wxFont GetControlFont( wxWindow* w ) { return w->GetFont(); }
}
