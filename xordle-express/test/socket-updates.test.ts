import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { performance } from 'node:perf_hooks';
import type { Request, Response } from 'express';
import { test, type TestContext } from 'node:test';
import {
    RoundStatus,
    SEAT_MOVED_CLOSE_CODE,
    Setting,
    SocketAction,
    type RoomEntryCommand,
    type RoomSnapshot,
    type ServerEvent,
} from '@xordle/common';
import ws from 'ws';
import { browserSession } from '../src/socket/BrowserSession';
import initSocketServer from '../src/socket/SocketServer';
import { get as getRoom } from '../src/util/RoomUtil';

// Exercise the real socket handlers without binding a network port.
class TestSocket extends EventEmitter {
    readonly readyState = ws.OPEN;
    closeCode?: number;
    private messages: ServerEvent[] = [];

    send(message: string): void {
        this.messages.push(JSON.parse(message));
    }

    close(code: number): void {
        this.closeCode = code;
    }

    receive(action: string, payload?: unknown): void {
        this.receiveRaw(JSON.stringify({ action, payload }));
    }

    receiveRaw(message: string, isBinary = false): void {
        this.emit('message', Buffer.from(message), isBinary);
    }

    drain(): ServerEvent[] {
        return this.messages.splice(0);
    }
}

const origin = 'https://xordle.example';
const sessionOptions = { origins: new Set([origin]), secure: true };

function bootstrap(cookie?: string, requestOrigin = origin) {
    let status: number | undefined;
    const headers = new Map<string, string>();
    let issuedCookie: string | undefined;
    let cookieOptions: unknown;

    const request = { headers: { origin: requestOrigin, cookie } } as Request;
    const response = {
        set: (name: string, value: string) => headers.set(name, value),
        cookie: (name: string, value: string, options: unknown) => {
            issuedCookie = name + '=' + value;
            cookieOptions = options;
        },
        sendStatus: (code: number) => {
            status = code;
        },
        status: (code: number) => {
            status = code;
            return response;
        },
        end: () => {},
    };

    browserSession(sessionOptions)(request, response as unknown as Response, () => {});
    return { status, headers, issuedCookie, cookieOptions };
}

function connectSockets(t: TestContext) {
    const server = createServer();
    t.mock.method(ws, 'Server', function () {
        return {
            handleUpgrade(
                _request: unknown,
                transport: { socket: TestSocket },
                _head: Buffer,
                connect: (socket: TestSocket) => void,
            ) {
                connect(transport.socket);
            },
        };
    });
    initSocketServer(server, sessionOptions);

    const upgrade = (cookie: string | undefined, requestOrigin = origin, url = '/socket') => {
        const socket = new TestSocket();
        let rejected: string | undefined;
        const transport = {
            socket,
            end: (response: string) => {
                rejected = response;
            },
        };
        server.emit('upgrade', { headers: { origin: requestOrigin, cookie }, url }, transport, Buffer.alloc(0));
        return { socket, rejected };
    };

    const connect = (cookie = bootstrap().issuedCookie) => {
        const { socket, rejected } = upgrade(cookie);
        assert.equal(rejected, undefined);
        const [message] = socket.drain();
        assert.equal(message.action, SocketAction.SESSION_READY);
        return { socket, cookie, canResume: message.payload.canResume };
    };

    return { connect, upgrade };
}

// Assert that a room-state change sends exactly one complete frame per recipient.
function readSnapshot(socket: TestSocket, entry?: RoomEntryCommand): RoomSnapshot {
    const messages = socket.drain();
    assert.equal(messages.length, 1);

    const [event] = messages;
    assert.equal(event.action, SocketAction.ROOM_SNAPSHOT);
    assert.equal(event.payload.entry, entry);
    return event.payload.snapshot;
}

function createRoom(t: TestContext, host: TestSocket) {
    host.receive('SET_NAME', { name: 'HOST' });
    host.receive('CREATE');

    const snapshot = readSnapshot(host, SocketAction.CREATE);
    const room = getRoom(snapshot.room.id);
    assert.ok(room);
    t.after(() => room.stopDeadlineTimer());

    return { room, snapshot };
}

