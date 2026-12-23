#pragma once
#include <sim/sim_types.h>
#include <wx/string.h>
struct SPICE_CIRCUIT_MODEL
{
    static SIM_TYPE CommandToSimType( const wxString& aCmd )
    {
        const wxString c = aCmd.Lower();
        if( c.StartsWith( ".ac" ) ) return ST_AC;
        if( c.StartsWith( ".dc" ) ) return ST_DC;
        if( c.StartsWith( ".tran" ) ) return ST_TRAN;
        if( c.StartsWith( ".noise" ) ) return ST_NOISE;
        if( c.StartsWith( ".sp" ) ) return ST_SP;
        if( c.StartsWith( "fft" ) ) return ST_FFT;
        return ST_UNKNOWN;
    }
};
