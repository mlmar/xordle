// A single letter cell as stored in player history
export interface LetterData {
    letter: string;
    status: number;
}

// Deadlines use the server clock sampled in the enclosing snapshot.
export type TimerState = { deadlineMs: number } | { remainingMs: number };
export const CLUE_DURATION_MS = 31_000;

// Player state sent from server to client
export interface PlayerData {
    id: string;
    name: string;
    keys: Record<string, number>;
    history: LetterData[][];
    inProgress: boolean;
    clueTimer: TimerState | null;
    attempts: number;
}

// A single entry in the win order list
export interface WinEntry {
    id: string;
    name: string;
    attempts: number;
}

export const RoundStatus = {
    Lobby: 0,
    Active: 1,
    Finished: 2,
} as const;

export type RoundStatus = (typeof RoundStatus)[keyof typeof RoundStatus];

// Base room state shared between lobby and game
export interface RoomData {
    host: string;
    id: string;
    playerCount: number;
    status: RoundStatus;
    message: string;
}

// Full room state including game-specific fields
export interface XordleRoomData extends RoomData {
    word: string | null;
    winOrder: WinEntry[];
    gameTimer: TimerState | null;
}

export const Setting = {
    STOP_AT_FIRST_WINNER: 'STOP AT FIRST WINNER',
    GUESS_TIMER: 'GUESS TIMER',
    GAME_TIMER: 'GAME TIMER',
    WIN_BY_LEAST_ATTEMPTS: 'WIN BY LEAST ATTEMPTS',
    SIX_ATTEMPTS: 'SIX ATTEMPTS',
    CHAIN: 'CHAIN',
} as const;

export type Setting = (typeof Setting)[keyof typeof Setting];
export type Settings = Record<Setting, boolean>;
