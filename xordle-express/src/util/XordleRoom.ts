import { performance } from 'node:perf_hooks';
import Room, { RoundStatus } from './Room';
import Countdown from './Countdown';
import type Player from './Player';
import * as WordUtil from './WordUtil';
import {
    Setting,
    type GuessResult,
    type LetterData,
    type Settings,
    type WinEntry,
    type XordleRoomData,
} from '@xordle/common';

const SETTINGS: Settings = {
    [Setting.STOP_AT_FIRST_WINNER]: true,
    [Setting.GUESS_TIMER]: false,
    [Setting.GAME_TIMER]: true,
    [Setting.WIN_BY_LEAST_ATTEMPTS]: false,
    [Setting.SIX_ATTEMPTS]: false,
    [Setting.CHAIN]: false,
};

const ROUND_DURATION_MS = 120_000;
const MAX_ATTEMPTS = 6;

type RoundFinishReason = 'first-solve' | 'time-limit' | 'no-eligible-players';
type PlayerOutcome = 'solved' | 'exhausted' | 'unfinished';

interface Participation {
    outcome: PlayerOutcome;
    solveTimeMs: number | null;
}

interface FinishedPlayer {
    readonly seatId: string;
    readonly name: string;
    readonly outcome: PlayerOutcome;
    readonly solveTimeMs: number | null;
    readonly attempts: number;
    readonly board: readonly (readonly Readonly<LetterData>[])[];
}

interface FinishedRound {
    readonly roundNumber: number;
    readonly answer: string;
    readonly reason: RoundFinishReason;
    readonly solvedSeatIds: readonly string[];
    readonly players: readonly FinishedPlayer[];
}

class XordleRoom extends Room {
    prevWord = '';
    word = '';
    winOrder: WinEntry[] = [];
    maxAttempts = MAX_ATTEMPTS;
    settings: Settings = { ...SETTINGS };

    // Participants remain part of the round even if their sockets disconnect.
    private readonly roundPlayers = new Map<Player, Participation>();
    private completedRound: FinishedRound | undefined;
    private roundNumber = 0;

    // Elapsed play time is tracked in untimed rounds too. Only a room-wide pause stops it.
    private activeSince: number | undefined;
    private activeElapsedMs = 0;
    private readonly gameClock = new Countdown(ROUND_DURATION_MS);
    private deadlineTimeout: ReturnType<typeof setTimeout> | undefined;

    constructor(
        id: string,
        host: string,
        hostName?: string,
        clearExpiry?: (id: string) => void,
        private readonly onDeadline?: (room: XordleRoom) => void,
    ) {
        super(id, host, hostName, clearExpiry);
    }

    getData(): XordleRoomData {
        return {
            ...super.getData(),
            word: this.status === RoundStatus.Finished ? this.word : null,
            winOrder: this.winOrder,
            gameTimer: this.settings[Setting.GAME_TIMER] ? this.gameClock.snapshot() : null,
        };
    }

    getFinishedRound(): FinishedRound | undefined {
        return this.completedRound;
    }

    getSettings(): Settings {
        return this.settings;
    }

    setSettings(id: string, settings: Partial<Settings>): Settings {
        if (this.host !== id) return this.settings;

        const now = performance.now();
        this.advanceTime(now);
        this.settings = { ...this.settings, ...settings };

        if (this.status === RoundStatus.Active) {
            this.syncRoundClocks(now);
            this.players.forEach((player) => this.syncClueClock(player, now));
            this.scheduleDeadline(now);
        }

        return this.settings;
    }

    setWord(word: string): void {
        this.word = word;
    }

    addUser(user: string, name?: string, onHostChange?: () => void): void {
        const now = performance.now();
        this.advanceTime(now);
        super.addUser(user, name, onHostChange);

        if (this.status !== RoundStatus.Active) return;

        // Returning participants keep their board and the time left on their own clue clock.
        const player = this.players.get(user);
        if (player) {
            if (!this.roundPlayers.has(player)) this.startPlayer(player);
            this.syncClueClock(player, now);
        }

        this.syncRoundClocks(now);
        this.finishIfNobodyCanGuess(now);
        this.scheduleDeadline(now);
    }