function joinRoom(t: TestContext) {
    const { connect } = connectSockets(t);
    const { socket: host, cookie: hostCookie } = connect();
    const { socket: guest, cookie: guestCookie } = connect();
    const { room, snapshot: created } = createRoom(t, host);

    guest.receive('SET_NAME', { name: 'GUEST' });
    guest.receive('JOIN', { room: room.getID() });
    readSnapshot(host);
    const joined = readSnapshot(guest, SocketAction.JOIN);

    return {
        connect,
        host,
        guest,
        room,
        hostId: created.player.id,
        guestId: joined.player.id,
        hostCookie,
        guestCookie,
    };
}

test('create, join, settings, and lobby departure share complete recipient snapshots', (t) => {
    const { connect } = connectSockets(t);
    const { socket: host } = connect();
    const { socket: guest } = connect();
    const { room, snapshot: created } = createRoom(t, host);

    assert.equal(created.room.isHost, true);
    assert.equal(created.room.playerCount, 1);
    assert.equal(created.room.status, RoundStatus.Lobby);
    const hostId = created.player.id;
    assert.deepEqual(created.settings, room.getSettings());

    guest.receive('JOIN', { room: created.room.id });

    const hostJoined = readSnapshot(host);
    const guestJoined = readSnapshot(guest, SocketAction.JOIN);
    assert.equal(hostJoined.room.playerCount, 2);
    assert.equal(hostJoined.room.isHost, true);
    assert.equal(guestJoined.room.isHost, false);
    assert.notEqual(guestJoined.player.id, hostId);
    assert.equal(guestJoined.player.inProgress, false);
    assert.deepEqual(guestJoined.settings, created.settings);
    assert.ok(!JSON.stringify(guestJoined).includes(hostId));

    guest.receive('JOIN', { room: created.room.id });
    const rejoined = readSnapshot(guest, SocketAction.JOIN);
    assert.deepEqual(rejoined, { ...guestJoined, serverTimeMs: rejoined.serverTimeMs });
    assert.deepEqual(host.drain(), []);

    host.receive('SETTINGS_UPDATE', { settings: { [Setting.GAME_TIMER]: false } });
    assert.equal(readSnapshot(host).settings[Setting.GAME_TIMER], false);
    assert.equal(readSnapshot(guest).settings[Setting.GAME_TIMER], false);

    guest.receive('LEAVE');
    assert.equal(readSnapshot(host).room.playerCount, 1);
    assert.deepEqual(guest.drain(), []);
});

test('guesses report acceptance or rejection and keep peer boards and IDs private through reveal and reset', (t) => {
    const { host, guest, room, hostId, guestId } = joinRoom(t);

    host.receive('START');
    room.setWord('ABACK');
    for (const socket of [host, guest]) {
        const started = readSnapshot(socket);
        assert.equal(started.room.status, RoundStatus.Active);
        assert.equal(started.room.word, null);
        assert.equal(started.player.inProgress, true);
    }

    guest.receive('ENTER_WORD', { current: 'crane'.split('') });

    const miss = guest.drain();
    assert.equal(miss.length, 2);
    assert.equal(miss[0].action, SocketAction.ROOM_SNAPSHOT);
    assert.deepEqual(miss[1], { action: 'GUESS_RESULT', payload: { kind: 'accepted', correct: false } });
    assert.equal(miss[0].payload.snapshot.player.attempts, 1);
    assert.ok(!JSON.stringify(miss).includes(hostId));
    const hostMiss = readSnapshot(host);
    assert.deepEqual(hostMiss.player.history, []);
    assert.ok(!JSON.stringify(hostMiss).includes(guestId));

    for (const [word, reason] of [
        ['CRANE', 'duplicate'],
        ['ZZZZZ', 'unknown-word'],
    ]) {
        guest.receive('ENTER_WORD', { current: word.split('') });

        assert.deepEqual(guest.drain(), [{ action: 'GUESS_RESULT', payload: { kind: 'rejected', reason } }]);
        assert.deepEqual(host.drain(), []);
        assert.equal(room.getPlayerData(guestId)?.attempts, 1);
    }

    host.receive('ENTER_WORD', { current: 'ABACK'.split('') });

    const solve = host.drain();
    assert.equal(solve.length, 2);
    assert.equal(solve[0].action, SocketAction.ROOM_SNAPSHOT);
    assert.deepEqual(solve[1], { action: 'GUESS_RESULT', payload: { kind: 'accepted', correct: true } });

    const hostFinish = solve[0].payload.snapshot;
    const guestFinish = readSnapshot(guest);
    assert.equal(hostFinish.room.word, 'ABACK');
    assert.deepEqual(
        hostFinish.player.history.map((row) => row.map(({ letter }) => letter).join('')),
        ['ABACK'],
    );
    assert.ok(!JSON.stringify(hostFinish).includes(guestId));

    assert.equal(guestFinish.room.status, RoundStatus.Finished);
    assert.equal(guestFinish.room.word, 'ABACK');
    assert.deepEqual(guestFinish.room.winOrder, [{ name: 'HOST', attempts: 1 }]);
    assert.equal(room.getFinishedRound()?.players.length, 2);
    assert.ok(!JSON.stringify(guestFinish).includes('solveTimeMs'));
    assert.deepEqual(
        guestFinish.player.history.map((row) => row.map(({ letter }) => letter).join('')),
        ['CRANE'],
    );
    assert.equal(guestFinish.player.inProgress, false);
    assert.ok(!JSON.stringify(guestFinish).includes(hostId));

    guest.receive('ENTER_WORD', { current: 'SLATE'.split('') });
    assert.deepEqual(guest.drain(), [
        {
            action: 'GUESS_RESULT',
            payload: { kind: 'rejected', reason: 'ineligible' },
        },
    ]);
    assert.deepEqual(host.drain(), []);

    host.receive('END');

    for (const socket of [host, guest]) {
        const reset = readSnapshot(socket);
        assert.equal(reset.room.status, RoundStatus.Lobby);
        assert.equal(reset.room.word, null);
        assert.deepEqual(reset.room.winOrder, []);
        assert.deepEqual(reset.player.history, []);
        assert.equal(reset.player.inProgress, false);
    }
});

