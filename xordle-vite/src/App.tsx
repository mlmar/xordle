import { useCallback, useEffect, useReducer, useRef } from 'react';
import './App.css';
import CONSTANTS from './util/Constants';
import Menu from './modules/Menu';
import Game from './modules/Game';
import { useSocketClient } from '@/hooks/useSocketClient.ts';
import { useSocketClientEvent } from '@/hooks/useSocketClientEvent.ts';
import {
    RoundStatus,
    SocketAction,
    type ClientCommand,
    type RoomEntryCommand,
    type RoomSnapshot,
} from '@xordle/common';

type EntryCommand = Extract<ClientCommand, { action: RoomEntryCommand }>;

interface PendingEntry {
    command: EntryCommand;
    retries: number;
    deadlineTimer: number;
    retryTimer?: number;
}

const CONNECTION_ID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const ENTRY_TIMEOUT_MS = 5000;
const RECONNECT_RETRY_MS = 100;
const MAX_RECONNECT_RETRIES = 5;

const App = () => {
    const client = useSocketClient();
    const [state, dispatch] = useReducer(reducer, initialState);

    const pendingEntry = useRef<PendingEntry | null>(null);
    const connectionId = useRef<string | null>(null);
    const skipReconnect = useRef(false);

    const clearPendingEntry = useCallback(() => {
        window.clearTimeout(pendingEntry.current?.deadlineTimer);
        window.clearTimeout(pendingEntry.current?.retryTimer);
        pendingEntry.current = null;
    }, []);

    useEffect(() => clearPendingEntry, [clearPendingEntry]);

    const rememberConnection = () => {
        if (connectionId.current) localStorage.setItem('xordle_id', connectionId.current);
    };

    const finishEntry = () => {
        clearPendingEntry();
        rememberConnection();
    };

    // Replace the socket so an old reply cannot resolve a later entry with the same action.
    const abandonEntry = () => {
        const entry = pendingEntry.current;
        if (!entry) return;

        clearPendingEntry();

        // Only clear an ID from this attempt. Another tab may already have saved its own.
        const savedID = localStorage.getItem('xordle_id');
        const previousID = entry.command.action === SocketAction.RECONNECT ? entry.command.payload.previousID : null;
        if (savedID && (savedID === connectionId.current || savedID === previousID)) {
            localStorage.removeItem('xordle_id');
        }

        // LEAVE follows the entry on the wire if the server already attached this socket.
        client.emit({ action: SocketAction.LEAVE });
        connectionId.current = null;
        skipReconnect.current = true;
        client.init();
        dispatch({ type: 'viewMain' });
    };

    const requestEntry = (command: EntryCommand): boolean => {
        if (!connectionId.current || pendingEntry.current || !client.emit(command)) return false;

        pendingEntry.current = {
            command,
            retries: 0,
            deadlineTimer: window.setTimeout(abandonEntry, ENTRY_TIMEOUT_MS),
        };
        return true;
    };

    // Send the saved name first so subsequent room commands use it.
    useSocketClientEvent(SocketAction.SET_ID, (id) => {
        const previousID = localStorage.getItem('xordle_id');
        const previousName = localStorage.getItem('xordle_name');
        const isReplacement = skipReconnect.current;
        connectionId.current = id;
        skipReconnect.current = false;

        if (previousName !== null) client.setName(previousName);

        // A second refresh can still use the previous ID while the first reconnect is pending.
        const shouldReconnect = !isReplacement && previousID && CONNECTION_ID_PATTERN.test(previousID);
        if (shouldReconnect && requestEntry({ action: SocketAction.RECONNECT, payload: { previousID } })) {
            return;
        }

        // A replacement socket has no room yet. Preserve an ID another tab saved in the meantime.
        if (!isReplacement || previousID === null) rememberConnection();
    });

    useSocketClientEvent(SocketAction.ROOM_SNAPSHOT, ({ snapshot, entry }) => {
        if (!entry) {
            dispatch({ type: 'updateRoom', snapshot });
            return;
        }

        // Only the entry response can resolve a request. Queued room broadcasts can arrive first.
        const pending = pendingEntry.current;
        if (!pending || pending.command.action !== entry) return;

        finishEntry();
        dispatch({ type: 'viewGame', snapshot });
    });

    useSocketClientEvent(SocketAction.ROOM_ENTRY_FAILED, ({ command, reason }) => {
        const entry = pendingEntry.current;
        if (!entry || entry.command.action !== command) return;

        // Give the previous connection a short window to close without taking over a live tab.
        if (reason === 'reconnect-pending-close' && entry.retries < MAX_RECONNECT_RETRIES) {
            entry.retries++;
            entry.retryTimer = window.setTimeout(() => {
                entry.retryTimer = undefined;
                if (!client.emit(entry.command)) abandonEntry();
            }, RECONNECT_RETRY_MS);
            return;
        }

        finishEntry();
        dispatch({ type: 'viewMain' });
    });

    const handleMenuClick = (id: string) => {
        if (pendingEntry.current) return;

        switch (id) {
            case CONSTANTS.CREATE:
                requestEntry({ action: SocketAction.CREATE });
                break;
            case CONSTANTS.JOIN:
                dispatch({ type: 'viewCodeInput' });
                break;
            case CONSTANTS.PLAY:
                if (state.roomCode.length === 5) {
                    requestEntry({ action: SocketAction.JOIN, payload: { room: state.roomCode } });
                }
                break;
            default:
                console.log(id);
                return;
        }
    };

    const handleBack = () => {
        if (pendingEntry.current) {
            abandonEntry();
            return;
        }

        client.emit({ action: SocketAction.LEAVE });
        dispatch({ type: 'viewMain' });
    };

    const handleCodeInput = (event: React.ChangeEvent) => {
        dispatch({
            type: 'setCodeInput',
            payload: (event.target as HTMLInputElement).value
                .replace(/[^a-z]/gi, '')
                .substring(0, 5)
                .toUpperCase(),
        });
    };

    const handleSubmit = (event: React.SubmitEvent) => {
        event.preventDefault();
        handleMenuClick(CONSTANTS.PLAY);
    };

    const getCodeInput = () => {
        return (
            <form className='flex-col' onSubmit={handleSubmit}>
                <input
                    className='input'
                    type='text'
                    placeholder='ROOM CODE'
                    value={state.roomCode}
                    onChange={handleCodeInput}
                    spellCheck='false'
                    autoComplete='false'
                    autoFocus
                />
                <button
                    className={'flex play-btn ' + (state.roomCode.length === 5 ? '' : 'hidden')}
                    onClick={() => handleMenuClick(CONSTANTS.PLAY)}
                >
                    <img src={CONSTANTS.TRIANGLE_RIGHT} alt='Play Button' />
                </button>
            </form>
        );
    };

    const handleNameInput = (event: React.ChangeEvent<HTMLInputElement>) => {
        const val = event.target.value
            .replace(/[^a-z]/gi, '')
            .substring(0, 5)
            .toUpperCase();

        dispatch({
            type: 'setNameInput',
            payload: val,
        });

        client.setName(val);
    };

    const getNameInput = () => {
        return (
            <div className='flex-col'>
                <input
                    className='input'
                    type='text'
                    placeholder='PLAYER NAME'
                    value={state.name}
                    onChange={handleNameInput}
                    spellCheck='false'
                    autoComplete='false'
                    autoFocus
                />
            </div>
        );
    };

    const getView = () => {
        const backBtn = state.view !== 'main' && (
            <button className='back-btn' onClick={handleBack}>
                BACK
            </button>
        );
        switch (state.view) {
            case 'game':
                return (
                    state.snapshot && (
                        <Game snapshot={state.snapshot} resetCount={state.resetCount}>
                            {backBtn}
                        </Game>
                    )
                );
            case 'codeInput':
                return (
                    <section className='main-screen flex-col flex-fill'>
                        {backBtn}
                        <h1 className='flex title-label'> XORDLE </h1>
                        {getCodeInput()}
                    </section>
                );
            default:
                return (
                    <section className='main-screen flex-col flex-fill'>
                        {backBtn}
                        <h1 className='flex title-label'> XORDLE </h1>
                        {getNameInput()}
                        <Menu options={CONSTANTS.MENU_OPTIONS} onClick={handleMenuClick} />
                    </section>
                );
        }
    };

    return <main className='app'>{getView()}</main>;
};

