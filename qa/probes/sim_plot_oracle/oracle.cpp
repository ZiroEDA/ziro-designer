// SPDX-License-Identifier: GPL-3.0-or-later
// KiCad's own mathplot.cpp and sim_plot_tab.cpp, run through a scenario and drawn on a wxDC that
// records each call instead of painting. qa/unittests/eeschema/sim/sim_plot_tab.test.ts runs the
// same scenario through ours. See build.sh.
#include <wx/wx.h>
#include <wx/dc.h>
#include <clocale>
#include <cstdio>
#include <fstream>
#include <iostream>
#include <sstream>
#include "sim_plot_tab.h"

// The rest of KiCad these files link against.
#include <locale_io.h>
LOCALE_IO::LOCALE_IO() {}
LOCALE_IO::~LOCALE_IO() {}
void kimathLogOverflow( double, const char* ) {}

static wxString hex( const wxColour& c )
{
    return wxString::Format( "%02x%02x%02x", c.Red(), c.Green(), c.Blue() );
}

class REC_IMPL : public wxDCImpl
{
public:
    REC_IMPL( wxDC* aOwner, int w, int h ) : wxDCImpl( aOwner ), m_w( w ), m_h( h ) { m_ok = true; }

    wxString pen() const
    {
        return wxString::Format( "pen=%s/%d/%d", hex( m_pen.GetColour() ), m_pen.GetWidth(), (int) m_pen.GetStyle() - 100 );
    }
    wxString brush() const
    {
        return m_brush.IsTransparent() ? wxString( "brush=none" ) : "brush=" + hex( m_brush.GetColour() );
    }
    void out( const wxString& s ) const { printf( "%s\n", s.utf8_str().data() ); }

