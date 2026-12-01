// These values are the action names sent over the wire by both workspaces.
export const SocketAction = {
    CREATE: 'CREATE',
    END: 'END',
    ENTER_WORD: 'ENTER_WORD',
    JOIN: 'JOIN',
    LEAVE: 'LEAVE',
    PLAYER_UPDATE: 'PLAYER_UPDATE',
    RECONNECT: 'RECONNECT',
    SERVER_UPDATE: 'SERVER_UPDATE',
    SET_ID: 'SET_ID',
    SET_NAME: 'SET_NAME',
    SETTINGS_UPDATE: 'SETTINGS_UPDATE',
    START: 'START',
    UPDATE: 'UPDATE',
    VERIFY: 'VERIFY',
} as const;

export type SocketAction = (typeof SocketAction)[keyof typeof SocketAction];
