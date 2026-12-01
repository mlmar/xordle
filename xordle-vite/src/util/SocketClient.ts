import { SocketAction } from '@xordle/common';
import { SOCKET_URL } from './SystemUtil';

type ActionCallback = (payload: any) => void;

export class SocketClient {
    id: string | null = null;
    name: string | null = null;
    room: string | null = null;

    private ws: WebSocket | null = null;
    private listeners = new Map<SocketAction, ActionCallback[]>();

    private handleSetId = (id: string) => {
        this.id = id;
        const previousID = localStorage.getItem('xordle_id');
        if (previousID) {
            console.log('Reconnecting...');
            this.emit(SocketAction.RECONNECT, { previousID });
        }
        const previousName = localStorage.getItem('xordle_name');
        if (previousName) {
            this.setName(previousName);
        }
        localStorage.setItem('xordle_id', id);
        console.log('Socket initialized');
    };

    listen(action: SocketAction, callback: ActionCallback): void {
        const listeners = this.listeners.get(action) ?? [];
        listeners.push(callback);
        this.listeners.set(action, listeners);
    }

    removeListener(action: SocketAction, callback: ActionCallback): void {
        const remainingListeners = this.listeners.get(action)?.filter((listener) => listener !== callback);

        if (!remainingListeners?.length) {
            this.listeners.delete(action);
            return;
        }

        this.listeners.set(action, remainingListeners);
    }

    emit<T>(action: SocketAction, payload?: T): void {
        if (this.ws) {
            this.ws.send(JSON.stringify({ action, payload }));
        } else {
            console.warn('No client found');
        }
    }

    setName(val: string): void {
        localStorage.setItem('xordle_name', val);
        this.emit(SocketAction.SET_NAME, { name: val });
    }

    setRoom(val: string | null): void {
        this.room = val;
    }

    init(): void {
        if (this.ws) {
            console.warn('Client already initialized. Removing existing client...');
            this.ws.close();
        }

        this.removeListener(SocketAction.SET_ID, this.handleSetId);
        this.listen(SocketAction.SET_ID, this.handleSetId);

        this.ws = new WebSocket(SOCKET_URL);

        this.ws.addEventListener('message', (event) => {
            const { data } = event;
            const { action, payload } = JSON.parse(data);
            if (this.listeners.has(action)) {
                if (import.meta.env.DEV) {
                    console.log('Message from server:', { action, payload });
                }
                this.listeners.get(action)!.forEach((func) => func(payload));
            }
        });

        this.ws.addEventListener('close', () => {
            console.warn('Client closed.');
        });
    }

    destroy(): void {
        if (this.ws) {
            this.ws.close();
            this.ws = null;
            this.listeners.forEach((_value, key) => this.listeners.delete(key));
        }
    }
}
