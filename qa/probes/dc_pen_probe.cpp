// SPDX-License-Identifier: GPL-3.0-or-later
// How wxGTK's wxDC paints what mathplot.cpp draws: odd and even widths, dotted and dashed pens,
// a rectangle's edge, and text extents of the fonts the plot uses.
#include <wx/wx.h>
#include <wx/dcmemory.h>
#include <cstdio>

static void row( wxImage& img, int y, int n )
{
    for( int x = 0; x < n; x++ )
        printf( "%3d ", img.GetRed( x, y ) );
    printf( "\n" );
}

class APP : public wxApp
{
public:
    bool OnInit() override
    {
        struct { const char* name; int w; wxPenStyle s; } pens[] = {
            { "solid1", 1, wxPENSTYLE_SOLID }, { "solid2", 2, wxPENSTYLE_SOLID },
            { "dot1", 1, wxPENSTYLE_DOT }, { "dot2", 2, wxPENSTYLE_DOT },
            { "longdash1", 1, wxPENSTYLE_LONG_DASH } };

        for( auto& p : pens )
        {
            wxBitmap bmp( 80, 20 );
            wxMemoryDC dc( bmp );
            dc.SetBackground( *wxBLACK_BRUSH );
            dc.Clear();
            dc.SetPen( wxPen( *wxWHITE, p.w, p.s ) );
            dc.DrawLine( 4, 8, 70, 8 );
            dc.SelectObject( wxNullBitmap );
            wxImage img = bmp.ConvertToImage();
            printf( "%s\n", p.name );
            for( int y = 6; y <= 9; y++ )
                row( img, y, 46 );
        }

        {
            wxBitmap bmp( 20, 20 );
            wxMemoryDC dc( bmp );
            dc.SetBackground( *wxBLACK_BRUSH );
            dc.Clear();
            dc.SetPen( *wxWHITE_PEN );
            dc.SetBrush( *wxTRANSPARENT_BRUSH );
            dc.DrawRectangle( 3, 3, 8, 6 );
            wxPoint tri[3] = { { 12, 12 }, { 18, 12 }, { 15, 18 } };
            dc.SetBrush( *wxWHITE_BRUSH );
            dc.DrawPolygon( 3, tri );
            dc.SelectObject( wxNullBitmap );
            wxImage img = bmp.ConvertToImage();
            printf( "rect 3,3 8x6 and polygon\n" );
            for( int y = 1; y < 20; y++ )
                row( img, y, 20 );
        }

        wxBitmap bmp( 20, 20 );
        wxMemoryDC dc( bmp );
        wxFont   gui = wxSystemSettings::GetFont( wxSYS_DEFAULT_GUI_FONT );
        wxFont   fonts[] = { *wxNORMAL_FONT, *wxSMALL_FONT, gui };
        for( wxFont& f : fonts )
        {
            dc.SetFont( f );
            wxSize a = dc.GetTextExtent( "100" ), b = dc.GetTextExtent( "Voltage (V)" );
            printf( "font %s %dpt: '100' %dx%d 'Voltage (V)' %dx%d\n",
                    f.GetFaceName().utf8_str().data(), f.GetPointSize(), a.x, a.y, b.x, b.y );
        }
        return false;
    }
};
wxIMPLEMENT_APP( APP );
