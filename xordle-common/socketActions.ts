import type { PlayerData, Settings, WinEntry, XordleRoomData } from './types.ts';

export const SEAT_MOVED_CLOSE_CODE = 4001;

export const SocketAction = {
    CREATE: 'CREATE',
    END: 'END',
    ENTER_WORD: 'ENTER_WORD',
    JOIN: 'JOIN',
    LEAVE: 'LEAVE',
    GUESS_RESULT: 'GUESS_RESULT',
    RECONNECT: 'RECONNECT',
    ROOM_ENTRY_FAILED: 'ROOM_ENTRY_FAILED',
    ROOM_SNAPSHOT: 'ROOM_SNAPSHOT',
    SESSION_READY: 'SESSION_READY',
    SET_NAME: 'SET_NAME',
    SETTINGS_UPDATE: 'SETTINGS_UPDATE',
    START: 'START',
} as const;

export interface ClientCommandPayloads {
    [SocketAction.CREATE]: undefined;
    [SocketAction.END]: undefined;
    [SocketAction.ENTER_WORD]: { current: string[] };
    [SocketAction.JOIN]: { room: string };
    [SocketAction.LEAVE]: undefined;
    [SocketAction.RECONNECT]: undefined;
    [SocketAction.SET_NAME]: { name: string };
    [SocketAction.SETTINGS_UPDATE]: { settings: Partial<Settings> };
    [SocketAction.START]: undefined;
}

// A missing payload stays absent in JSON for commands with no arguments.
export type ClientCommand = {
    [Action in keyof ClientCommandPayloads]: ClientCommandPayloads[Action] extends undefined
        ? { action: Action; payload?: undefined }
        : { action: Action; payload: ClientCommandPayloads[Action] };
}[keyof ClientCommandPayloads];

export interface RoomSnapshot {
    serverTimeMs: number;
    room: Omit<XordleRoomData, 'host' | 'winOrder'> & {
        isHost: boolean;
        winOrder: Omit<WinEntry, 'id'>[];
    };
    player: PlayerData;
    settings: Settings;
}

export type GuessResult =
    | { kind: 'accepted'; correct: boolean }
    | { kind: 'rejected'; reason: 'unknown-word' | 'duplicate' | 'ineligible' };

export type RoomEntryCommand = typeof SocketAction.CREATE | typeof SocketAction.JOIN | typeof SocketAction.RECONNECT;

export interface RoomEntryFailure {
    command: RoomEntryCommand;
    reason: 'already-in-room' | 'room-unavailable' | 'reconnect-unavailable';
}

export interface RoomSnapshotEvent {
    snapshot: RoomSnapshot;
    entry?: RoomEntryCommand;
}

export interface ServerEventPayloads {
    [SocketAction.SESSION_READY]: { canResume: boolean };
    [SocketAction.ROOM_SNAPSHOT]: RoomSnapshotEvent;
    [SocketAction.ROOM_ENTRY_FAILED]: RoomEntryFailure;
    [SocketAction.GUESS_RESULT]: GuessResult;
}

export type ServerEvent = {
    [Action in keyof ServerEventPayloads]: { action: Action; payload: ServerEventPayloads[Action] };
}[keyof ServerEventPayloads];
