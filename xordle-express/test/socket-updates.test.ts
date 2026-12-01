import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { test, type TestContext } from 'node:test';
import {
    RoundStatus,
    Setting,
    SocketAction,
    type RoomEntryCommand,
    type RoomSnapshot,
    type ServerEvent,
} from '@xordle/common';
import ws from 'ws';
import initSocketServer from '../src/socket/SocketServer';
import { get as getRoom } from '../src/util/RoomUtil';

// Exercise the real socket handlers without binding a network port.
class TestSocket extends EventEmitter {
    readonly readyState = ws.OPEN;
    private messages: ServerEvent[] = [];

    send(message: string): void {
        this.messages.push(JSON.parse(message));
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

function connectSockets(t: TestContext) {
    const connections = new EventEmitter();
    t.mock.method(ws, 'Server', function () {
        return connections;
    });
    initSocketServer(createServer());

    return () => {
        const socket = new TestSocket();
        connections.emit('connection', socket);

        const [message] = socket.drain();
        assert.equal(message.action, SocketAction.SET_ID);

        return { socket, id: message.payload };
    };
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
    t.after(() => room.stopInterval());

    return { room, snapshot };
}

function joinRoom(t: TestContext) {
    const connect = connectSockets(t);
    const { socket: host, id: hostId } = connect();
    const { socket: guest, id: guestId } = connect();
    const { room } = createRoom(t, host);

    guest.receive('SET_NAME', { name: 'GUEST' });
    guest.receive('JOIN', { room: room.getID() });
    readSnapshot(host);
    readSnapshot(guest, SocketAction.JOIN);

    return { connect, host, guest, room, hostId, guestId };
}

test('create, join, settings, and lobby departure share complete recipient snapshots', (t) => {
    const connect = connectSockets(t);
    const { socket: host, id: hostId } = connect();
    const { socket: guest, id: guestId } = connect();
    const { room, snapshot: created } = createRoom(t, host);

    assert.equal(created.room.isHost, true);
    assert.equal(created.room.playerCount, 1);
    assert.equal(created.room.status, RoundStatus.Lobby);
    assert.equal(created.player.id, hostId);
    assert.deepEqual(created.settings, room.getSettings());

    guest.receive('JOIN', { room: created.room.id });

    const hostJoined = readSnapshot(host);
    const guestJoined = readSnapshot(guest, SocketAction.JOIN);
    assert.equal(hostJoined.room.playerCount, 2);
    assert.equal(hostJoined.room.isHost, true);
    assert.equal(guestJoined.room.isHost, false);
    assert.equal(guestJoined.player.id, guestId);
    assert.equal(guestJoined.player.inProgress, false);
    assert.deepEqual(guestJoined.settings, created.settings);
    assert.ok(!JSON.stringify(guestJoined).includes(hostId));

    guest.receive('JOIN', { room: created.room.id });
    assert.deepEqual(readSnapshot(guest, SocketAction.JOIN), guestJoined);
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

test('reconnect attaches an inactive player before sending the snapshot and consumes the prior ID', (t) => {
    const { connect, host, guest, room, guestId } = joinRoom(t);

    host.receive('START');
    room.setWord('ABACK');
    readSnapshot(host);
    readSnapshot(guest);

    guest.receive('ENTER_WORD', { current: 'CRANE'.split('') });
    const [before] = guest.drain();
    assert.equal(before.action, SocketAction.ROOM_SNAPSHOT);
    readSnapshot(host);

    // A refresh may connect before the previous connection has finished closing.
    const { socket: returning, id } = connect();
    returning.receive('RECONNECT', { previousID: guestId });
    assert.deepEqual(returning.drain(), [
        {
            action: 'ROOM_ENTRY_FAILED',
            payload: { command: 'RECONNECT', reason: 'reconnect-pending-close' },
        },
    ]);
    assert.deepEqual(host.drain(), []);
    assert.equal(room.getPlayerData(guestId)?.attempts, 1);

    guest.emit('close');
    assert.equal(readSnapshot(host).room.playerCount, 1);

    returning.receive('RECONNECT', { previousID: guestId });

    const restored = readSnapshot(returning, SocketAction.RECONNECT);
    assert.deepEqual(restored, {
        ...before.payload.snapshot,
        player: { ...before.payload.snapshot.player, id },
    });
    assert.equal(readSnapshot(host).room.playerCount, 2);

    const { socket: later } = connect();
    later.receive('RECONNECT', { previousID: guestId });
    assert.deepEqual(later.drain(), [
        {
            action: 'ROOM_ENTRY_FAILED',
            payload: { command: 'RECONNECT', reason: 'reconnect-unavailable' },
        },
    ]);
    assert.deepEqual(host.drain(), []);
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
    const connect = connectSockets(t);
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

test('timer ticks deliver current snapshots and standings wait for the reveal', (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const { host, guest, room, hostId } = joinRoom(t);
    host.receive('SETTINGS_UPDATE', { settings: { [Setting.STOP_AT_FIRST_WINNER]: false } });
    readSnapshot(host);
    readSnapshot(guest);

    host.receive('START');
    room.setWord('ABACK');
    const started = readSnapshot(host);
    readSnapshot(guest);

    t.mock.timers.tick(1000);
    assert.equal(readSnapshot(host).room.timeRemaining, started.room.timeRemaining - 1);
    assert.equal(readSnapshot(guest).room.timeRemaining, started.room.timeRemaining - 1);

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
