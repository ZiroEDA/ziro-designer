// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The workspace bridge answers another origin with the user's decrypted project list, so the two
 * pure halves of its guard are pinned here: which origins may ask, and which messages are
 * requests at all. Every expectation is written out, never computed by the code under test.
 */
import { describe, expect, it } from 'vitest';
import {
  BRIDGE_PROTOCOL,
  AVATAR_MAX,
  THUMB_SIDE_MAX,
  originAllowed,
  parseEnvelope,
  parseOrigins,
} from '@ziroeda/designer/src/workspace_bridge/protocol.js';

const WS = 'https://workspace.ziroeda.com';
const UID = '11111111-2222-3333-4444-555555555555';
const USER = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const env = (request: unknown, id = 7) => ({ zw: BRIDGE_PROTOCOL, id, request });

describe('who may ask', () => {
  it('admits the configured origin exactly', () => {
    expect(originAllowed(WS, [WS])).toBe(true);
  });

  it('refuses a look-alike that a prefix or suffix test would admit', () => {
    expect(originAllowed('https://workspace.ziroeda.com.evil.example', [WS])).toBe(false);
    expect(originAllowed('https://evilworkspace.ziroeda.com', [WS])).toBe(false);
    expect(originAllowed('http://workspace.ziroeda.com', [WS])).toBe(false);
    expect(originAllowed('https://workspace.ziroeda.com:8443', [WS])).toBe(false);
  });

  it('refuses the opaque origin and the empty one', () => {
    expect(originAllowed('null', [WS, 'null'])).toBe(false);
    expect(originAllowed('', [WS, ''])).toBe(false);
  });

  it('admits loopback only when asked to, and only over http loopback', () => {
    expect(originAllowed('http://127.0.0.1:5300', [WS])).toBe(false);
    expect(originAllowed('http://127.0.0.1:5300', [WS], true)).toBe(true);
    expect(originAllowed('http://localhost:5300', [WS], true)).toBe(true);
    expect(originAllowed('http://localhost', [WS], true)).toBe(true);
    expect(originAllowed('https://127.0.0.1.evil.example', [WS], true)).toBe(false);
    expect(originAllowed('http://localhost.evil.example', [WS], true)).toBe(false);
  });
});

describe('the allowed-origins setting', () => {
  it('splits, trims and keeps bare origins', () => {
    expect(parseOrigins(' https://workspace.ziroeda.com , http://127.0.0.1:5300')).toEqual([
      'https://workspace.ziroeda.com',
      'http://127.0.0.1:5300',
    ]);
  });

  it('drops what could never match a message origin', () => {
    expect(parseOrigins('https://workspace.ziroeda.com/,https://a.example/path,,nonsense')).toEqual(
      [],
    );
    expect(parseOrigins(undefined)).toEqual([]);
  });
});

