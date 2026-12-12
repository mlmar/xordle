import { randomUUID } from 'node:crypto';
import ws from 'ws';
import type { Server } from 'http';
import {
    RoundStatus,
    SEAT_MOVED_CLOSE_CODE,
    Setting,
    SocketAction,
    type ClientCommand,
    type GuessResult,
    type RoomEntryCommand,
    type RoomEntryFailure,
    type ServerEvent,
} from '@xordle/common';
import * as roomUtil from '../util/RoomUtil';
import type XordleRoom from '../util/XordleRoom';
import { readBrowserSession, type BrowserSessionOptions } from './BrowserSession';

interface AppSocket extends ws.WebSocket {
    sessionId: string;
    name?: string;
    superseded?: boolean;
}

interface Seat {
    id: string;
    room: XordleRoom;
}

const sessionSeats = new Map<string, Seat>();
const seatSockets = new Map<string, AppSocket>();
const SETTING_KEYS = new Set<string>(Object.values(Setting));

interface SnapshotOptions {
    ids?: string[];
    entry?: { id: string; command: RoomEntryCommand };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isLetter = (value: unknown): value is string => typeof value === 'string' && /^[a-z]$/i.test(value);

const isSettingEntry = (entry: [string, unknown]): entry is [Setting, boolean] =>
    SETTING_KEYS.has(entry[0]) && typeof entry[1] === 'boolean';

// Build a command from validated fields so handlers need only check room and game rules.
const decodeCommand = (data: ws.RawData): ClientCommand | undefined => {
    let message: unknown;

    try {
        message = JSON.parse(data.toString());
    } catch {
        return;
    }

    if (!isRecord(message)) return;

    const { action, payload } = message;

    if (payload === undefined) {
        switch (action) {
            case SocketAction.CREATE:
            case SocketAction.LEAVE:
            case SocketAction.RECONNECT:
            case SocketAction.START:
            case SocketAction.END:
                return { action };
        }
    }

    if (!isRecord(payload)) return;

    switch (action) {
        case SocketAction.SET_NAME:
            if (typeof payload.name === 'string' && /^[a-z]{0,5}$/i.test(payload.name)) {
                return { action, payload: { name: payload.name } };
            }
            return;
        case SocketAction.JOIN:
            if (typeof payload.room === 'string' && /^[a-z]{5}$/i.test(payload.room)) {
                return { action, payload: { room: payload.room.toUpperCase() } };
            }
            return;
        case SocketAction.ENTER_WORD: {
            const { current } = payload;
            if (Array.isArray(current) && current.length === 5 && current.every(isLetter)) {
                return { action, payload: { current: current.map((letter) => letter.toUpperCase()) } };
            }
            return;
        }
        case SocketAction.SETTINGS_UPDATE: {
            if (!isRecord(payload.settings)) return;

            const entries = Object.entries(payload.settings);
            if (entries.every(isSettingEntry)) {
                return { action, payload: { settings: Object.fromEntries(entries) } };
            }
            return;
        }
    }
};

const sendToSocket = (socket: AppSocket | undefined, event: ServerEvent): void => {
    if (socket?.readyState === ws.OPEN) {
        socket.send(JSON.stringify(event));
    }
};

// Project each player's board and keep standings private until the round finishes.
const sendPlayerSnapshots = (room: XordleRoom, { ids = room.getActiveUsers(), entry }: SnapshotOptions = {}): void => {
    const { id: roomId, host, playerCount, status, message, word, winOrder, timeRemaining } = room.getData();
    // Standings identify players by their display names. Seat ownership stays server-side.
    const standings = status === RoundStatus.Finished ? winOrder.map(({ name, attempts }) => ({ name, attempts })) : [];
    const settings = room.getSettings();

    for (const id of ids) {
        const player = room.getPlayerData(id);
        if (!player) continue;

        sendToSocket(seatSockets.get(id), {
            action: SocketAction.ROOM_SNAPSHOT,
            payload: {
                snapshot: {
                    room: {
                        id: roomId,
                        isHost: id === host,
                        playerCount,
                        status,
                        message,
                        word,
                        winOrder: standings,
                        timeRemaining,
                    },
                    player,
                    settings,
                },
                entry: entry?.id === id ? entry.command : undefined,
            },
        });
    }
};

const failEntry = (socket: AppSocket, payload: RoomEntryFailure): void => {
    sendToSocket(socket, { action: SocketAction.ROOM_ENTRY_FAILED, payload });
};

const enterSeat = (socket: AppSocket, seat: Seat, command: RoomEntryCommand): void => {
    const previous = seatSockets.get(seat.id);
    seatSockets.set(seat.id, socket);

    if (previous && previous !== socket) {
        // Install the new owner before a late message or close from the old socket can run.
        previous.superseded = true;
        previous.close(SEAT_MOVED_CLOSE_CODE, 'Seat moved to another tab');
    }

    const { room, id } = seat;
    room.addUser(id, socket.name, () => sendPlayerSnapshots(room));
    sendPlayerSnapshots(room, { entry: { id, command } });
};

const handleJoin = (socket: AppSocket, roomId: string, seat: Seat | undefined): void => {
    if (seat) {
        if (seat.room.getID() === roomId && seatSockets.get(seat.id) === socket) {
            sendPlayerSnapshots(seat.room, {
                ids: [seat.id],
                entry: { id: seat.id, command: SocketAction.JOIN },
            });
        } else {
            failEntry(socket, { command: SocketAction.JOIN, reason: 'already-in-room' });
        }
        return;
    }

    const room = roomUtil.get(roomId);
    if (!room) {
        failEntry(socket, { command: SocketAction.JOIN, reason: 'room-unavailable' });
        return;
    }

    const newSeat = { id: randomUUID(), room };
    sessionSeats.set(socket.sessionId, newSeat);
    enterSeat(socket, newSeat, SocketAction.JOIN);
};

const exitSeat = (socket: AppSocket, { id, room }: Seat, resumable: boolean): void => {
    seatSockets.delete(id);
    if (!resumable) sessionSeats.delete(socket.sessionId);

    const users = room.removeUser(id, { resumable, onHostChange: () => sendPlayerSnapshots(room) });
    if (users.size) {
        sendPlayerSnapshots(room);
        return;
    }

    room.pauseInterval();
    roomUtil.remove(room, () => {
        for (const [sessionId, seat] of sessionSeats) {
            if (seat.room === room) sessionSeats.delete(sessionId);
        }
    });
};

// Only the seat's current socket can affect its player or host permissions.
const handleCommand = (socket: AppSocket, command: ClientCommand): void => {
    if (socket.superseded) return;

    const seat = sessionSeats.get(socket.sessionId);
    const activeSeat = seat && seatSockets.get(seat.id) === socket ? seat : undefined;

    switch (command.action) {
        case SocketAction.SET_NAME:
            socket.name = command.payload.name;
            return;
        case SocketAction.CREATE: {
            if (seat) {
                failEntry(socket, { command: command.action, reason: 'already-in-room' });
                return;
            }

            const id = randomUUID();
            const room = roomUtil.create(id, socket.name);
            const newSeat = { id, room };
            sessionSeats.set(socket.sessionId, newSeat);
            enterSeat(socket, newSeat, command.action);
            return;
        }
        case SocketAction.JOIN:
            handleJoin(socket, command.payload.room, seat);
            return;
        case SocketAction.RECONNECT:
            if (seat) {
                enterSeat(socket, seat, command.action);
            } else {
                failEntry(socket, { command: command.action, reason: 'reconnect-unavailable' });
            }
            return;
        case SocketAction.LEAVE:
            if (activeSeat) exitSeat(socket, activeSeat, false);
            return;
        case SocketAction.START:
            if (activeSeat && activeSeat.room.host === activeSeat.id && activeSeat.room.start()) {
                const { room } = activeSeat;
                room.startInterval(() => {
                    room.decrementCountdown();
                    sendPlayerSnapshots(room);
                }, 1000);
                sendPlayerSnapshots(room);
            }
            return;
        case SocketAction.END:
            if (activeSeat && activeSeat.room.host === activeSeat.id && activeSeat.room.end()) {
                sendPlayerSnapshots(activeSeat.room);
            }
            return;
        case SocketAction.SETTINGS_UPDATE:
            if (activeSeat && activeSeat.room.host === activeSeat.id) {
                activeSeat.room.setSettings(activeSeat.id, command.payload.settings);
                sendPlayerSnapshots(activeSeat.room);
            }
            return;
        case SocketAction.ENTER_WORD: {
            const result: GuessResult = activeSeat?.room.enterWord(activeSeat.id, command.payload.current) ?? {
                kind: 'rejected',
                reason: 'ineligible',
            };

            if (activeSeat && result.kind === 'accepted') {
                sendPlayerSnapshots(activeSeat.room);
            }

            sendToSocket(socket, { action: SocketAction.GUESS_RESULT, payload: result });
            return;
        }
    }
};

const init = (server: Server, { origins, secure }: BrowserSessionOptions): void => {
    const wsServer = new ws.Server({ noServer: true });

    server.on('upgrade', (request, transport, head) => {
        const sessionId = readBrowserSession(request.headers.cookie, secure);

        if (request.url !== '/socket' || !origins.has(request.headers.origin ?? '') || !sessionId) {
            transport.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
            return;
        }

        wsServer.handleUpgrade(request, transport, head, (socket) => {
            const appSocket = socket as AppSocket;
            appSocket.sessionId = sessionId;
            sendToSocket(appSocket, {
                action: SocketAction.SESSION_READY,
                payload: { canResume: sessionSeats.has(sessionId) },
            });

            socket.on('message', (data, isBinary) => {
                if (isBinary) return;

                const command = decodeCommand(data);
                if (command) handleCommand(appSocket, command);
            });

            socket.on('close', () => {
                const seat = sessionSeats.get(sessionId);
                if (seat && seatSockets.get(seat.id) === appSocket) exitSeat(appSocket, seat, true);
            });
        });
    });
};

export default init;
