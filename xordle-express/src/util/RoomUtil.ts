import XordleRoom from './XordleRoom';

const ROOMS = new Map<string, XordleRoom>();
const ROOM_TIMEOUTS = new Map<string, ReturnType<typeof setTimeout>>();
const TIME_TO_REMOVE_ROOM = 60000;

const clearRoomTimeout = (roomId: string): boolean => {
    const roomTimeout = ROOM_TIMEOUTS.get(roomId);
    if (!roomTimeout) return false;

    clearTimeout(roomTimeout);
    ROOM_TIMEOUTS.delete(roomId);
    return true;
};

const randomID = (): string => {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let result = '';
    for (let i = 0; i < 5; i++) {
        result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
};

export const create = (host: string, hostName?: string, onDeadline?: (room: XordleRoom) => void): XordleRoom => {
    let id = randomID();
    while (ROOMS.has(id)) id = randomID();

    const room = new XordleRoom(id, host, hostName, clearRoomTimeout, onDeadline);
    ROOMS.set(id, room);
    return room;
};

export const remove = (room: XordleRoom, onExpired: () => void): void => {
    const id = room.getID();
    if (ROOM_TIMEOUTS.has(id)) return;

    const timeout = setTimeout(() => {
        if (ROOM_TIMEOUTS.get(id) !== timeout) return;

        ROOM_TIMEOUTS.delete(id);
        if (ROOMS.get(id) !== room || room.users.size) return;

        room.stopDeadlineTimer();
        ROOMS.delete(id);
        onExpired();
    }, TIME_TO_REMOVE_ROOM);

    ROOM_TIMEOUTS.set(id, timeout);
};

export const get = (room: string): XordleRoom | undefined => ROOMS.get(room);

export const print = (): void => {
    console.log(ROOMS);
};