describe('what counts as a request', () => {
  it('takes a well-formed request and keeps its id', () => {
    expect(parseEnvelope(env({ op: 'projects' }, 42))).toEqual({
      zw: 1,
      id: 42,
      request: { op: 'projects' },
    });
  });

  it("takes the request for the Learn guide's progress", () => {
    expect(parseEnvelope(env({ op: 'learning' }, 7))?.request).toEqual({ op: 'learning' });
  });

  it('drops another protocol, a missing id, and a non-object', () => {
    expect(parseEnvelope({ zw: 2, id: 1, request: { op: 'projects' } })).toBeNull();
    expect(parseEnvelope({ zw: 1, request: { op: 'projects' } })).toBeNull();
    expect(parseEnvelope({ zw: 1, id: 1.5, request: { op: 'projects' } })).toBeNull();
    expect(parseEnvelope('projects')).toBeNull();
    expect(parseEnvelope(null)).toBeNull();
  });

  it('drops an operation it does not know', () => {
    expect(parseEnvelope(env({ op: 'eval', code: '1' }))).toBeNull();
    expect(parseEnvelope(env({ op: 'constructor' }))).toBeNull();
  });

  it('wants a real uid wherever a project is named', () => {
    expect(parseEnvelope(env({ op: 'sharing', uid: UID }))?.request).toEqual({
      op: 'sharing',
      uid: UID,
    });
    expect(parseEnvelope(env({ op: 'sharing', uid: '../other' }))).toBeNull();
    expect(parseEnvelope(env({ op: 'delete' }))).toBeNull();
    expect(parseEnvelope(env({ op: 'prepareOpen', uid: 42 }))).toBeNull();
  });

  it('takes a preview or a download for one real uid and nothing else', () => {
    expect(parseEnvelope(env({ op: 'preview', uid: UID, extra: 1 }))?.request).toEqual({
      op: 'preview',
      uid: UID,
    });
    expect(parseEnvelope(env({ op: 'download', uid: UID }))?.request).toEqual({
      op: 'download',
      uid: UID,
    });
    expect(parseEnvelope(env({ op: 'preview', uid: 'not-a-uid' }))).toBeNull();
    expect(parseEnvelope(env({ op: 'download' }))).toBeNull();
  });

  it('lists the Recycle Bin, and restores or deletes for good one real uid', () => {
    expect(parseEnvelope(env({ op: 'binned', uid: UID }))?.request).toEqual({ op: 'binned' });
    for (const op of ['restore', 'purge']) {
      expect(parseEnvelope(env({ op, uid: UID }))?.request).toEqual({ op, uid: UID });
      expect(parseEnvelope(env({ op, uid: 'nope' }))).toBeNull();
      expect(parseEnvelope(env({ op }))).toBeNull();
    }
  });

  it('locks or unlocks one real uid, and says which as a boolean', () => {
    expect(parseEnvelope(env({ op: 'lock', uid: UID, locked: true, extra: 1 }))?.request).toEqual({
      op: 'lock',
      uid: UID,
      locked: true,
    });
    expect(parseEnvelope(env({ op: 'lock', uid: UID, locked: false }))?.request).toEqual({
      op: 'lock',
      uid: UID,
      locked: false,
    });
    // "false" as text would be truthy to anything that tested it loosely
    expect(parseEnvelope(env({ op: 'lock', uid: UID, locked: 'false' }))).toBeNull();
    expect(parseEnvelope(env({ op: 'lock', uid: UID }))).toBeNull();
    expect(parseEnvelope(env({ op: 'lock', uid: 'nope', locked: true }))).toBeNull();
  });

  it('archives or unarchives one real uid, and says which as a boolean', () => {
    expect(parseEnvelope(env({ op: 'archive', uid: UID, archived: true, x: 1 }))?.request).toEqual({
      op: 'archive',
      uid: UID,
      archived: true,
    });
    expect(parseEnvelope(env({ op: 'archive', uid: UID, archived: false }))?.request).toEqual({
      op: 'archive',
      uid: UID,
      archived: false,
    });
    expect(parseEnvelope(env({ op: 'archive', uid: UID, archived: 'true' }))).toBeNull();
    expect(parseEnvelope(env({ op: 'archive', uid: UID, locked: true }))).toBeNull();
    expect(parseEnvelope(env({ op: 'archive', uid: 'nope', archived: true }))).toBeNull();
  });

  it('reads folders: a name as a team name is bounded, a description as an introduction', () => {
    const req = (r: unknown) => parseEnvelope(env(r))?.request ?? null;
    expect(req({ op: 'folders', x: 1 })).toEqual({ op: 'folders' });
    expect(req({ op: 'folderCreate', name: '  Boards ', description: 'd', team: null })).toEqual({
      op: 'folderCreate',
      name: 'Boards',
      description: 'd',
      team: null,
    });
    expect(req({ op: 'folderCreate', name: 'T', description: '', team: UID })).toMatchObject({
      team: UID,
    });
    expect(req({ op: 'folderCreate', name: '   ', description: '', team: null })).toBeNull();
    expect(
      req({ op: 'folderCreate', name: 'x'.repeat(65), description: '', team: null }),
    ).toBeNull();
    expect(
      req({ op: 'folderCreate', name: 'x'.repeat(64), description: '', team: null }),
    ).not.toBeNull();
    expect(
      req({ op: 'folderCreate', name: 'T', description: 'd'.repeat(201), team: null }),
    ).toBeNull();
    expect(req({ op: 'folderCreate', name: 'T', description: '', team: 'my-team' })).toBeNull();
    expect(req({ op: 'folderCreate', name: 'T', description: '' })).toBeNull();
    expect(req({ op: 'folderUpdate', id: UID, name: ' N ', description: '' })).toEqual({
      op: 'folderUpdate',
      id: UID,
      name: 'N',
      description: '',
    });
    expect(req({ op: 'folderUpdate', id: 'nope', name: 'N', description: '' })).toBeNull();
    expect(req({ op: 'folderDelete', id: UID })).toEqual({ op: 'folderDelete', id: UID });
    expect(req({ op: 'folderDelete', id: '../x' })).toBeNull();
  });

  it('moves real uids into a folder or back to the top, and a team move may name its folder', () => {
    const req = (r: unknown) => parseEnvelope(env(r))?.request ?? null;
    expect(req({ op: 'projectFolder', uids: [UID], folder: USER })).toEqual({
      op: 'projectFolder',
      uids: [UID],
      folder: USER,
    });
    expect(req({ op: 'projectFolder', uids: [UID], folder: null })).toMatchObject({ folder: null });
    expect(req({ op: 'projectFolder', uids: [], folder: null })).toBeNull();
    expect(req({ op: 'projectFolder', uids: [UID, 'x'], folder: null })).toBeNull();
    expect(req({ op: 'projectFolder', uids: Array(201).fill(UID), folder: null })).toBeNull();
    expect(req({ op: 'projectFolder', uids: [UID] })).toBeNull();
    expect(req({ op: 'projectTeam', uids: [UID], team: USER, folder: UID })).toEqual({
      op: 'projectTeam',
      uids: [UID],
      team: USER,
      folder: UID,
    });
    expect(req({ op: 'projectTeam', uids: [UID], team: USER })).toEqual({
      op: 'projectTeam',
      uids: [UID],
      team: USER,
    });
    // Personal: no team, so no team folder to go in.
    expect(req({ op: 'projectTeam', uids: [UID], team: null, folder: UID })).toBeNull();
    expect(req({ op: 'projectTeam', uids: [UID], team: USER, folder: 'f' })).toBeNull();
  });

  it('takes a team picture only as a png, jpeg or webp data address the database would', () => {
    const req = (r: unknown) => parseEnvelope(env(r))?.request ?? null;
    const base = { op: 'teamUpdate', id: UID, name: 'T', intro: '' };
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    expect(req({ ...base, avatar: png })).toEqual({ ...base, avatar: png });
    expect(req({ ...base, avatar: null })).toEqual({ ...base, avatar: null });
    expect(req(base)).toEqual(base);
    expect(req({ ...base, avatar: 'data:image/jpeg;base64,/9j/4AAQ' })).not.toBeNull();
    expect(req({ ...base, avatar: 'data:image/webp;base64,UklGRg==' })).not.toBeNull();
    expect(req({ ...base, avatar: 'data:image/svg+xml;base64,PHN2Zz4=' })).toBeNull();
    expect(req({ ...base, avatar: 'https://example.com/a.png' })).toBeNull();
    expect(req({ ...base, avatar: 'data:image/png;base64,<script>' })).toBeNull();
    expect(req({ ...base, avatar: `data:image/png;base64,${'A'.repeat(AVATAR_MAX)}` })).toBeNull();
    expect(
      req({ ...base, avatar: `data:image/png;base64,${'A'.repeat(AVATAR_MAX - 22)}` }),
    ).not.toBeNull();
  });

  it("reads a team's name and introduction as EasyEDA bounds them, and its invitations", () => {
    const T = '11111111-1111-4111-8111-111111111111';
    const ok = { op: 'teamCreate', name: '  Power team ', intro: 'x'.repeat(200), invites: [] };
    expect(parseEnvelope(env(ok))?.request).toEqual({
      op: 'teamCreate',
      name: 'Power team',
      intro: 'x'.repeat(200),
      invites: [],
    });
    expect(parseEnvelope(env({ ...ok, name: '   ' }))).toBeNull();
    expect(parseEnvelope(env({ ...ok, name: 'n'.repeat(65) }))).toBeNull();
    expect(parseEnvelope(env({ ...ok, name: 'n'.repeat(64) }))).not.toBeNull();
    expect(parseEnvelope(env({ ...ok, intro: 'x'.repeat(201) }))).toBeNull();
    expect(
      parseEnvelope(env({ ...ok, invites: [{ email: ' a@b.c ', role: 'viewer', extra: 1 }] }))
        ?.request,
    ).toMatchObject({ invites: [{ email: 'a@b.c', role: 'viewer' }] });
    for (const bad of [
      { email: 'nobody', role: 'editor' },
      { email: 'a@b.c', role: 'owner' },
    ])
      expect(parseEnvelope(env({ ...ok, invites: [bad] }))).toBeNull();
    expect(
      parseEnvelope(env({ op: 'teamInvite', id: T, email: 'a@b.c', role: 'owner' })),
    ).toBeNull();
    expect(parseEnvelope(env({ op: 'teamRole', id: T, userId: T, role: 'owner' }))).toBeNull();
    expect(parseEnvelope(env({ op: 'teamRemove', id: 'team', userId: T }))).toBeNull();
    expect(parseEnvelope(env({ op: 'teamAccept', id: T }))?.request).toEqual({
      op: 'teamAccept',
      id: T,
    });
  });

  it('moves projects by uid into a team, or out of one with null', () => {
    const T = '11111111-1111-4111-8111-111111111111';
    expect(parseEnvelope(env({ op: 'projectTeam', uids: [T], team: null }))?.request).toEqual({
      op: 'projectTeam',
      uids: [T],
      team: null,
    });
    expect(parseEnvelope(env({ op: 'projectTeam', uids: [T], team: T }))).not.toBeNull();
    expect(parseEnvelope(env({ op: 'projectTeam', uids: [], team: T }))).toBeNull();
    expect(parseEnvelope(env({ op: 'projectTeam', uids: ['p1'], team: T }))).toBeNull();
    expect(parseEnvelope(env({ op: 'projectTeam', uids: [T] }))).toBeNull();
    expect(parseEnvelope(env({ op: 'projectTeam', uids: [T], team: 'my-team' }))).toBeNull();
  });

  it('names parts by library and name, never by a path out of the folder', () => {
    const part = { lib: 'Mine.kicad_sym', name: 'R' };
    expect(parseEnvelope(env({ op: 'parts', kind: 'symbols' }))?.request).toEqual({
      op: 'parts',
      kind: 'symbols',
    });
    expect(parseEnvelope(env({ op: 'parts', kind: 'templates' }))).toBeNull();
    expect(
      parseEnvelope(env({ op: 'partImage', kind: 'symbols', part: { ...part, x: 1 } }))?.request,
    ).toEqual({ op: 'partImage', kind: 'symbols', part });
    // a 3D model straight in the folder has an empty library
    expect(
      parseEnvelope(env({ op: 'partImage', kind: 'models3d', part: { lib: '', name: 'a.step' } })),
    ).not.toBeNull();
    for (const op of ['partDownload', 'partDelete']) {
      expect(parseEnvelope(env({ op, kind: 'footprints', parts: [part] }))?.request).toEqual({
        op,
        kind: 'footprints',
        parts: [part],
      });
      expect(parseEnvelope(env({ op, kind: 'footprints', parts: [] }))).toBeNull();
      for (const bad of [
        { lib: '../Other', name: 'R' },
        { lib: 'A/../../B', name: 'R' },
        { lib: '/abs', name: 'R' },
        { lib: 'Mine.pretty', name: 'a/b' },
        { lib: 'Mine.pretty', name: '' },
        { lib: 'Mine.pretty' },
      ])
        expect(parseEnvelope(env({ op, kind: 'footprints', parts: [part, bad] }))).toBeNull();
    }
  });

  it("lists one of the account's four library folders, and not Templates", () => {
    for (const kind of ['symbols', 'footprints', 'models3d', 'designBlocks']) {
      expect(parseEnvelope(env({ op: 'library', kind, extra: 1 }))?.request).toEqual({
        op: 'library',
        kind,
      });
    }
    expect(parseEnvelope(env({ op: 'library', kind: 'templates' }))).toBeNull();
    expect(parseEnvelope(env({ op: 'library', kind: 'toString' }))).toBeNull();
    expect(parseEnvelope(env({ op: 'library' }))).toBeNull();
  });

  it('only ever grants editor or viewer, never owner', () => {
    expect(
      parseEnvelope(env({ op: 'setRole', uid: UID, userId: USER, role: 'viewer' }))?.request,
    ).toEqual({ op: 'setRole', uid: UID, userId: USER, role: 'viewer' });
    expect(parseEnvelope(env({ op: 'setRole', uid: UID, userId: USER, role: 'owner' }))).toBeNull();
    expect(
      parseEnvelope(env({ op: 'invite', uid: UID, email: 'a@b.c', role: 'owner' })),
    ).toBeNull();
    expect(parseEnvelope(env({ op: 'setLinkAccess', uid: UID, access: 'owner' }))).toBeNull();
  });

  it('lets a link be turned off, which is null and not a missing field', () => {
    expect(parseEnvelope(env({ op: 'setLinkAccess', uid: UID, access: null }))?.request).toEqual({
      op: 'setLinkAccess',
      uid: UID,
      access: null,
    });
    expect(parseEnvelope(env({ op: 'setLinkAccess', uid: UID }))).toBeNull();
  });

  it('wants an address that looks like one, and trims it', () => {
    expect(
      parseEnvelope(env({ op: 'invite', uid: UID, email: ' a@b.c ', role: 'editor' }))?.request,
    ).toEqual({ op: 'invite', uid: UID, email: 'a@b.c', role: 'editor' });
    expect(
      parseEnvelope(env({ op: 'invite', uid: UID, email: 'nobody', role: 'editor' })),
    ).toBeNull();
  });

  it("asks for a project's picture in whole pixels, of a thumbnail's size", () => {
    const req = (r: unknown) => parseEnvelope(env(r))?.request ?? null;
    expect(req({ op: 'thumbnail', uid: UID, width: 345, height: 240 })).toEqual({
      op: 'thumbnail',
      uid: UID,
      width: 345,
      height: 240,
    });
    expect(req({ op: 'thumbnail', uid: UID, width: THUMB_SIDE_MAX, height: 16 })).not.toBeNull();
    // A canvas the page could make the designer allocate without bound, or no picture at all.
    expect(req({ op: 'thumbnail', uid: UID, width: THUMB_SIDE_MAX + 1, height: 240 })).toBeNull();
    expect(req({ op: 'thumbnail', uid: UID, width: 345, height: 15 })).toBeNull();
    expect(req({ op: 'thumbnail', uid: UID, width: 345.5, height: 240 })).toBeNull();
    expect(req({ op: 'thumbnail', uid: UID, width: '345', height: 240 })).toBeNull();
    expect(req({ op: 'thumbnail', uid: 'x', width: 345, height: 240 })).toBeNull();
    // The page's own colour behind the board, as a hex colour and nothing else.
    expect(
      req({ op: 'thumbnail', uid: UID, width: 345, height: 240, background: '#1d1d1d' }),
    ).toEqual({ op: 'thumbnail', uid: UID, width: 345, height: 240, background: '#1d1d1d' });
    expect(
      req({ op: 'thumbnail', uid: UID, width: 345, height: 240, background: 'red' }),
    ).toBeNull();
    expect(
      req({ op: 'thumbnail', uid: UID, width: 345, height: 240, background: '#1d1d1d;x' }),
    ).toBeNull();
  });

  it('refuses an empty or an overlong name', () => {
    expect(parseEnvelope(env({ op: 'create', name: '' }))).toBeNull();
    expect(parseEnvelope(env({ op: 'create', name: 'x'.repeat(201) }))).toBeNull();
    expect(parseEnvelope(env({ op: 'rename', uid: UID, name: 'Blinky' }))?.request).toEqual({
      op: 'rename',
      uid: UID,
      name: 'Blinky',
    });
  });
});
