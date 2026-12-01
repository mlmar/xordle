import { v4 } from 'uuid';
import ws from 'ws';
import { Server } from 'http';
import * as roomUtil from '../util/RoomUtil';
import { RoundStatus } from '../util/Room';
import type XordleRoom from '../util/XordleRoom';
import { SocketAction, type Settings } from '@xordle/common';

interface AppSocket extends ws.WebSocket {
    id: string;
    name: string;
    room: string;
}

type MessageListener = (socket: AppSocket, payload: any) => void;

const CLIENTS = new Map<string, AppSocket>();
const LISTENERS: Record<string, MessageListener> = {};
const DISCONNECTED_CLIENTS = new Map<string, string>();

const listen = (action: SocketAction, func: MessageListener): void => {
    LISTENERS[action] = func;
};

const broadcast = (sockets: string[], action: SocketAction, payload: unknown): void => {
    const message = JSON.stringify({ action, payload });

    sockets?.forEach((id) => {
        const client = CLIENTS.get(id);
        if (client) {
            client.send(message);
        } else {
            console.log('ERROR: Client', `[${id}]`, 'does not exist');
        }
    });
};

const sendToSocket = (socket: AppSocket | undefined, action: SocketAction, payload: unknown): void => {
    if (!socket) return;

    const message = JSON.stringify({ action, payload });
    socket.send(message);
};

// Each recipient gets the shared room state and their own board.
const sendPlayerSnapshots = (room: XordleRoom, ids = room.getActiveUsers()): void => {
    const roomData = room.getData();

    ids.forEach((id) => {
        sendToSocket(CLIENTS.get(id), SocketAction.SERVER_UPDATE, {
            player: room.getPlayerData(id),
            room: roomData,
        });
    });
};

const handleConnection = (socket: AppSocket): void => {
    const id = v4();
    socket.id = id;
    CLIENTS.set(id, socket);
    sendToSocket(socket, SocketAction.SET_ID, id);
    console.log('STATUS: Client', `[${socket.id}]`, 'connected to server');
};

const handleMessage = (socket: AppSocket, data: ws.RawData): void => {
    const message = JSON.parse(data.toString());
    const { action, payload } = message;
    console.log('MESSAGE:', `[${socket.id}]`, ':', message);
    if (LISTENERS[action]) LISTENERS[action](socket, payload);
};

const handleClose = (socket: AppSocket): void => {
    const { room, id } = socket;
    const roomObj = roomUtil.get(room);
    console.log('STATUS: Client', `[${id}]`, 'disconnected');
    if (roomObj) {
        handleLeave(socket);
        DISCONNECTED_CLIENTS.set(id, room);
    }
};

const handleJoin = (socket: AppSocket, payload: { room: string }): boolean => {
    const { room } = payload;
    const roomObj = roomUtil.get(room);

    if (!roomObj) {
        console.log('STATUS: Room', `[${room}]`, 'does not exist');
        return false;
    }

    socket.room = room;
    roomObj.addUser(socket.id, socket.name);
    roomUtil.print();
    console.log('STATUS: Client', `[${socket.id}]`, 'joined room', `[${payload.room}]`);

    // Send the joining player a board immediately, including in rooms with no running timer.
    sendToSocket(socket, SocketAction.SETTINGS_UPDATE, roomObj.getSettings());
    broadcast(roomObj.getActiveUsers(), SocketAction.JOIN, roomObj.getData());
    sendPlayerSnapshots(roomObj, [socket.id]);
    return true;
};

const handleLeave = (socket: AppSocket): void => {
    const { room, id } = socket;
    const roomObj = roomUtil.get(room);

    if (!roomObj?.users.has(id)) return;

    const wasActive = roomObj.getData().status === RoundStatus.Active;
    const users = roomObj.removeUser(id);

    // Clear membership so closing after an explicit LEAVE does not remove the player again.
    socket.room = '';

    if (users.size === 0) {
        roomObj.pauseInterval();
        roomUtil.remove(room);
        console.log('PROCESS: Starting room timeout for', `[${room}]`);
        return;
    }

    const ids = roomObj.getActiveUsers();
    const roomData = roomObj.getData();
    broadcast(ids, SocketAction.UPDATE, roomData);

    // A departure changes player eligibility only when it finishes an active round.
    if (wasActive && roomData.status === RoundStatus.Finished) {
        sendPlayerSnapshots(roomObj, ids);
    }
};

