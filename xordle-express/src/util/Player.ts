import * as WordUtil from './WordUtil';
import { CLUE_DURATION_MS, type GuessResult, type LetterData, type PlayerData } from '@xordle/common';
import Countdown from './Countdown';

class Player {
    readonly id: string;
    name: string;
    keys: Record<string, number>;
    history: LetterData[][];
    historySet: Set<string>;
    inProgress: boolean;
    readonly clueClock = new Countdown(CLUE_DURATION_MS);
    attempts: number;

    constructor(id: string, name: string) {
        this.id = id;
        this.name = name;
        this.keys = {};
        this.history = [];
        this.historySet = new Set();
        this.inProgress = false;
        this.attempts = 0;
    }

    getName(): string {
        return this.name;
    }

    getData(): PlayerData {
        return {
            id: this.id,
            name: this.name,
            keys: this.keys,
            history: this.history,
            inProgress: this.inProgress,
            clueTimer: this.clueClock.snapshot(),
            attempts: this.attempts,
        };
    }

    getID(): string {
        return this.id;
    }

    setInProgress(inProgress: boolean): void {
        this.inProgress = inProgress;
    }

    // https://codereview.stackexchange.com/questions/274301/wordle-color-algorithm-in-javascript
    getWordStatus(index: number, currentWord: string[], correctWord: string): number {
        // correct (matched) index letter
        if (currentWord[index] === correctWord[index]) {
            return 1;
        }

        let wrongWord = 0;
        let wrongGuess = 0;
        for (let i = 0; i < correctWord.length; i++) {
            // count the wrong (unmatched) letters
            if (correctWord[i] === currentWord[index] && currentWord[i] !== currentWord[index]) {
                wrongWord++;
            }
            if (i <= index) {
                if (currentWord[i] === currentWord[index] && correctWord[i] !== currentWord[index]) {
                    wrongGuess++;
                }
            }

            // an unmatched guess letter is wrong if it pairs with
            // an unmatched word letter
            if (i >= index) {
                if (wrongGuess === 0) {
                    break;
                }
                if (wrongGuess <= wrongWord) {
                    return 2;
                }
            }
        }

        // otherwise not any
        return 6;
    }

    currentIsInHistory(currentWordString: string): boolean {
        return this.historySet.has(currentWordString);
    }

    // Validate before touching attempts, then record the accepted row and update eligibility.
    enterWord(currentWord: string[], correctWord: string): GuessResult {
        const currentWordString = currentWord.join('');

        if (currentWord.length !== 5 || !WordUtil.findWord(currentWordString)) {
            return { kind: 'rejected', reason: 'unknown-word' };
        }

        if (this.currentIsInHistory(currentWordString)) {
            return { kind: 'rejected', reason: 'duplicate' };
        }

        this.attempts++;

        const currentWordStatus = currentWord.map((letter, i) => {
            const status = this.getWordStatus(i, currentWord, correctWord);
            this.keys[letter] = this.keys[letter] ? Math.min(this.keys[letter], status) : status;
            return {
                letter: letter.toUpperCase(),
                status: status,
            };
        });

        this.history.push(currentWordStatus);
        this.historySet.add(currentWordString);

        this.inProgress = currentWordString !== correctWord;

        return { kind: 'accepted', correct: !this.inProgress };
    }

    clean(val: string[]): string[] | undefined {
        if (val.length === 0) {
            return [];
        } else if (val.length <= 5 && /^[a-zA-Z]+$/.test(val.join(''))) {
            return val;
        }
    }

    removeOldest(): void {
        const word = this.history.shift();
        if (word) {
            this.historySet.delete(word.map(({ letter }) => letter).join(''));
        }
        this.keys = {};
        this.history.forEach((w) => {
            w.forEach(({ letter, status }) => {
                this.keys[letter] = this.keys[letter] ? Math.min(this.keys[letter], status) : status;
            });
        });
    }

    getAttempts(): number {
        return this.attempts;
    }

    reset(): void {
        this.keys = {};
        this.history = [];
        this.historySet = new Set();
        this.inProgress = false;
        this.clueClock.reset();
        this.attempts = 0;
    }

    start(): void {
        if (this.inProgress) return;
        this.reset();
        this.inProgress = true;
    }

    static getDefaultData(): Pick<PlayerData, 'keys' | 'history' | 'inProgress' | 'clueTimer'> {
        return {
            keys: {},
            history: [],
            inProgress: true,
            clueTimer: null,
        };
    }
}

export default Player;
