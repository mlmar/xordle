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
    deadlineTimer: number;
}

const ENTRY_TIMEOUT_MS = 5000;

const App = () => {
    const client = useSocketClient();
    const [state, dispatch] = useReducer(reducer, initialState);

    const pendingEntry = useRef<PendingEntry | null>(null);
    const connectionReady = useRef(false);
    const skipReconnect = useRef(false);

    const clearPendingEntry = useCallback(() => {
        window.clearTimeout(pendingEntry.current?.deadlineTimer);
        pendingEntry.current = null;
    }, []);

    useEffect(() => clearPendingEntry, [clearPendingEntry]);

    useEffect(
        () =>
            client.onDisconnect((reason) => {
                connectionReady.current = false;
                clearPendingEntry();
                const notice =
                    reason === 'seat-moved'
                        ? 'This room is open in another tab. Reload to return here.'
                        : 'Connection lost. Reload to reconnect.';
                dispatch({ type: 'viewMain', notice });
            }),
        [client, clearPendingEntry],
    );

    // Replace the socket so an old reply cannot resolve a later entry with the same action.
    const abandonEntry = () => {
        const entry = pendingEntry.current;
        if (!entry) return;

        clearPendingEntry();

        // LEAVE follows the entry on the wire if the server already attached this socket.
        client.emit({ action: SocketAction.LEAVE });
        connectionReady.current = false;
        skipReconnect.current = true;
        client.init();
        dispatch({ type: 'viewMain' });
    };

    const requestEntry = (command: EntryCommand): boolean => {
        if (!connectionReady.current || pendingEntry.current || !client.emit(command)) return false;

        pendingEntry.current = {
            command,
            deadlineTimer: window.setTimeout(abandonEntry, ENTRY_TIMEOUT_MS),
        };
        return true;
    };

    // Send the saved name first so subsequent room commands use it.
    useSocketClientEvent(SocketAction.SESSION_READY, ({ canResume }) => {
        const previousName = localStorage.getItem('xordle_name');
        const isReplacement = skipReconnect.current;
        connectionReady.current = true;
        skipReconnect.current = false;

        localStorage.removeItem('xordle_id');
        if (previousName !== null) client.setName(previousName);
        if (canResume && !isReplacement) requestEntry({ action: SocketAction.RECONNECT });
    });

    useSocketClientEvent(SocketAction.ROOM_SNAPSHOT, ({ snapshot, entry }) => {
        const receivedAt = performance.now();

        if (!entry) {
            dispatch({ type: 'updateRoom', snapshot, receivedAt });
            return;
        }

        // Only the entry response can resolve a request. Queued room broadcasts can arrive first.
        const pending = pendingEntry.current;
        if (!pending || pending.command.action !== entry) return;

        clearPendingEntry();
        dispatch({ type: 'viewGame', snapshot, receivedAt });
    });

    useSocketClientEvent(SocketAction.ROOM_ENTRY_FAILED, ({ command }) => {
        if (pendingEntry.current?.command.action !== command) return;

        clearPendingEntry();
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
                        <Game snapshot={state.snapshot} receivedAt={state.receivedAt} resetCount={state.resetCount}>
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
                        {state.notice && <p role='status'>{state.notice}</p>}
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
    receivedAt: number;
    resetCount: number;
    notice?: string;
};

type AppAction =
    | { type: 'viewMain'; notice?: string }
    | { type: 'viewCodeInput' }
    | { type: 'viewGame' | 'updateRoom'; snapshot: RoomSnapshot; receivedAt: number }
    | { type: 'setCodeInput' | 'setNameInput'; payload: string };

// Ignore queued updates for a room after Back has cleared its snapshot.
const reducer = (state: XordleState, action: AppAction): XordleState => {
    switch (action.type) {
        case 'viewMain':
            return { ...state, view: 'main', roomCode: '', snapshot: null, notice: action.notice };
        case 'viewGame':
            return {
                ...state,
                view: 'game',
                snapshot: action.snapshot,
                receivedAt: action.receivedAt,
                resetCount: 0,
            };
        case 'updateRoom': {
            if (state.snapshot?.room.id !== action.snapshot.room.id) return state;

            // Count resets even when React batches the lobby and next start into one render.
            const reset =
                state.snapshot.room.status !== RoundStatus.Lobby && action.snapshot.room.status === RoundStatus.Lobby;
            return {
                ...state,
                snapshot: action.snapshot,
                receivedAt: action.receivedAt,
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
    receivedAt: 0,
    resetCount: 0,
};

export default App;
