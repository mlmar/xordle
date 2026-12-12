import { useEffect, useState } from 'react';
import './Game.css';
import { useSocketClient } from '@/hooks/useSocketClient.ts';
import GameBoard from './GameBoard';
import {
    CLUE_DURATION_MS,
    RoundStatus,
    Setting,
    SocketAction,
    type RoomSnapshot,
    type TimerState,
} from '@xordle/common';

const DISPLAY_INTERVAL_MS = 100;

const remainingMs = (timer: TimerState | null, serverTime: number): number => {
    if (!timer) return 0;
    if ('remainingMs' in timer) return timer.remainingMs;

    return Math.max(0, timer.deadlineMs - serverTime);
};

interface GameProps extends React.PropsWithChildren {
    snapshot: RoomSnapshot;
    receivedAt: number;
    resetCount: number;
}

// Render room state from the latest snapshot and keep unsubmitted letters local.
const Game = ({ snapshot, receivedAt, resetCount, children }: GameProps) => {
    const { room: gameData, player: playerData, settings, serverTimeMs } = snapshot;

    const client = useSocketClient();
    const [draft, setDraft] = useState<{ resetCount: number; letters: string[] }>({ resetCount, letters: [] });
    const [showSettings, setShowSettings] = useState(false);
    const [lastTick, setLastTick] = useState(0);
    const hasRunningClock =
        (gameData.gameTimer !== null && 'deadlineMs' in gameData.gameTimer) ||
        (playerData.clueTimer !== null && 'deadlineMs' in playerData.clueTimer);

    // Advance the display from the snapshot's server sample using only elapsed browser time.
    useEffect(() => {
        if (!hasRunningClock) return;

        const interval = window.setInterval(() => setLastTick(performance.now()), DISPLAY_INTERVAL_MS);
        return () => window.clearInterval(interval);
    }, [hasRunningClock]);

    const serverTime = serverTimeMs + Math.max(0, lastTick - receivedAt);
    const gameSeconds = Math.ceil(remainingMs(gameData.gameTimer, serverTime) / 1000);
    const clueProgress = Math.min(1, remainingMs(playerData.clueTimer, serverTime) / CLUE_DURATION_MS);
    const isLobby = gameData.status === RoundStatus.Lobby;

    // Clear unsubmitted letters even when a reset and the next start render together.
    if (draft.resetCount !== resetCount) {
        setDraft({ resetCount, letters: [] });
    }

    const handleShowSettingsClick = () => {
        setShowSettings((prev) => !prev);
    };

    const getSettingsPanel = () => {
        return (
            <div className='flex flex-col flex-fill settings-panel'>
                <button className='back-btn' onClick={handleShowSettingsClick}>
                    BACK
                </button>
                {Object.values(Setting).map((setting) => {
                    return (
                        <div className='flex flex-middle' key={setting}>
                            <input
                                type='checkbox'
                                className='flex'
                                checked={settings[setting]}
                                id={setting}
                                onChange={(event) => {
                                    client.emit({
                                        action: SocketAction.SETTINGS_UPDATE,
                                        payload: { settings: { [setting]: event.target.checked } },
                                    });
                                }}
                            />
                            <label className='flex flex-middle' htmlFor={setting}>
                                {setting}
                            </label>
                        </div>
                    );
                })}
            </div>
        );
    };

    const handleStartClick = () => {
        client.emit({ action: SocketAction.START });
    };

    const handleRestartClick = () => {
        client.emit({ action: SocketAction.END });
    };

    // Keep draft editing local. Only a complete row is sent to the server.
    const handleKeyPress = (letter: string | null) => {
        if (letter === 'ENTER') {
            if (draft.letters.length === 5) {
                client.emit({ action: SocketAction.ENTER_WORD, payload: { current: draft.letters } });
            }

            setDraft({ resetCount, letters: [] });
            return;
        }

        if (letter) {
            setDraft((prev) => {
                if (prev.letters.length === 5) return prev;

                return { ...prev, letters: [...prev.letters, letter] };
            });
            return;
        }

        setDraft((prev) => ({ ...prev, letters: prev.letters.slice(0, -1) }));
    };

    return (
        <div className='flex-col flex-fill game'>
            {isLobby && !showSettings && children}

            {gameData.status === RoundStatus.Finished && (
                <div className='flex-col flex-fill game-end'>
                    <label className='game-end-word underline'> {gameData.word} </label>
                    {gameData.winOrder.map(({ name, attempts }, i) => {
                        const tryStr = attempts > 0 ? 'TRIES' : 'TRY';
                        return i < 4 ? (
                            <label className='game-end-word' key={i + name}>
                                #{i + 1} - {name} ({attempts} {tryStr})
                            </label>
                        ) : null;
                    })}
                    <button className={!gameData.isHost ? 'hidden' : ''} onClick={handleRestartClick}>
                        RESTART
                    </button>
                </div>
            )}

            {!isLobby && (
                <GameBoard
                    keys={playerData.keys}
                    history={playerData.history}
                    current={draft.letters}
                    onKeyPress={handleKeyPress}
                    inProgress={playerData.inProgress}
                    timeRemaining={clueProgress}
                    showTimeRemaining={settings[Setting.GUESS_TIMER]}
                    keyboardDisabled={!playerData.inProgress}
                    room={gameData.id}
                    message={(settings[Setting.GAME_TIMER] ? '[' + gameSeconds + '] ' : '') + gameData.message}
                />
            )}

            {isLobby && (
                <div className='flex-col flex-fill game-lobby'>
                    <button
                        className='settings-btn flex floating-purple-text float-right'
                        onClick={handleShowSettingsClick}
                    >
                        SETTINGS
                    </button>
                    <label className='flex room-code'> {gameData.id} </label>
                    {!showSettings ? (
                        <>
                            <p className='flex-col flex-fill'>
                                {gameData.playerCount} PLAYER{gameData.playerCount > 1 ? 'S' : ''}
                            </p>
                            <button className='start-btn' onClick={handleStartClick}>
                                {gameData.isHost ? 'START' : 'WAITING FOR HOST'}
                            </button>
                        </>
                    ) : (
                        getSettingsPanel()
                    )}
                </div>
            )}
        </div>
    );
};

export default Game;