test('browser sessions require the trusted origin and a valid signed cookie', (t) => {
    const { upgrade } = connectSockets(t);
    const { status, headers, issuedCookie, cookieOptions } = bootstrap();
    assert.equal(status, 204);
    assert.equal(headers.get('Cache-Control'), 'no-store');
    assert.match(issuedCookie ?? '', /^__Host-xordle_session=/);
    assert.deepEqual(cookieOptions, { httpOnly: true, sameSite: 'strict', secure: true, path: '/' });
    assert.equal(bootstrap(issuedCookie).issuedCookie, undefined);
    assert.equal(bootstrap(issuedCookie, 'https://untrusted.example').status, 403);

    for (const result of [
        upgrade(undefined),
        upgrade(issuedCookie + 'x'),
        upgrade(issuedCookie, 'https://untrusted.example'),
        upgrade(issuedCookie, ''),
        upgrade(issuedCookie, origin, '/wrong'),
    ]) {
        assert.match(result.rejected ?? '', /^HTTP\/1.1 403/);
        assert.deepEqual(result.socket.drain(), []);
    }
});

test('the new socket takes over the same seat before the old socket closes', (t) => {
    const { connect, host, guest, room, guestCookie, guestId } = joinRoom(t);

    host.receive('START');
    room.setWord('ABACK');
    readSnapshot(host);
    readSnapshot(guest);

    guest.receive('ENTER_WORD', { current: 'CRANE'.split('') });
    const [before] = guest.drain();
    assert.equal(before.action, SocketAction.ROOM_SNAPSHOT);
    readSnapshot(host);

    const { socket: returning, canResume } = connect(guestCookie);
    assert.equal(canResume, true);
    returning.receive('RECONNECT');

    assert.equal(guest.closeCode, SEAT_MOVED_CLOSE_CODE);
    const restored = readSnapshot(returning, SocketAction.RECONNECT);
    assert.deepEqual(restored, { ...before.payload.snapshot, serverTimeMs: restored.serverTimeMs });
    assert.equal(readSnapshot(host).room.playerCount, 2);

    // Old queued commands and the close event belong to the displaced transport.
    guest.receive('LEAVE');
    guest.receive('ENTER_WORD', { current: 'ABACK'.split('') });
    guest.emit('close');
    assert.deepEqual(host.drain(), []);
    assert.equal(room.getPlayerData(guestId)?.attempts, 1);

    const { socket: outsider } = connect();
    outsider.receive('RECONNECT', { previousID: guestId });
    assert.deepEqual(outsider.drain(), []);

    outsider.receive('RECONNECT');
    assert.deepEqual(outsider.drain(), [
        {
            action: 'ROOM_ENTRY_FAILED',
            payload: { command: 'RECONNECT', reason: 'reconnect-unavailable' },
        },
    ]);
});

