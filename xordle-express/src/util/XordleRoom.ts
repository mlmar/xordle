import Room, { RoundStatus } from './Room';
import type Player from './Player';
import * as WordUtil from './WordUtil';
import { Setting, type GuessResult, type Settings, type WinEntry, type XordleRoomData } from '@xordle/common';

const SETTINGS: Settings = {
    [Setting.STOP_AT_FIRST_WINNER]: true,
    [Setting.GUESS_TIMER]: false,
    [Setting.GAME_TIMER]: true,
    [Setting.WIN_BY_LEAST_ATTEMPTS]: false,
    [Setting.SIX_ATTEMPTS]: false,
    [Setting.CHAIN]: false,
};

const TIME_LIMIT = 120;
const MAX_ATTEMPTS = 6;

class XordleRoom extends Room {
    prevWord: string;
    word: string;
    winOrder: WinEntry[];
    countdown: number;
    maxAttempts: number;
    settings: Settings;

    // A participant keeps the same Player object even if their connection ID changes.
    private readonly roundPlayers = new Set<Player>();

    constructor(
        id: string,
        host: string,
        hostName?: string,
        onClearTimeout: ((id: string) => boolean) | null = null,
    ) {
        super(id, host, hostName, onClearTimeout);
        this.prevWord = '';
        this.word = '';
        this.winOrder = [];
        this.countdown = TIME_LIMIT;
        this.maxAttempts = MAX_ATTEMPTS;
        this.settings = { ...SETTINGS };
    }

    getData(): XordleRoomData {
        return {
            ...super.getData(),
            word: this.status === RoundStatus.Finished ? this.word : null,
            winOrder: this.winOrder,
            timeRemaining: this.countdown,
        };
    }

    getSettings(): Settings {
        return this.settings;
    }

    setSettings(id: string, settings: Partial<Settings>): Settings {
        if (this.host === id) {
            this.settings = { ...this.settings, ...settings };
        }
        return this.settings;
    }

    setWord(word: string): void {
        this.word = word;
    }

    addUser(user: string, name?: string): void {
        super.addUser(user, name);

        if (this.status !== RoundStatus.Active) return;

        // Only new participants need a board initialized. Returning players keep their eligibility.
        const player = this.players.get(user);

        if (player && !this.roundPlayers.has(player)) {
            this.startPlayer(player);
        }

        this.finishIfNobodyCanGuess();
    }

    removeUser(user: string): Set<string> {
        const users = super.removeUser(user);

        // The departing player may have been the last connected player eligible to guess.
        this.finishIfNobodyCanGuess();
        return users;
    }

    refreshUser(previousID: string, currentID: string): boolean {
        if (!super.refreshUser(previousID, currentID)) return false;

        // A returning winner still appears once under their new connection ID.
        this.winOrder = this.winOrder.map((item) => ({
            ...item,
            id: item.id === previousID ? currentID : item.id,
        }));
        return true;
    }

    // Only accepted guesses can update standings or finish the round.
    enterWord(id: string, currentWord: string[]): GuessResult {
        const player = this.players.get(id);

        if (this.status !== RoundStatus.Active || !player?.inProgress) {
            return { kind: 'rejected', reason: 'ineligible' };
        }

        const result = player.enterWord(currentWord, this.word);
        if (result.kind === 'rejected') return result;

        if (result.correct) {
            this.winOrder.push({
                id: id,
                name: player.getName(),
                attempts: player.getAttempts(),
            });

            // With fewest-attempts ranking, a later solve can take first place.
            let rank = this.winOrder.length;
            if (this.settings[Setting.WIN_BY_LEAST_ATTEMPTS]) {
                this.winOrder = this.winOrder.sort((a, b) => a.attempts - b.attempts);
                rank = this.winOrder.findIndex((p) => p.id === id) + 1;
            }

            this.message = '#' + rank + ' - ' + player.getName();
        } else if (this.settings[Setting.SIX_ATTEMPTS] && player.getAttempts() >= this.maxAttempts) {
            player.setInProgress(false);
        }

        if (result.correct && this.settings[Setting.STOP_AT_FIRST_WINNER]) {
            this.finish();
        } else {
            this.finishIfNobodyCanGuess();
        }

        return result;
    }

    decrementCountdown(): void {
        if (this.status !== RoundStatus.Active || this.paused) return;

        // The guess timer expires each player's oldest clue. The game timer ends the round.
        if (this.settings[Setting.GUESS_TIMER]) {
            this.players.forEach((player) => player.setCountdown((countdown) => countdown - 1));
        }

        if (this.settings[Setting.GAME_TIMER]) {
            this.countdown--;

            if (this.countdown === 0) {
                this.finish();
            }
        }
    }

    start(): boolean {
        if (this.status !== RoundStatus.Lobby) return false;

        const openingWord = this.settings[Setting.CHAIN] ? this.prevWord : '';
        this.word = WordUtil.getRandomWord(openingWord);
        this.status = RoundStatus.Active;
        this.paused = false;
        this.countdown = TIME_LIMIT;

        // Only players present at the start receive the previous answer as a Chain clue.
        this.players.forEach((player) => {
            this.startPlayer(player);

            if (openingWord) {
                player.enterWord(openingWord.split(''), this.word);
            }
        });

        console.log('WORD:', this.word);
        return true;
    }

    end(): boolean {
        if (this.status === RoundStatus.Lobby) return false;

        // Reset disconnected boards too so returning players start the next round fresh.
        this.stopInterval();
        this.players.forEach((player) => player.reset());
        this.inactivePlayers.forEach((player) => player.reset());
        this.roundPlayers.clear();

        // Save the outgoing answer for the next Chain round.
        this.prevWord = this.word;
        this.word = '';
        this.status = RoundStatus.Lobby;
        this.paused = false;
        this.winOrder = [];
        this.message = '';
        this.countdown = TIME_LIMIT;
        return true;
    }

    private startPlayer(player: Player): void {
        player.start();
        this.roundPlayers.add(player);
    }

    private finishIfNobodyCanGuess(): void {
        // An empty room stays active so the existing pause and expiry can apply.
        if (this.status !== RoundStatus.Active || !this.players.size) return;

        const canGuess = Array.from(this.players.values()).some((player) => player.inProgress);

        if (!canGuess) {
            this.finish();
        }
    }

    private finish(): void {
        this.status = RoundStatus.Finished;

        // Revoke eligibility for disconnected participants as well as connected ones.
        this.roundPlayers.forEach((player) => player.setInProgress(false));
        this.stopInterval();
    }
}

export default XordleRoom;
