import {
    SEAT_MOVED_CLOSE_CODE,
    SocketAction,
    type ClientCommand,
    type ServerEvent,
    type ServerEventPayloads,
} from '@xordle/common';

type DisconnectReason = 'seat-moved' | 'connection-lost';

const bootstrapSession = async (): Promise<void> => {
    const response = await fetch('/api/session', { method: 'POST', signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error('Session setup failed');
};

// Serialize initial cookie issuance across tabs that share this browser profile.
const setupSession = async (): Promise<void> => {
    if (navigator.locks) {
        await navigator.locks.request('xordle-session', bootstrapSession);
        return;
    }

    await bootstrapSession();
};

type ServerAction = keyof ServerEventPayloads;
type ActionCallback<Action extends ServerAction> = (payload: ServerEventPayloads[Action]) => void;

export class SocketClient {
    private ws: WebSocket | null = null;
    private initialization = 0;
    private sessionSetup?: Promise<void>;
    private readonly disconnectListeners = new Set<(reason: DisconnectReason) => void>();
    private readonly listeners: { [Action in ServerAction]: Set<ActionCallback<Action>> } = {
        [SocketAction.SESSION_READY]: new Set(),
        [SocketAction.ROOM_SNAPSHOT]: new Set(),
        [SocketAction.ROOM_ENTRY_FAILED]: new Set(),
        [SocketAction.GUESS_RESULT]: new Set(),
    };

    listen<Action extends ServerAction>(action: Action, callback: ActionCallback<Action>): void {
        this.listeners[action].add(callback);
    }

    removeListener<Action extends ServerAction>(action: Action, callback: ActionCallback<Action>): void {
        this.listeners[action].delete(callback);
    }

    emit(command: ClientCommand): boolean {
        if (this.ws?.readyState !== WebSocket.OPEN) return false;

        this.ws.send(JSON.stringify(command));
        return true;
    }

    setName(name: string): void {
        localStorage.setItem('xordle_name', name);
        this.emit({ action: SocketAction.SET_NAME, payload: { name } });
    }

    private notify<Action extends ServerAction>(action: Action, payload: ServerEventPayloads[Action]): void {
        if (!Object.hasOwn(this.listeners, action)) return;

        this.listeners[action].forEach((callback) => callback(payload));
    }

    onDisconnect(callback: (reason: DisconnectReason) => void): () => void {
        this.disconnectListeners.add(callback);
        return () => void this.disconnectListeners.delete(callback);
    }

    init(): void {
        const generation = ++this.initialization;
        this.ws?.close();
        this.ws = null;

        // React's setup cycle can replace the caller while the same bootstrap is in flight.
        this.sessionSetup ??= setupSession().finally(() => {
            this.sessionSetup = undefined;
        });

        void this.sessionSetup
            .then(() => {
                if (this.initialization === generation) this.openSocket();
            })
            .catch(() => {
                if (this.initialization === generation) this.notifyDisconnect('connection-lost');
            });
    }

    private openSocket(): void {
        const url = new URL('/socket', window.location.href);
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
        const socket = new WebSocket(url);
        this.ws = socket;

        socket.addEventListener('close', ({ code }) => {
            if (this.ws !== socket) return;

            this.ws = null;
            this.notifyDisconnect(code === SEAT_MOVED_CLOSE_CODE ? 'seat-moved' : 'connection-lost');
        });

        // Ignore frames from a connection that has been replaced during initialization.
        socket.addEventListener('message', ({ data }) => {
            if (this.ws !== socket) return;

            let event: ServerEvent;
            try {
                // The server publishes the shared event contract from the same release.
                event = JSON.parse(data);
            } catch {
                return;
            }

            if (typeof event?.action === 'string') {
                this.notify(event.action, event.payload);
            }
        });
    }

    private notifyDisconnect(reason: DisconnectReason): void {
        this.disconnectListeners.forEach((callback) => callback(reason));
    }

    destroy(): void {
        this.initialization++;
        this.ws?.close();
        this.ws = null;
        this.disconnectListeners.clear();
        Object.values(this.listeners).forEach((listeners) => listeners.clear());
    }
}