    removeUser(user: string, options?: Parameters<Room['removeUser']>[1]): Set<string> {
        const now = performance.now();
        this.advanceTime(now);
        this.players.get(user)?.clueClock.pause(now);
        const users = super.removeUser(user, options);

        // With no connections, hold the round clock until the first player returns.
        this.syncRoundClocks(now);
        this.finishIfNobodyCanGuess(now);
        this.scheduleDeadline(now);
        return users;
    }

    // Check deadlines before accepting a guess, even when the scheduled callback has been delayed.
    enterWord(id: string, currentWord: string[]): GuessResult {
        const now = performance.now();
        this.advanceTime(now);
        const player = this.players.get(id);
        const participation = player && this.roundPlayers.get(player);

        if (this.status !== RoundStatus.Active || !player?.inProgress || !participation) {
            return { kind: 'rejected', reason: 'ineligible' };
        }

        const result = player.enterWord(currentWord, this.word);
        if (result.kind === 'rejected') return result;

        if (result.correct) {
            const activeSpanMs = this.activeSince === undefined ? 0 : now - this.activeSince;
            participation.outcome = 'solved';
            participation.solveTimeMs = this.activeElapsedMs + activeSpanMs;
            this.winOrder.push({ id, name: player.getName(), attempts: player.getAttempts() });

            // With fewest-attempts ranking, a later solve can take first place.
            let rank = this.winOrder.length;
            if (this.settings[Setting.WIN_BY_LEAST_ATTEMPTS]) {
                this.winOrder = this.winOrder.sort((a, b) => a.attempts - b.attempts);
                rank = this.winOrder.findIndex((entry) => entry.id === id) + 1;
            }

            this.message = '#' + rank + ' - ' + player.getName();
        } else if (this.settings[Setting.SIX_ATTEMPTS] && player.getAttempts() >= this.maxAttempts) {
            participation.outcome = 'exhausted';
            player.setInProgress(false);
        }

        player.clueClock.reset();
        this.syncClueClock(player, now);

        if (result.correct && this.settings[Setting.STOP_AT_FIRST_WINNER]) {
            this.finish(now, 'first-solve');
        } else {
            this.finishIfNobodyCanGuess(now);
        }

        this.scheduleDeadline(now);
        return result;
    }

    start(): boolean {
        if (this.status !== RoundStatus.Lobby) return false;

        const now = performance.now();
        const openingWord = this.settings[Setting.CHAIN] ? this.prevWord : '';
        this.word = WordUtil.getRandomWord(openingWord);
        this.status = RoundStatus.Active;
        this.roundNumber++;
        this.activeSince = undefined;
        this.activeElapsedMs = 0;
        this.gameClock.reset();
        this.syncRoundClocks(now);

        // Only players present at the start receive the previous answer as a Chain clue.
        this.players.forEach((player) => {
            this.startPlayer(player);

            if (openingWord) player.enterWord(openingWord.split(''), this.word);
            this.syncClueClock(player, now);
        });

        this.scheduleDeadline(now);
        console.log('WORD:', this.word);
        return true;
    }

    end(): boolean {
        if (this.status === RoundStatus.Lobby) return false;

        const now = performance.now();
        this.advanceTime(now);

        // Reset disconnected boards too so returning players start the next round fresh.
        this.stopDeadlineTimer();
        this.players.forEach((player) => player.reset());
        this.inactivePlayers.forEach((player) => player.reset());
        this.roundPlayers.clear();

        // Save the outgoing answer for the next Chain round.
        this.prevWord = this.word;
        this.word = '';
        this.status = RoundStatus.Lobby;
        this.syncRoundClocks(now);
        this.winOrder = [];
        this.message = '';
        this.gameClock.reset();
        return true;
    }

    stopDeadlineTimer(): void {
        clearTimeout(this.deadlineTimeout);
        this.deadlineTimeout = undefined;
    }

