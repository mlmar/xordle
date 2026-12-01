import { v4, validate as validateUUID } from 'uuid';
import ws from 'ws';
import type { Server } from 'http';
import {
    RoundStatus,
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

interface AppSocket extends ws.WebSocket {
    id: string;
    name?: string;
    room?: string;
}

const CLIENTS = new Map<string, AppSocket>();
const DISCONNECTED_CLIENTS = new Map<string, string>();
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
        case SocketAction.RECONNECT:
            if (typeof payload.previousID === 'string' && validateUUID(payload.previousID)) {
                return { action, payload: { previousID: payload.previousID } };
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
    // Omit connection IDs because they also identify seats eligible for reconnect.
    const standings = status === RoundStatus.Finished ? winOrder.map(({ name, attempts }) => ({ name, attempts })) : [];
    const settings = room.getSettings();

    for (const id of ids) {
        const player = room.getPlayerData(id);
        if (!player) continue;

        sendToSocket(CLIENTS.get(id), {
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

const getJoinedRoom = (socket: AppSocket): XordleRoom | undefined => {
    if (!socket.room) return;

    const room = roomUtil.get(socket.room);
    if (room?.users.has(socket.id)) return room;
};

const failEntry = (socket: AppSocket, payload: RoomEntryFailure): void => {
    sendToSocket(socket, { action: SocketAction.ROOM_ENTRY_FAILED, payload });
};

const joinRoom = (socket: AppSocket, room: XordleRoom, command: RoomEntryCommand): void => {
    socket.room = room.getID();
    room.addUser(socket.id, socket.name);
    sendPlayerSnapshots(room, { entry: { id: socket.id, command } });
};

const handleJoin = (socket: AppSocket, id: string, joinedRoom: XordleRoom | undefined): void => {
    if (joinedRoom?.getID() === id) {
        sendPlayerSnapshots(joinedRoom, {
            ids: [socket.id],
            entry: { id: socket.id, command: SocketAction.JOIN },
        });
        return;
    }

    if (joinedRoom) {
        failEntry(socket, { command: SocketAction.JOIN, reason: 'already-in-room' });
        return;
    }

    const room = roomUtil.get(id);
    if (!room) {
        failEntry(socket, { command: SocketAction.JOIN, reason: 'room-unavailable' });
        return;
    }

    joinRoom(socket, room, SocketAction.JOIN);
};

// Move the inactive record before joining so the round can recover its original Player.
const handleReconnect = (socket: AppSocket, previousID: string, joinedRoom: XordleRoom | undefined): void => {
    if (joinedRoom) {
        failEntry(socket, { command: SocketAction.RECONNECT, reason: 'already-in-room' });
        return;
    }

    const roomId = DISCONNECTED_CLIENTS.get(previousID);
    const room = roomId ? roomUtil.get(roomId) : undefined;

    if (!room?.refreshUser(previousID, socket.id)) {
        const previousSocket = CLIENTS.get(previousID);

        // A refresh can connect before the old socket closes. Only its close makes the seat available.
        if (previousSocket && previousSocket !== socket && getJoinedRoom(previousSocket)) {
            failEntry(socket, { command: SocketAction.RECONNECT, reason: 'reconnect-pending-close' });
        } else {
            DISCONNECTED_CLIENTS.delete(previousID);
            failEntry(socket, { command: SocketAction.RECONNECT, reason: 'reconnect-unavailable' });
        }
        return;
    }

    DISCONNECTED_CLIENTS.delete(previousID);
    joinRoom(socket, room, SocketAction.RECONNECT);
};

const handleLeave = (socket: AppSocket, room: XordleRoom): void => {
    const users = room.removeUser(socket.id);
    socket.room = undefined;

    // An empty room uses the existing pause and expiry policy.
    if (users.size === 0) {
        room.pauseInterval();
        roomUtil.remove(room.getID());
        return;
    }

    sendPlayerSnapshots(room);
};

const handleClose = (socket: AppSocket): void => {
    CLIENTS.delete(socket.id);
    const room = getJoinedRoom(socket);

    // Only an unexpected disconnect leaves a record eligible for automatic rejoin.
    if (room) {
        handleLeave(socket, room);
        DISCONNECTED_CLIENTS.set(socket.id, room.getID());
    }
};

// Each command applies the existing room rules before publishing the resulting state.
const handleCommand = (socket: AppSocket, command: ClientCommand): void => {
    const room = getJoinedRoom(socket);

    switch (command.action) {
        case SocketAction.SET_NAME:
            socket.name = command.payload.name;
            return;
        case SocketAction.CREATE:
            if (room) {
                failEntry(socket, { command: command.action, reason: 'already-in-room' });
                return;
            }

            socket.room = roomUtil.create(socket.id, socket.name);
            sendPlayerSnapshots(roomUtil.get(socket.room)!, { entry: { id: socket.id, command: command.action } });
            return;
        case SocketAction.JOIN:
            handleJoin(socket, command.payload.room, room);
            return;
        case SocketAction.RECONNECT:
            handleReconnect(socket, command.payload.previousID, room);
            return;
        case SocketAction.LEAVE:
            if (room) handleLeave(socket, room);
            return;
        case SocketAction.START:
            if (room && room.host === socket.id && room.start()) {
                room.startInterval(() => {
                    room.decrementCountdown();
                    sendPlayerSnapshots(room);
                }, 1000);
                sendPlayerSnapshots(room);
            }
            return;
        case SocketAction.END:
            if (room && room.host === socket.id && room.end()) {
                sendPlayerSnapshots(room);
            }
            return;
        case SocketAction.SETTINGS_UPDATE:
            if (room && room.host === socket.id) {
                room.setSettings(socket.id, command.payload.settings);
                sendPlayerSnapshots(room);
            }
            return;
        case SocketAction.ENTER_WORD: {
            const result: GuessResult = room?.enterWord(socket.id, command.payload.current) ?? {
                kind: 'rejected',
                reason: 'ineligible',
            };

            if (room && result.kind === 'accepted') {
                sendPlayerSnapshots(room);
            }

            sendToSocket(socket, { action: SocketAction.GUESS_RESULT, payload: result });
            return;
        }
    }
};

const init = (server: Server): void => {
    const wsServer = new ws.Server({ server });
    wsServer.on('connection', (socket) => {
        const appSocket = socket as AppSocket;
        appSocket.id = v4();
        CLIENTS.set(appSocket.id, appSocket);
        sendToSocket(appSocket, { action: SocketAction.SET_ID, payload: appSocket.id });

        socket.on('message', (data, isBinary) => {
            if (isBinary) return;

            const command = decodeCommand(data);
            if (command) handleCommand(appSocket, command);
        });

        socket.on('close', () => handleClose(appSocket));
    });
};

export default init;
