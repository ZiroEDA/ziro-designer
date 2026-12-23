// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/*
 * What a browser worker needs around libngspice's shared-library API (sharedspice.h).
 *
 * - The callbacks of ngSpice_Init, handed to JavaScript as Module.onSendChar, onSendStat and
 *   onControlledExit.
 * - The code models, linked in: there is no dlopen() here, so dev.c's load_opus() asks
 *   ziro_static_codemodel() by file name.
 * - Slices. KiCad runs `bg_run` on a thread and stops it with `bg_halt`. A worker has the one
 *   thread, and cannot hear a message while it computes, so a run pauses itself every so often
 *   (ngspice's own E_PAUSE, as after ^C) and the worker resumes it once it has read its queue.
 */
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>

#include "ngspice/ngspice.h"
#include "ngspice/devdefs.h"
#include "ngspice/evtudn.h"
#include "ngspice/fteext.h"
#include "ngspice/ftedefs.h"
#include "ngspice/cktdefs.h"
#include "ngspice/tskdefs.h"
#include "ngspice/jobdefs.h"
#include "ngspice/sharedspice.h"
#include "ziro_codemodels.h"

/* Last: it brings stdbool.h, and ngspice's own bool, in its structures, is an int. */
#include <emscripten.h>

extern int add_device( int n, SPICEdev** devs, int flag );
extern int add_udn( int n, Evt_Udn_Info_t** udns );

EM_JS( void, js_send_char, ( const char* s ), { Module.onSendChar?.( UTF8ToString( s ) ); } )
EM_JS( void, js_send_stat, ( const char* s ), { Module.onSendStat?.( UTF8ToString( s ) ); } )
EM_JS( void, js_controlled_exit, ( int status, int immediate, int quit ),
       { Module.onControlledExit?.( status, !!immediate, !!quit ); } )

static double sliceMs = 0;    /* 0: run to the end */
static double sliceEnd = 0;
static int    pauseNoise = 0; /* between a slice's end and the next one's first point */

/* What a pause and a resume print, which a run that was never paused would not have. */
static int isPauseNoise( const char* aText )
{
    static const char* const lines[] = {
        "doAnalyses: pause requested", "run simulation interrupted", "simulation interrupted",
        "Doing analysis at TEMP", "Override trtol", "Reducing trtol to 1",
    };

    const char* text = strchr( aText, ' ' ); /* past "stdout " or "stderr " */

    if( !text || !text[1] )
        return 1;

    for( size_t i = 0; i < sizeof( lines ) / sizeof( lines[0] ); i++ )
    {
        if( !strncmp( text + 1, lines[i], strlen( lines[i] ) ) )
            return 1;
    }

    return 0;
}

static int cbSendChar( char* aText, int aId, void* aUser )
{
    if( !pauseNoise || !isPauseNoise( aText ) )
        js_send_char( aText );

    return 0;
}

static int cbSendStat( char* aText, int aId, void* aUser )
{
    js_send_stat( aText );
    return 0;
}

static int cbControlledExit( int aStatus, NG_BOOL aImmediate, NG_BOOL aQuit, int aId, void* aUser )
{
    js_controlled_exit( aStatus, aImmediate, aQuit );
    return 0;
}

/* From OUTstopnow() (outitf.c), which every analysis asks at every point. */
int ziro_slice_over( void )
{
    pauseNoise = 0;

    if( sliceMs <= 0 || emscripten_get_now() < sliceEnd )
        return 0;

    /* DCtran() takes a resume at time zero for a new run, and starts another plot. */
    CKTcircuit* ckt = ft_curckt->ci_ckt;

    if( ( ckt->CKTmode & MODETRAN ) && ckt->CKTtime == 0 )
        return 0;

    pauseNoise = 1;
    return 1;
}

/* From load_opus() (dev.c): 0 when loaded, as that returns. */
int ziro_static_codemodel( const char* aName )
{
    const char* base = strrchr( aName, '/' );
    base = base ? base + 1 : aName;

    for( const struct ziro_codemodel* cm = ziro_codemodels; cm->name; cm++ )
    {
        if( !strcmp( cm->name, base ) )
        {
            add_device( cm->num, cm->devs, 1 );
            add_udn( cm->numUdns, cm->udns );
            return 0;
        }
    }

    printf( "Error opening code model \"%s\": not built in\n", aName );
    return 1;
}

EMSCRIPTEN_KEEPALIVE int ziro_init( void )
{
    /* The spinit that ngspice installs, less OSDI and the thread count. */
    mkdir( "/ngspice", 0777 );
    FILE* f = fopen( "/ngspice/spinit", "w" );

    fputs( "* Standard ngspice init file\nalias exit quit\nalias acct rusage all\n"
           "set x11lineararcs\nunset osdi_enabled\n", f );

    for( const struct ziro_codemodel* cm = ziro_codemodels; cm->name; cm++ )
        fprintf( f, "codemodel %s\n", cm->name );

    fclose( f );
    setenv( "SPICE_SCRIPTS", "/ngspice", 1 );

    return ngSpice_Init( cbSendChar, cbSendStat, cbControlledExit, NULL, NULL, NULL, NULL );
}

EMSCRIPTEN_KEEPALIVE int ziro_in_progress( void )
{
    return ft_curckt && ft_curckt->ci_inprogress;
}

/*
 * Start (aResume 0) or go on with the circuit's run for about aSliceMs. Returns whether it has
 * more to do. ngspice cannot pause a deck of several analyses - its resume would start them all
 * again - so that one runs to the end.
 */
EMSCRIPTEN_KEEPALIVE int ziro_run( int aResume, double aSliceMs )
{
    TSKtask* task = ft_curckt ? ft_curckt->ci_defTask : NULL;

    sliceMs = task && task->jobs && !task->jobs->JOBnextJob ? aSliceMs : 0;
    sliceEnd = emscripten_get_now() + sliceMs;
    pauseNoise = aResume;

    ngSpice_Command( aResume ? "resume" : "run" );

    /* Not every error leaves by a pause */
    int more = pauseNoise && sliceMs > 0 && ziro_in_progress();

    sliceMs = 0;
    pauseNoise = 0;
    return more;
}