    bool CanDrawBitmap() const override { return true; }
    bool CanGetTextExtent() const override { return true; }
    void DoGetSize( int* w, int* h ) const override { if( w ) *w = m_w; if( h ) *h = m_h; }
    void DoGetSizeMM( int* w, int* h ) const override { DoGetSize( w, h ); }
    int GetDepth() const override { return 24; }
    wxSize GetPPI() const override { return wxSize( 96, 96 ); }
    void SetFont( const wxFont& f ) override { m_font = f; }
    void SetPen( const wxPen& p ) override { m_pen = wxPen( p.GetColour(), p.GetWidth(), p.GetStyle() ); }
    void SetBrush( const wxBrush& b ) override { m_brush = b; }
    void SetBackground( const wxBrush& b ) override {}
    void SetBackgroundMode( int ) override {}
    void SetPalette( const wxPalette& ) override {}
    void SetLogicalFunction( wxRasterOperationMode ) override {}
    wxCoord GetCharHeight() const override { return 14; }
    wxCoord GetCharWidth() const override { return 7; }
    void DoGetTextExtent( const wxString& s, wxCoord* x, wxCoord* y, wxCoord* d, wxCoord* e, const wxFont* ) const override
    {
        if( x ) *x = 7 * (int) s.length();
        if( y ) *y = s.empty() ? 0 : 14;
        if( d ) *d = 0;
        if( e ) *e = 0;
    }
    void Clear() override {}
    void DoSetClippingRegion( wxCoord x, wxCoord y, wxCoord w, wxCoord h ) override
    {
        out( wxString::Format( "clip %d %d %d %d", x, y, w, h ) );
    }
    void DestroyClippingRegion() override { out( "unclip" ); }
    void DoSetDeviceClippingRegion( const wxRegion& ) override {}
    bool DoFloodFill( wxCoord, wxCoord, const wxColour&, wxFloodFillStyle ) override { return false; }
    bool DoGetPixel( wxCoord, wxCoord, wxColour* ) const override { return false; }
    void DoDrawPoint( wxCoord x, wxCoord y ) override { out( wxString::Format( "point %d %d ", x, y ) + pen() ); }
    void DoDrawLine( wxCoord a, wxCoord b, wxCoord c, wxCoord d ) override
    {
        out( wxString::Format( "line %d %d %d %d ", a, b, c, d ) + pen() );
    }
    void DoDrawArc( wxCoord, wxCoord, wxCoord, wxCoord, wxCoord, wxCoord ) override {}
    void DoDrawEllipticArc( wxCoord, wxCoord, wxCoord, wxCoord, double, double ) override {}
    void DoDrawRectangle( wxCoord a, wxCoord b, wxCoord c, wxCoord d ) override
    {
        out( wxString::Format( "rect %d %d %d %d ", a, b, c, d ) + pen() + " " + brush() );
    }
    void DoDrawRoundedRectangle( wxCoord, wxCoord, wxCoord, wxCoord, double ) override {}
    void DoDrawEllipse( wxCoord, wxCoord, wxCoord, wxCoord ) override {}
    void DoCrossHair( wxCoord, wxCoord ) override {}
    void DoDrawIcon( const wxIcon&, wxCoord, wxCoord ) override {}
    void DoDrawBitmap( const wxBitmap&, wxCoord, wxCoord, bool ) override {}
    void DoDrawText( const wxString& t, wxCoord x, wxCoord y ) override
    {
        out( wxString::Format( "text %d %d %s [%s]", x, y, hex( m_textForegroundColour ), t ) );
    }
    void DoDrawRotatedText( const wxString&, wxCoord, wxCoord, double ) override {}
    bool DoBlit( wxCoord, wxCoord, wxCoord, wxCoord, wxDC*, wxCoord, wxCoord, wxRasterOperationMode, bool, wxCoord, wxCoord ) override { return false; }
    wxString points( int n, const wxPoint* p ) const
    {
        wxString s;
        for( int i = 0; i < n; i++ )
            s += wxString::Format( " %d,%d", p[i].x, p[i].y );
        return s;
    }
    void DoDrawLines( int n, const wxPoint p[], wxCoord, wxCoord ) override { out( "lines " + pen() + points( n, p ) ); }
    void DoDrawPolygon( int n, const wxPoint p[], wxCoord, wxCoord, wxPolygonFillMode ) override
    {
        out( "polygon " + pen() + " " + brush() + points( n, p ) );
    }

private:
    int m_w, m_h;
};

class REC_DC : public wxDC
{
public:
    REC_DC( int w, int h ) : wxDC( new REC_IMPL( this, w, h ) ) {}
};

// The scenario's data: plain arithmetic, so both sides compute the same doubles.
static void makeData( const std::string& xKind, double x0, double dx, const std::string& yKind, double amp,
                      int period, int n, int sweep, std::vector<double>& xs, std::vector<double>& ys )
{
    double x = x0;

    for( int i = 0; i < n; i++ )
    {
        int k = sweep > 0 ? i % sweep : i;

        if( k == 0 ) x = x0;
        else if( xKind == "lin" ) x = x0 + k * dx;
        else x = x * dx;

        double t = (double) ( k % period ) / period;
        double y = 0;

        if( yKind == "tri" ) y = amp * ( t < 0.5 ? 4 * t - 1 : 3 - 4 * t );
        else if( yKind == "step" ) y = t < 0.5 ? 0 : amp;
        else if( yKind == "decay" ) y = amp / ( 1 + k * k / (double) period );
        else if( yKind == "holes" ) y = k % 7 == 3 ? NAN : k % 11 == 5 ? INFINITY : amp * t;
        else if( yKind == "zero" ) y = 0;

        if( sweep > 0 ) y *= 1 + i / sweep;

        xs.push_back( x );
        ys.push_back( y );
    }
}