    private startPlayer(player: Player): void {
        player.start();
        this.roundPlayers.set(player, { outcome: 'unfinished', solveTimeMs: null });
    }

    private syncRoundClocks(now: number): void {
        const playing = this.status === RoundStatus.Active && this.players.size > 0;

        if (playing) {
            this.activeSince ??= now;
        } else if (this.activeSince !== undefined) {
            this.activeElapsedMs += now - this.activeSince;
            this.activeSince = undefined;
        }

        if (playing && this.settings[Setting.GAME_TIMER]) {
            this.gameClock.resume(now);
        } else {
            this.gameClock.pause(now);
        }
    }

    private syncClueClock(player: Player, now: number): void {
        // With an empty board, the progress bar stays full until a clue can expire.
        if (this.settings[Setting.GUESS_TIMER] && player.inProgress && player.history.length) {
            player.clueClock.resume(now);
        } else {
            player.clueClock.pause(now);
        }
    }

    private nextDeadline(): number | undefined {
        let next = this.gameClock.deadlineMs;

        for (const player of this.players.values()) {
            const clueDeadline = player.clueClock.deadlineMs;

            if (clueDeadline !== undefined && (next === undefined || clueDeadline < next)) {
                next = clueDeadline;
            }
        }

        return next;
    }

    // One timeout wakes the room for the next state change, with no per-second broadcasts.
    private scheduleDeadline(now: number): void {
        this.stopDeadlineTimer();
        if (!this.onDeadline) return;

        const deadline = this.nextDeadline();
        if (deadline === undefined) return;

        const timeout = setTimeout(
            () => {
                if (this.deadlineTimeout !== timeout) return;

                this.deadlineTimeout = undefined;
                const wakeTime = performance.now();
                if (!this.advanceTime(wakeTime)) this.scheduleDeadline(wakeTime);
            },
            Math.max(0, Math.ceil(deadline - now)),
        );

        this.deadlineTimeout = timeout;
    }

    // Catch up in timestamp order. At a tie, settle clue expiry before revealing the answer.
    private advanceTime(now: number): boolean {
        let deadline = this.nextDeadline();
        if (deadline === undefined || deadline > now) return false;

        while (deadline !== undefined && deadline <= now) {
            for (const player of this.players.values()) {
                if (player.clueClock.deadlineMs !== deadline) continue;

                player.removeOldest();
                player.clueClock.reset();
                this.syncClueClock(player, deadline);
            }

            if (this.gameClock.deadlineMs === deadline) {
                this.finish(deadline, 'time-limit');
                break;
            }

            deadline = this.nextDeadline();
        }

        this.scheduleDeadline(now);
        this.onDeadline?.(this);
        return true;
    }

    private finishIfNobodyCanGuess(now: number): void {
        // An empty room stays active so the existing pause and expiry can apply.
        if (this.status !== RoundStatus.Active || !this.players.size) return;

        const canGuess = Array.from(this.players.values()).some((player) => player.inProgress);

        if (!canGuess) {
            this.finish(now, 'no-eligible-players');
        }
    }

    private finish(now: number, reason: RoundFinishReason): void {
        this.status = RoundStatus.Finished;
        this.syncRoundClocks(now);

        // Freeze the final visible boards before a reset can clear the live player state.
        const players = Array.from(
            this.roundPlayers,
            ([player, participation]): FinishedPlayer => ({
                seatId: player.getID(),
                name: player.getName(),
                ...participation,
                attempts: player.getAttempts(),
                board: player.history.map((row) => row.map((letter) => ({ ...letter }))),
            }),
        );

        this.completedRound = {
            roundNumber: this.roundNumber,
            answer: this.word,
            reason,
            solvedSeatIds: this.winOrder.map(({ id }) => id),
            players,
        };

        // Revoke eligibility for disconnected participants as well as connected ones.
        for (const player of this.roundPlayers.keys()) {
            player.setInProgress(false);
            player.clueClock.pause(now);
        }

        this.stopDeadlineTimer();
    }
}

export default XordleRoom;