test('a host refresh preserves the seat during grace and a later departure transfers it', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { connect, host, guest, room, hostId, hostCookie } = joinRoom(t);

    host.receive('START');
    room.setWord('ABACK');
    readSnapshot(host);
    readSnapshot(guest);
    host.receive('ENTER_WORD', { current: 'CRANE'.split('') });
    host.drain();
    readSnapshot(guest);

    host.emit('close');
    assert.equal(readSnapshot(guest).room.isHost, false);
    const { socket: returning } = connect(hostCookie);
    returning.receive('RECONNECT');

    const restored = readSnapshot(returning, SocketAction.RECONNECT);
    assert.equal(restored.room.isHost, true);
    assert.equal(restored.player.id, hostId);
    assert.equal(restored.player.attempts, 1);
    assert.equal(restored.player.inProgress, true);
    readSnapshot(guest);

    t.mock.timers.tick(5000);
    assert.deepEqual(guest.drain(), []);

    const { socket: takeover } = connect(hostCookie);
    takeover.receive('RECONNECT');
    assert.equal(readSnapshot(takeover, SocketAction.RECONNECT).room.isHost, true);
    readSnapshot(guest);

    // A displaced host cannot use stale host controls before its transport closes.
    returning.receive('END');
    returning.receive('SETTINGS_UPDATE', { settings: { [Setting.GAME_TIMER]: false } });
    returning.emit('close');
    assert.equal(room.getData().status, RoundStatus.Active);
    assert.equal(room.getSettings()[Setting.GAME_TIMER], true);
    assert.deepEqual(guest.drain(), []);

    takeover.emit('close');
    assert.equal(readSnapshot(guest).room.isHost, false);
    t.mock.timers.tick(5000);
    assert.equal(readSnapshot(guest).room.isHost, true);

    const { socket: formerHost } = connect(hostCookie);
    formerHost.receive('RECONNECT');
    assert.equal(readSnapshot(formerHost, SocketAction.RECONNECT).room.isHost, false);
    readSnapshot(guest);

    formerHost.receive('LEAVE');
    const { canResume } = connect(hostCookie);
    assert.equal(canResume, false);
});

test('rejoining clears the old empty-room timeout and expiry releases the seat', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { connect } = connectSockets(t);
    const { socket, cookie } = connect();
    const { room } = createRoom(t, socket);

    socket.emit('close');
    t.mock.timers.tick(1000);
    const { socket: returning } = connect(cookie);
    returning.receive('RECONNECT');
    assert.equal(readSnapshot(returning, SocketAction.RECONNECT).room.isHost, true);

    returning.emit('close');
    t.mock.timers.tick(59000);
    assert.equal(getRoom(room.getID()), room);
    t.mock.timers.tick(1000);

    assert.equal(getRoom(room.getID()), undefined);
    assert.equal(connect(cookie).canResume, false);
});

test('invalid commands cannot change state and a valid command still works', (t) => {
    const { host, guest, room } = joinRoom(t);
    const before = room.getSettings();

    host.receiveRaw('not JSON');
    host.receiveRaw('null');
    host.receiveRaw('{"action":"START"}', true);
    host.receive('MISSING_ACTION');
    host.receive('START', {});
    host.receive('SETTINGS_UPDATE', { settings: { [Setting.GAME_TIMER]: false, invalid: true } });
    host.receive('SETTINGS_UPDATE', { settings: { [Setting.GAME_TIMER]: 'false' } });

    guest.receive('START');
    guest.receive('SETTINGS_UPDATE', { settings: { [Setting.GAME_TIMER]: false } });

    assert.equal(room.getData().status, RoundStatus.Lobby);
    assert.deepEqual(room.getSettings(), before);
    assert.deepEqual(host.drain(), []);
    assert.deepEqual(guest.drain(), []);

    host.receive('START');
    assert.equal(readSnapshot(host).room.status, RoundStatus.Active);
    assert.equal(readSnapshot(guest).room.status, RoundStatus.Active);

    guest.receive('ENTER_WORD');
    guest.receive('ENTER_WORD', { current: ['CR', 'A', 'N', 'E', ''] });
    assert.deepEqual(guest.drain(), []);
    assert.deepEqual(host.drain(), []);
});

test('room entry failure returns a typed reply without attaching the socket', (t) => {
    const { connect } = connectSockets(t);
    const { socket } = connect();

    socket.receive('JOIN', { room: '12345' });
    assert.deepEqual(socket.drain(), []);

    socket.receive('JOIN', { room: 'ABCDE' });
    assert.deepEqual(socket.drain(), [
        {
            action: 'ROOM_ENTRY_FAILED',
            payload: { command: 'JOIN', reason: 'room-unavailable' },
        },
    ]);

    const { snapshot } = createRoom(t, socket);
    assert.equal(snapshot.room.playerCount, 1);
});