class APP : public wxApp
{
public:
    bool OnInit() override
    {
        setlocale( LC_CTYPE, "" );
        wxSetAssertHandler( nullptr ); // as a release build
        std::ifstream in( argv[1].utf8_str().data() );
        std::string   line;
        wxFrame*      frame = new wxFrame( nullptr, wxID_ANY, "x" );
        SIM_PLOT_TAB* tab = nullptr;
        int           w = 0, h = 0;

        SIM_PLOT_COLORS::FillDefaultColorList( false );

        auto mouse = [&]( wxEventType type, int x, int y, bool left, bool middle )
        {
            wxMouseEvent e( type );
            e.SetX( x ); e.SetY( y ); e.SetLeftDown( left ); e.SetMiddleDown( middle );
            e.SetEventObject( tab->GetPlotWin() );
            tab->GetPlotWin()->GetEventHandler()->ProcessEvent( e );
        };
        auto menu = [&]( int id )
        {
            wxCommandEvent e( wxEVT_MENU, id );
            tab->GetPlotWin()->GetEventHandler()->ProcessEvent( e );
        };

        while( std::getline( in, line ) )
        {
            std::istringstream s( line );
            std::string        op;

            if( !( s >> op ) || op[0] == '#' )
                continue;

            printf( "> %s\n", line.c_str() );

            if( op == "dark" ) { int d; s >> d; SIM_PLOT_COLORS::FillDefaultColorList( d ); }
            else if( op == "tab" )
            {
                std::string cmd;
                std::getline( s >> std::ws, cmd );
                tab = new SIM_PLOT_TAB( wxString::FromUTF8( cmd ), frame );
            }
            else if( op == "size" )
            {
                s >> w >> h;
                tab->GetPlotWin()->SetSize( w, h );
                wxSizeEvent e( wxSize( w, h ) );
                tab->GetPlotWin()->GetEventHandler()->ProcessEvent( e );
                wxSize got = tab->GetPlotWin()->GetClientSize();
                if( got != wxSize( w, h ) ) printf( "BAD SIZE %d %d\n", got.x, got.y );
            }
            else if( op == "trace" )
            {
                std::string name, xk, yk; int type, period, n, sweeps, size, multi; double x0, dx, amp;
                s >> name >> type >> xk >> x0 >> dx >> yk >> amp >> period >> n >> sweeps >> size >> multi;
                std::vector<double> xs, ys;
                makeData( xk, x0, dx, yk, amp, period, n, sweeps > 1 ? size : 0, xs, ys );
                TRACE* t = tab->GetOrAddTrace( name, type );
                tab->SetTraceData( t, xs, ys, sweeps, size < 0 ? std::numeric_limits<size_t>::max() : size, multi,
                                   multi == 2 ? std::vector<wxString>{ "R1=1k", "R1=2k" } : std::vector<wxString>{} );
            }
            else if( op == "reset" ) { int x; s >> x; tab->ResetScales( x ); }
            else if( op == "grid" ) { int x; s >> x; tab->ShowGrid( x ); }
            else if( op == "legend" ) { int x, y; s >> x >> y; tab->ShowLegend( true ); tab->SetLegendPosition( { x, y } ); }
            else if( op == "dotted" ) { int x; s >> x; tab->SetDottedSecondary( x ); }
            else if( op == "scale" )
            {
                int axis, lock; double lo, hi;
                s >> axis >> lock >> lo >> hi;
                if( axis == 1 ) tab->SetY1Scale( lock, lo, hi );
                if( axis == 2 ) tab->SetY2Scale( lock, lo, hi );
                if( axis == 3 ) tab->SetY3Scale( lock, lo, hi );
            }
            else if( op == "cursor" || op == "uncursor" || op == "cursorx" || op == "del" )
            {
                std::string name; int type, id = 0; double x = 0;
                s >> name >> type >> id >> x;
                TRACE* t = tab->GetTrace( name, type );
                if( op == "cursor" ) tab->EnableCursor( t, id, name );
                else if( op == "uncursor" ) tab->DisableCursor( t, id );
                else if( op == "cursorx" ) t->GetCursor( id )->SetCoordX( x );
                else tab->DeleteTrace( t );
            }
            else if( op == "wheel" )
            {
                int rot, x, y, horizontal; std::string mod;
                s >> rot >> x >> y >> mod >> horizontal;
                wxMouseEvent e( wxEVT_MOUSEWHEEL );
                e.SetX( x ); e.SetY( y ); e.m_wheelRotation = rot; e.m_wheelDelta = 120;
                e.m_wheelAxis = horizontal ? wxMOUSE_WHEEL_HORIZONTAL : wxMOUSE_WHEEL_VERTICAL;
                e.SetControlDown( mod == "ctrl" ); e.SetShiftDown( mod == "shift" ); e.SetAltDown( mod == "alt" );
                tab->GetPlotWin()->GetEventHandler()->ProcessEvent( e );
            }
            else if( op == "actions" )
            {
                SIM_PREFERENCES p; int a, b, c, d, e;
                s >> a >> b >> c >> d >> e;
                using A = SIM_MOUSE_WHEEL_ACTION;
                p.mouse_wheel_actions = { (A) a, (A) b, (A) c, (A) d, (A) e };
                tab->ApplyPreferences( p );
            }
            else if( op == "down" ) { int x, y; s >> x >> y; mouse( wxEVT_LEFT_DOWN, x, y, true, false ); }
            else if( op == "drag" ) { int x, y; s >> x >> y; mouse( wxEVT_MOTION, x, y, true, false ); }
            else if( op == "up" ) { int x, y; s >> x >> y; mouse( wxEVT_LEFT_UP, x, y, false, false ); }
            else if( op == "dclick" ) { int x, y; s >> x >> y; mouse( wxEVT_LEFT_DCLICK, x, y, true, false ); }
            else if( op == "mdown" ) { int x, y; s >> x >> y; mouse( wxEVT_MIDDLE_DOWN, x, y, false, true ); }
            else if( op == "mdrag" ) { int x, y; s >> x >> y; mouse( wxEVT_MOTION, x, y, false, true ); }
            else if( op == "menu" ) { int id; s >> id; menu( 2000 + id ); }
            else if( op == "locky" ) { int x; s >> x; tab->GetPlotWin()->LockY( x ); }
            else if( op == "language" ) tab->OnLanguageChanged();
            else if( op == "plot" )
            {
                mpWindow* win = tab->GetPlotWin();
                REC_DC    dc( w, h );
                win->SetScr( w, h );
                dc.SetTextForeground( win->GetForegroundColour() );

                for( unsigned i = 0; i < win->CountAllLayers(); i++ )
                    win->GetLayer( i )->Plot( dc, *win );

                printf( "labels %s|%s|%s|%s units %s|%s|%s|%s\n", tab->GetLabelX().utf8_str().data(),
                        tab->GetLabelY1().utf8_str().data(), tab->GetLabelY2().utf8_str().data(),
                        tab->GetLabelY3().utf8_str().data(), tab->GetUnitsX().utf8_str().data(),
                        tab->GetUnitsY1().utf8_str().data(), tab->GetUnitsY2().utf8_str().data(),
                        tab->GetUnitsY3().utf8_str().data() );
                printf( "view %.12g %.12g %.12g %.12g undo %d %d\n", win->GetPosX(), win->GetPosY(), win->GetScaleX(),
                        win->GetScaleY(), win->UndoZoomStackSize(), win->RedoZoomStackSize() );

                for( const auto& [id, t] : tab->GetTraces() )
                    for( auto& [cid, c] : t->GetCursors() )
                        if( c )
                            printf( "cursor %s %d %.10g %.10g\n", id.utf8_str().data(), cid, c->GetCoords().x, c->GetCoords().y );
            }
            else printf( "UNKNOWN %s\n", op.c_str() );
        }

        fflush( stdout );
        _exit( 0 );
    }
};
wxIMPLEMENT_APP( APP );
