import Player from './Player';
import { RoundStatus, type RoomData } from '@xordle/common';

const generateName = (users: Set<string>, name?: string): string => name || 'PLAYER ' + users.size;

export { RoundStatus, type RoomData };

const HOST_REJOIN_GRACE_MS = 5000;

interface RemoveUserOptions {
    resumable?: boolean;
    onHostChange?: () => void;
}

class Room {
    id: string;
    host: string;
    users: Set<string>;
    players: Map<string, Player>;
    inactivePlayers: Map<string, Player>;
    interval: ReturnType<typeof setInterval> | null;
    paused: boolean;
    protected status: RoundStatus;
    message: string;
    private hostHandoff: ReturnType<typeof setTimeout> | undefined;
    protected _onClearTimeout: ((id: string) => boolean) | null;

    constructor(id: string, host: string, hostName?: string, onClearTimeout: ((id: string) => boolean) | null = null) {
        this.id = id;
        this.host = host;
        this.users = new Set([host]);
        this.players = new Map<string, Player>().set(host, new Player(host, generateName(this.users, hostName)));
        this.inactivePlayers = new Map<string, Player>();
        this.interval = null;
        this.paused = false;
        this.status = RoundStatus.Lobby;
        this.message = '';
        this._onClearTimeout = onClearTimeout;
    }

    getData(): RoomData {
        return {
            host: this.host,
            id: this.id,
            playerCount: this.users.size,
            status: this.status,
            message: this.message,
        };
    }

    getPlayerData(id: string): ReturnType<Player['getData']> | undefined {
        return this.players.get(id)?.getData();
    }

    getDefaultPlayerData(): ReturnType<typeof Player.getDefaultData> {
        return Player.getDefaultData();
    }

    getID(): string {
        return this.id;
    }

    getHost(): string {
        return this.host;
    }

    addUser(user: string, name?: string, onHostChange?: () => void): void {
        // A repeat JOIN should keep the connected player's board and name.
        if (this.players.has(user)) return;

        this.users.add(user);
        this.players.set(user, this.inactivePlayers.get(user) || new Player(user, generateName(this.users, name)));
        this.inactivePlayers.delete(user);

        if (this._onClearTimeout?.(this.id)) this.unpauseInterval();
        this.updateHost(onHostChange);
    }

    removeUser(user: string, { resumable = false, onHostChange }: RemoveUserOptions = {}): Set<string> {
        const player = this.players.get(user);
        if (!player) return this.users;

        this.users.delete(user);
        this.players.delete(user);

        if (resumable) this.inactivePlayers.set(user, player);

        this.updateHost(onHostChange);
        return this.users;
    }

    // A reconnect keeps the host seat during a brief gap. Explicit departure hands off immediately.
    private updateHost(onHostChange?: () => void): void {
        const next = this.users.values().next().value;

        if (!next || this.users.has(this.host)) {
            clearTimeout(this.hostHandoff);
            this.hostHandoff = undefined;
            return;
        }

        if (!this.inactivePlayers.has(this.host)) {
            this.host = next;
            return;
        }

        if (this.hostHandoff) return;

        this.hostHandoff = setTimeout(() => {
            this.hostHandoff = undefined;
            const replacement = this.users.values().next().value;

            if (replacement && !this.users.has(this.host)) {
                this.host = replacement;
                onHostChange?.();
            }
        }, HOST_REJOIN_GRACE_MS);
    }

    getUsers(): string[] {
        return Array.from(this.users);
    }

    getActiveUsers(): string[] {
        return Array.from(this.users).filter((user) => this.players.get(user));
    }

    startInterval(callback: () => void, time: number): void {
        if (this.interval) return;
        this.interval = setInterval(() => {
            if (!this.paused) callback();
        }, time);
    }

    stopInterval(): void {
        if (!this.interval) return;
        clearInterval(this.interval);
        this.interval = null;
    }

    pauseInterval(): void {
        this.paused = true;
        console.log('PROCESS: Pausing interval for', `[${this.id}]`);
    }

    unpauseInterval(): void {
        this.paused = false;
        console.log('PROCESS: Unpausing interval for', `[${this.id}]`);
    }
}

export default Room;