listen(SocketAction.SET_NAME, (socket, payload) => {
    socket.name = payload.name;
    console.log('NAME: Setting name for socket', `[${socket.id}]`, 'to', payload.name);
});

listen(SocketAction.RECONNECT, (socket, payload) => {
    const { previousID } = payload;
    console.log('RECONNECT: Socket', `[${previousID}]`, 'attempting to connect');
    const room = DISCONNECTED_CLIENTS.get(previousID);
    DISCONNECTED_CLIENTS.delete(previousID);

    const roomObj = roomUtil.get(room!);
    if (roomObj) {
        roomObj.refreshUser(previousID, socket.id);
    }

    sendToSocket(socket, SocketAction.RECONNECT, room);
});

listen(SocketAction.CREATE, (socket) => {
    const room = roomUtil.create(socket.id, socket.name);
    socket.room = room;
    sendToSocket(socket, SocketAction.CREATE, room);
    sendToSocket(socket, SocketAction.SETTINGS_UPDATE, roomUtil.get(room)!.getSettings());
    console.log('PROCESS: Creating room', `[${room}]`);
});

listen(SocketAction.JOIN, handleJoin);

listen(SocketAction.LEAVE, (socket) => {
    handleLeave(socket);
});

listen(SocketAction.VERIFY, (socket, payload) => {
    const { room } = payload;
    if (!roomUtil.get(room)) {
        console.log('ERROR: Room', `[${room}]`, 'does not exist');
        sendToSocket(socket, SocketAction.VERIFY, false);
    } else {
        sendToSocket(socket, SocketAction.VERIFY, room);
    }
});

listen(SocketAction.START, (socket) => {
    const { room } = socket;
    const roomObj = roomUtil.get(room);
    if (!roomObj || socket.id !== roomObj.host || !roomObj.start()) return;

    // Send after the countdown changes so the last tick delivers the reveal.
    roomObj.startInterval(() => {
        roomObj.decrementCountdown();
        sendPlayerSnapshots(roomObj);
    }, 1000);

    broadcast(roomObj.getActiveUsers(), SocketAction.SETTINGS_UPDATE, roomObj.getSettings());
    sendPlayerSnapshots(roomObj);
});

listen(SocketAction.END, (socket) => {
    const { room } = socket;
    const roomObj = roomUtil.get(room);
    if (!roomObj || socket.id !== roomObj.host || !roomObj.end()) return;

    const ids = roomObj.getActiveUsers();
    broadcast(ids, SocketAction.UPDATE, roomObj.getData());

    // Reset stops the timer, so send the cleared boards immediately.
    sendPlayerSnapshots(roomObj, ids);
});

listen(SocketAction.SETTINGS_UPDATE, (socket, payload: { settings?: Partial<Settings> }) => {
    const { room } = socket;
    const roomObj = roomUtil.get(room);
    if (!roomObj) return;
    const { settings } = payload;
    if (settings) {
        console.log('SETTINGS: Setting settings for room', `[${room}]`);
        const newSettings = roomObj.setSettings(socket.id, settings);
        broadcast(roomObj.getActiveUsers(), SocketAction.SETTINGS_UPDATE, newSettings);
    }
});

listen(SocketAction.ENTER_WORD, (socket, payload) => {
    const { room } = socket;
    const roomObj = roomUtil.get(room);
    if (!roomObj) return;

    const correct = roomObj.enterWord(socket.id, payload.current);
    const player = roomObj.getPlayerData(socket.id);

    if (!player) return;

    if (correct !== undefined) {
        const ids = roomObj.getActiveUsers();
        const roomData = roomObj.getData();
        broadcast(ids, SocketAction.UPDATE, roomData);

        // Finishing the round disables guessing for every player, including those who did not submit.
        if (roomData.status === RoundStatus.Finished) {
            sendPlayerSnapshots(roomObj, ids);
        }
    }

    // Keep the existing guess acknowledgment even when the player is ineligible to guess.
    sendToSocket(socket, SocketAction.PLAYER_UPDATE, { ...player, correct: correct ?? false });
});

const init = (server: Server): void => {
    console.log('SERVER: Initializing socket server');
    const wsServer = new ws.Server({ server });
    wsServer.on('connection', (socket) => {
        const appSocket = socket as AppSocket;
        handleConnection(appSocket);

        socket.on('message', (data) => {
            handleMessage(appSocket, data);
        });

        socket.on('close', () => {
            handleClose(appSocket);
        });
    });
};

export default init;
