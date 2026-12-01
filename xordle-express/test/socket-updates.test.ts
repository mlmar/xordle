import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { test, type TestContext } from 'node:test';
import type { PlayerData, ServerUpdate, XordleRoomData } from '@xordle/common';
import ws from 'ws';
import initSocketServer from '../src/socket/SocketServer';
import { get as getRoom } from '../src/util/RoomUtil';

// Exercise the real socket handlers without binding a network port.
class TestSocket extends EventEmitter {
    private messages: { action: string; payload?: unknown }[] = [];

    send(message: string): void {
        this.messages.push(JSON.parse(message));
    }

    receive(action: string, payload?: unknown): void {
        this.emit('message', JSON.stringify({ action, payload }));
    }

    drain() {
        return this.messages.splice(0);
    }
}

function joinRoom(t: TestContext) {
    const connections = new EventEmitter();
    t.mock.method(ws, 'Server', function () {
        return connections;
    });
    initSocketServer(createServer());

    const host = new TestSocket();
    const guest = new TestSocket();
    connections.emit('connection', host);
    connections.emit('connection', guest);

    // Capture the assigned IDs so snapshots can be checked against their recipients.
    const [hostId] = host.drain();
    const [guestId] = guest.drain();
    assert.equal(hostId.action, 'SET_ID');
    assert.equal(guestId.action, 'SET_ID');

    host.receive('CREATE');
    const [created] = host.drain();
    assert.equal(created.action, 'CREATE');
    const roomId = created.payload;
    assert.ok(typeof roomId === 'string');

    const room = getRoom(roomId);
    assert.ok(room);
    t.after(() => room.stopInterval());

    host.receive('JOIN', { room: roomId });
    host.drain();
    guest.receive('JOIN', { room: roomId });

    return { host, guest, room, roomId, hostId: hostId.payload, guestId: guestId.payload };
}

test('join sends a snapshot only to the guest and a lobby departure sends a shared update', (t) => {
    const { host, guest, guestId } = joinRoom(t);

    const hostJoin = host.drain();
    const guestJoin = guest.drain();

    assert.deepEqual(
        hostJoin.map(({ action }) => action),
        ['JOIN'],
    );
    assert.deepEqual(
        guestJoin.map(({ action }) => action),
        ['SETTINGS_UPDATE', 'JOIN', 'SERVER_UPDATE'],
    );

    const guestSnapshot = guestJoin[2].payload as ServerUpdate;
    assert.equal(guestSnapshot.room.playerCount, 2);
    assert.equal(guestSnapshot.player.id, guestId);
    assert.equal(guestSnapshot.player.inProgress, false);

    guest.receive('LEAVE');

    const hostLeave = host.drain();
    assert.deepEqual(
        hostLeave.map(({ action }) => action),
        ['UPDATE'],
    );
    assert.equal((hostLeave[0].payload as XordleRoomData).playerCount, 1);
    assert.deepEqual(guest.drain(), []);
});

test('a finishing guess and reset send shared state before each player snapshot', (t) => {
    const { host, guest, room, roomId, hostId, guestId } = joinRoom(t);
    host.drain();
    guest.drain();

    host.receive('START');

    for (const player of [host, guest]) {
        const started = player.drain();
        assert.deepEqual(
            started.map(({ action }) => action),
            ['SETTINGS_UPDATE', 'SERVER_UPDATE'],
        );
        assert.equal((started[1].payload as ServerUpdate).player.inProgress, true);
    }

    room.setWord('ABACK');
    host.receive('ENTER_WORD', { current: 'ABACK'.split('') });

    const hostFinish = host.drain();
    const guestFinish = guest.drain();
    assert.deepEqual(
        hostFinish.map(({ action }) => action),
        ['UPDATE', 'SERVER_UPDATE', 'PLAYER_UPDATE'],
    );
    assert.deepEqual(
        guestFinish.map(({ action }) => action),
        ['UPDATE', 'SERVER_UPDATE'],
    );
    assert.equal((hostFinish[0].payload as XordleRoomData).word, 'ABACK');

    const hostSnapshot = hostFinish[1].payload as ServerUpdate;
    const guestSnapshot = guestFinish[1].payload as ServerUpdate;
    assert.equal(hostSnapshot.player.id, hostId);
    assert.equal(hostSnapshot.player.history.length, 1);
    assert.equal(guestSnapshot.player.id, guestId);
    assert.deepEqual(guestSnapshot.player.history, []);
    assert.equal(guestSnapshot.player.inProgress, false);
    assert.deepEqual(hostFinish[2].payload, { ...hostSnapshot.player, correct: true });

    // Leaving after the reveal only changes room membership. Rejoin to verify a two-player reset.
    guest.receive('LEAVE');

    assert.deepEqual(
        host.drain().map(({ action }) => action),
        ['UPDATE'],
    );
    assert.deepEqual(guest.drain(), []);

    guest.receive('JOIN', { room: roomId });
    host.drain();
    guest.drain();

    host.receive('END');

    for (const player of [host, guest]) {
        const reset = player.drain();
        assert.deepEqual(
            reset.map(({ action }) => action),
            ['UPDATE', 'SERVER_UPDATE'],
        );

        const snapshot = reset[1].payload as ServerUpdate;
        assert.equal(snapshot.room.status, 0);
        assert.equal(snapshot.room.word, null);
        assert.deepEqual(snapshot.player.history, []);
        assert.equal(snapshot.player.inProgress, false);
    }
});

test('departure of the last eligible player sends a final snapshot to the remaining player', (t) => {
    const { host, guest, room, guestId } = joinRoom(t);
    host.receive('SETTINGS_UPDATE', { settings: { 'STOP AT FIRST WINNER': false } });
    host.receive('START');
    room.setWord('ABACK');
    host.drain();
    guest.drain();

    // The guest solves while the host can still guess, so the active round continues.
    guest.receive('ENTER_WORD', { current: 'ABACK'.split('') });

    const guestSolve = guest.drain();
    const hostUpdate = host.drain();

    assert.deepEqual(
        guestSolve.map(({ action }) => action),
        ['UPDATE', 'PLAYER_UPDATE'],
    );
    assert.deepEqual(
        hostUpdate.map(({ action }) => action),
        ['UPDATE'],
    );
    assert.equal((hostUpdate[0].payload as XordleRoomData).status, 1);

    const guestAcknowledgment = guestSolve[1].payload as PlayerData & { correct: boolean };
    assert.equal(guestAcknowledgment.correct, true);

    // A player who already solved still receives the legacy acknowledgment for a rejected guess.
    guest.receive('ENTER_WORD', { current: 'CRANE'.split('') });

    assert.deepEqual(guest.drain(), [
        {
            action: 'PLAYER_UPDATE',
            payload: { ...guestAcknowledgment, correct: false },
        },
    ]);
    assert.deepEqual(host.drain(), []);

    host.receive('LEAVE');

    const guestFinish = guest.drain();
    assert.deepEqual(
        guestFinish.map(({ action }) => action),
        ['UPDATE', 'SERVER_UPDATE'],
    );
    assert.equal((guestFinish[0].payload as XordleRoomData).word, 'ABACK');
    assert.deepEqual(host.drain(), []);

    const snapshot = guestFinish[1].payload as ServerUpdate;
    assert.equal(snapshot.room.status, 2);
    assert.equal(snapshot.room.host, guestId);
    assert.equal(snapshot.player.id, guestId);
    assert.equal(snapshot.player.inProgress, false);
});