test('timer state needs no per-second snapshots and standings wait for the reveal', (t) => {
    let now = 0;
    t.mock.method(performance, 'now', () => now);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { host, guest, room, hostId } = joinRoom(t);
    host.receive('SETTINGS_UPDATE', { settings: { [Setting.STOP_AT_FIRST_WINNER]: false } });
    readSnapshot(host);
    readSnapshot(guest);

    host.receive('START');
    room.setWord('ABACK');
    const started = readSnapshot(host);
    readSnapshot(guest);

    assert.deepEqual(started.room.gameTimer, { deadlineMs: 120_000 });
    assert.equal(started.serverTimeMs, 0);

    now = 1000;
    t.mock.timers.tick(1000);
    assert.deepEqual(host.drain(), []);
    assert.deepEqual(guest.drain(), []);

    guest.receive('ENTER_WORD', { current: 'ABACK'.split('') });

    const [guestUpdate, guessResult] = guest.drain();
    assert.equal(guestUpdate.action, SocketAction.ROOM_SNAPSHOT);
    assert.deepEqual(guessResult, {
        action: SocketAction.GUESS_RESULT,
        payload: { kind: 'accepted', correct: true },
    });

    // A solve can update the live rank message while the other player is still guessing.
    for (const { room: active } of [readSnapshot(host), guestUpdate.payload.snapshot]) {
        assert.equal(active.status, RoundStatus.Active);
        assert.equal(active.word, null);
        assert.deepEqual(active.winOrder, []);
        assert.equal(active.message, '#1 - GUEST');
    }

    host.receive('LEAVE');

    const finished = readSnapshot(guest);
    assert.equal(finished.room.status, RoundStatus.Finished);
    assert.equal(finished.room.isHost, true);
    assert.equal(finished.room.word, 'ABACK');
    assert.deepEqual(finished.room.winOrder, [{ name: 'GUEST', attempts: 1 }]);
    assert.equal(finished.player.inProgress, false);
    assert.ok(!JSON.stringify(finished).includes(hostId));
    assert.deepEqual(host.drain(), []);

    guest.receive('END');

    const reset = readSnapshot(guest);
    assert.equal(reset.room.status, RoundStatus.Lobby);
    assert.equal(reset.room.word, null);
    assert.deepEqual(reset.room.winOrder, []);
});

test('a late command reveals the expired round without waiting for its timer callback', (t) => {
    let now = 0;
    t.mock.method(performance, 'now', () => now);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { host, guest, room } = joinRoom(t);
    host.receive('START');
    room.setWord('ABACK');
    readSnapshot(host);
    readSnapshot(guest);

    now = 120_000;
    guest.receive('ENTER_WORD', { current: 'ABACK'.split('') });

    assert.equal(readSnapshot(host).room.word, 'ABACK');
    const [finished, result] = guest.drain();
    assert.equal(finished.action, SocketAction.ROOM_SNAPSHOT);
    assert.equal(finished.payload.snapshot.room.status, RoundStatus.Finished);
    assert.deepEqual(result, {
        action: SocketAction.GUESS_RESULT,
        payload: { kind: 'rejected', reason: 'ineligible' },
    });
    t.mock.timers.tick(now);
    assert.deepEqual(host.drain(), []);
    assert.deepEqual(guest.drain(), []);
});

test('the scheduled expiry publishes one reveal without a player command', (t) => {
    let now = 0;
    t.mock.method(performance, 'now', () => now);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { host, guest, room } = joinRoom(t);
    host.receive('START');
    room.setWord('ABACK');
    readSnapshot(host);
    readSnapshot(guest);

    now = 119_999;
    t.mock.timers.tick(now);
    assert.deepEqual(host.drain(), []);
    assert.deepEqual(guest.drain(), []);

    now++;
    t.mock.timers.tick(1);
    assert.deepEqual(readSnapshot(host).room.gameTimer, { remainingMs: 0 });
    assert.equal(readSnapshot(guest).room.word, 'ABACK');

    now += 120_000;
    t.mock.timers.tick(120_000);
    assert.deepEqual(host.drain(), []);
    assert.deepEqual(guest.drain(), []);
});