type XordleState = {
    view: 'main' | 'codeInput' | 'game';
    roomCode: string;
    name: string;
    snapshot: RoomSnapshot | null;
    resetCount: number;
};

type AppAction =
    | { type: 'viewMain' | 'viewCodeInput' }
    | { type: 'viewGame' | 'updateRoom'; snapshot: RoomSnapshot }
    | { type: 'setCodeInput' | 'setNameInput'; payload: string };

// Ignore queued updates for a room after Back has cleared its snapshot.
const reducer = (state: XordleState, action: AppAction): XordleState => {
    switch (action.type) {
        case 'viewMain':
            return { ...state, view: 'main', roomCode: '', snapshot: null };
        case 'viewGame':
            return { ...state, view: 'game', snapshot: action.snapshot, resetCount: 0 };
        case 'updateRoom': {
            if (state.snapshot?.room.id !== action.snapshot.room.id) return state;

            // Count resets even when React batches the lobby and next start into one render.
            const reset =
                state.snapshot.room.status !== RoundStatus.Lobby && action.snapshot.room.status === RoundStatus.Lobby;
            return {
                ...state,
                snapshot: action.snapshot,
                resetCount: state.resetCount + Number(reset),
            };
        }
        case 'viewCodeInput':
            return { ...state, view: 'codeInput' };
        case 'setCodeInput':
            return { ...state, roomCode: action.payload };
        case 'setNameInput':
            return { ...state, name: action.payload };
    }
};

const initialState: XordleState = {
    view: 'main',
    roomCode: '',
    name: localStorage.getItem('xordle_name') ?? '',
    snapshot: null,
    resetCount: 0,
};

export default App;
