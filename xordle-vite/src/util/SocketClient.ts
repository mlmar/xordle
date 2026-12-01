import { SocketAction, type ClientCommand, type ServerEvent, type ServerEventPayloads } from '@xordle/common';
import { SOCKET_URL } from './SystemUtil';

type ServerAction = keyof ServerEventPayloads;
type ActionCallback<Action extends ServerAction> = (payload: ServerEventPayloads[Action]) => void;

export class SocketClient {
    private ws: WebSocket | null = null;
    private readonly listeners: { [Action in ServerAction]: Set<ActionCallback<Action>> } = {
        [SocketAction.SET_ID]: new Set(),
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

    init(): void {
        this.ws?.close();

        const socket = new WebSocket(SOCKET_URL);
        this.ws = socket;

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

    destroy(): void {
        this.ws?.close();
        this.ws = null;
        Object.values(this.listeners).forEach((listeners) => listeners.clear());
    }
}
