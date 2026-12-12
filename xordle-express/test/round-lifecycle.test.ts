import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import XordleRoom from '../src/util/XordleRoom';

const INELIGIBLE = { kind: 'rejected', reason: 'ineligible' };
const SOLVED = { kind: 'accepted', correct: true };

const MISSES = ['CRANE', 'SLATE', 'TRACE', 'ADIEU', 'AUDIO', 'ROAST'];

const guess = (room: XordleRoom, id: string, word: string) => room.enterWord(id, word.split(''));

test('a guest joining after reset waits for the next start', (t) => {
    t.mock.method(Math, 'random', () => 0);
    const room = new XordleRoom('room', 'host');

    room.start();
    room.end();
    room.addUser('guest');

    assert.equal(room.getData().status, 0);
    assert.equal(room.getPlayerData('guest')?.inProgress, false);
    assert.deepEqual(guess(room, 'guest', 'ABACK'), INELIGIBLE);

    room.start();

    assert.equal(room.getData().status, 1);
    assert.equal(room.getPlayerData('guest')?.inProgress, true);
});

test('a first-winner race with six attempts finishes when everyone misses', (t) => {
    t.mock.method(Math, 'random', () => 0);
    const room = new XordleRoom('room', 'host');
    room.addUser('guest');
    room.setSettings('host', { 'GAME TIMER': false, 'SIX ATTEMPTS': true });
    room.start();

    MISSES.forEach((word) => guess(room, 'host', word));

    assert.equal(room.getData().status, 1);
    assert.equal(room.getData().word, null);
    assert.equal(room.getPlayerData('host')?.inProgress, false);
    assert.deepEqual(guess(room, 'host', 'ABACK'), INELIGIBLE);

    MISSES.forEach((word) => guess(room, 'guest', word));

    assert.equal(room.getData().status, 2);
    assert.equal(room.getData().word, 'ABACK');
    assert.deepEqual(room.getData().winOrder, []);
    assert.equal(room.getPlayerData('guest')?.attempts, 6);
});

test('exhaustion retains winners in a race that continues after the first solve', (t) => {
    t.mock.method(Math, 'random', () => 0);
    const room = new XordleRoom('room', 'host', 'HOST');
    room.addUser('guest');
    room.setSettings('host', {
        'STOP AT FIRST WINNER': false,
        'GAME TIMER': false,
        'SIX ATTEMPTS': true,
    });
    room.start();

    const solved = guess(room, 'host', 'ABACK');

    assert.deepEqual(solved, SOLVED);
    assert.equal(room.getData().status, 1);
    assert.deepEqual(guess(room, 'host', 'CRANE'), INELIGIBLE);

    MISSES.forEach((word) => guess(room, 'guest', word));

    assert.equal(room.getData().status, 2);
    assert.deepEqual(room.getData().winOrder, [{ id: 'host', name: 'HOST', attempts: 1 }]);
});

test('the first winner ends the round and a late joiner waits for a reset', (t) => {
    t.mock.method(Math, 'random', () => 0);
    const room = new XordleRoom('room', 'host', 'HOST');
    room.addUser('guest');
    room.start();

    guess(room, 'host', 'ABACK');
    room.addUser('late');

    assert.equal(room.getData().status, 2);
    assert.equal(room.getData().word, 'ABACK');
    assert.equal(room.start(), false);

    assert.equal(room.getPlayerData('guest')?.inProgress, false);
    assert.equal(room.getPlayerData('late')?.inProgress, false);
    assert.deepEqual(guess(room, 'guest', 'ABACK'), INELIGIBLE);
    assert.deepEqual(room.getData().winOrder, [{ id: 'host', name: 'HOST', attempts: 1 }]);

    room.end();

    assert.equal(room.getData().word, null);
    assert.deepEqual(room.getData().winOrder, []);
    assert.deepEqual(room.getPlayerData('host')?.history, []);
    assert.equal(room.getPlayerData('host')?.attempts, 0);

    room.start();

    assert.equal(room.getPlayerData('late')?.inProgress, true);
});

test('invalid and duplicate guesses leave a player eligible and use no attempts', (t) => {
    t.mock.method(Math, 'random', () => 0);
    const room = new XordleRoom('room', 'host');
    room.start();
    guess(room, 'host', 'CRANE');

    const duplicate = guess(room, 'host', 'CRANE');
    const invalid = guess(room, 'host', 'A');

    assert.deepEqual(duplicate, { kind: 'rejected', reason: 'duplicate' });
    assert.deepEqual(invalid, { kind: 'rejected', reason: 'unknown-word' });
    assert.equal(room.getPlayerData('host')?.attempts, 1);
    assert.equal(room.getPlayerData('host')?.inProgress, true);
});

test('a new player can join an active round while returning players keep their state', (t) => {
    t.mock.method(Math, 'random', () => 0);
    const room = new XordleRoom('room', 'host', 'HOST');
    room.addUser('second');
    room.setSettings('host', { 'STOP AT FIRST WINNER': false, 'SIX ATTEMPTS': true });
    room.start();

    room.addUser('late');
    guess(room, 'host', 'ABACK');
    MISSES.forEach((word) => guess(room, 'second', word));

    assert.equal(room.getPlayerData('late')?.inProgress, true);
    assert.equal(room.getData().status, 1);

    // Repeating removal must preserve the solved player's saved board for reconnect.
    room.removeUser('host', { resumable: true });
    room.removeUser('host', { resumable: true });
    room.addUser('host');

    room.removeUser('second', { resumable: true });
    room.addUser('second');

    assert.equal(room.getPlayerData('host')?.inProgress, false);
    assert.equal(room.getPlayerData('host')?.history.length, 1);
    assert.equal(room.getData().winOrder[0]?.id, 'host');

    assert.equal(room.getPlayerData('second')?.inProgress, false);
    assert.equal(room.getPlayerData('second')?.attempts, 6);
});

test('departure finishes the round when the remaining player already solved', (t) => {
    t.mock.method(Math, 'random', () => 0);
    const room = new XordleRoom('room', 'host', 'HOST');
    room.addUser('guest');
    room.setSettings('host', { 'STOP AT FIRST WINNER': false, 'GAME TIMER': false });
    room.start();
    guess(room, 'host', 'ABACK');

    room.removeUser('guest');

    assert.equal(room.getData().status, 2);
    assert.equal(room.getData().word, 'ABACK');
    assert.deepEqual(room.getData().winOrder, [{ id: 'host', name: 'HOST', attempts: 1 }]);
});

test('an empty active room pauses both clocks and resumes the returning player’s board', (t) => {
    let now = 0;
    t.mock.method(Math, 'random', () => 0);
    t.mock.method(performance, 'now', () => now);
    const room = new XordleRoom('room', 'host', 'HOST');
    room.setSettings('host', { 'GUESS TIMER': true });
    room.start();
    guess(room, 'host', 'CRANE');

    now = 4250;
    room.removeUser('host', { resumable: true });
    assert.deepEqual(room.getData().gameTimer, { remainingMs: 115750 });

    now = 44_250;
    room.addUser('host');

    assert.equal(room.getData().status, 1);
    assert.equal(room.getData().host, 'host');
    assert.deepEqual(room.getData().gameTimer, { deadlineMs: 160_000 });
    assert.deepEqual(room.getPlayerData('host')?.clueTimer, { deadlineMs: 71_000 });
    assert.equal(room.getPlayerData('host')?.attempts, 1);
    assert.equal(room.getPlayerData('host')?.inProgress, true);
});

test('clue expiry precedes the game deadline at a tie and the late guess is rejected', (t) => {
    let now = 0;
    t.mock.method(Math, 'random', () => 0);
    t.mock.method(performance, 'now', () => now);
    const room = new XordleRoom('room', 'host');
    room.setSettings('host', { 'GUESS TIMER': true });
    room.start();

    now = 89_000;
    guess(room, 'host', 'CRANE');
    now = 119_999;
    assert.deepEqual(guess(room, 'host', 'CRANE'), { kind: 'rejected', reason: 'duplicate' });
    assert.equal(room.getPlayerData('host')?.history.length, 1);

    now = 120_000;
    assert.deepEqual(guess(room, 'host', 'ABACK'), INELIGIBLE);

    assert.deepEqual(room.getData().gameTimer, { remainingMs: 0 });
    assert.equal(room.getData().status, 2);
    assert.equal(room.getData().word, 'ABACK');
    assert.equal(room.getPlayerData('host')?.inProgress, false);
    assert.deepEqual(room.getPlayerData('host')?.history, []);
    assert.equal(room.getPlayerData('host')?.attempts, 1);
});

test('an accepted guess restarts clue expiry without refunding expired attempts', (t) => {
    let now = 0;
    t.mock.method(Math, 'random', () => 0);
    t.mock.method(performance, 'now', () => now);
    const room = new XordleRoom('room', 'host');
    room.setSettings('host', { 'GUESS TIMER': true, 'GAME TIMER': false });
    room.start();
    guess(room, 'host', 'CRANE');

    now = 500;
    guess(room, 'host', 'SLATE');
    now = 31_499;
    assert.deepEqual(guess(room, 'host', 'CRANE'), { kind: 'rejected', reason: 'duplicate' });
    assert.equal(room.getPlayerData('host')?.history.length, 2);

    now = 31_500;
    guess(room, 'host', 'A');

    const remaining = room.getPlayerData('host');
    assert.deepEqual(
        remaining?.history.map((row) => row.map(({ letter }) => letter).join('')),
        ['SLATE'],
    );
    assert.equal(remaining?.keys.C, undefined);
    assert.equal(remaining?.attempts, 2);

    assert.deepEqual(guess(room, 'host', 'CRANE'), { kind: 'accepted', correct: false });
    assert.equal(room.getPlayerData('host')?.attempts, 3);

    // A delayed callback can cross both pending expiries. Each row is removed once.
    now = 100_000;
    guess(room, 'host', 'A');
    assert.deepEqual(room.getPlayerData('host')?.history, []);
    assert.equal(room.getPlayerData('host')?.attempts, 3);
});

test('the room clock keeps running during a guest disconnect and timer settings preserve each budget', (t) => {
    let now = 0;
    t.mock.method(Math, 'random', () => 0);
    t.mock.method(performance, 'now', () => now);
    const room = new XordleRoom('room', 'host');
    room.addUser('guest');
    room.setSettings('host', { 'GUESS TIMER': true });
    room.start();

    now = 1000;
    guess(room, 'guest', 'CRANE');
    now = 3000;
    room.removeUser('guest', { resumable: true });

    now = 9000;
    room.addUser('guest');
    assert.deepEqual(room.getData().gameTimer, { deadlineMs: 120_000 });
    assert.deepEqual(room.getPlayerData('guest')?.clueTimer, { deadlineMs: 38_000 });

    now = 10_000;
    room.setSettings('host', { 'GAME TIMER': false, 'GUESS TIMER': false });
    assert.equal(room.getData().gameTimer, null);
    assert.deepEqual(room.getPlayerData('guest')?.clueTimer, { remainingMs: 28_000 });

    now = 20_000;
    room.setSettings('host', { 'GAME TIMER': true, 'GUESS TIMER': true });
    assert.deepEqual(room.getData().gameTimer, { deadlineMs: 130_000 });
    assert.deepEqual(room.getPlayerData('guest')?.clueTimer, { deadlineMs: 48_000 });
});

test('Chain excludes a repeated draw and counts the opening clue once', (t) => {
    // The fixed draw would choose ABACK again if the previous answer remained eligible.
    t.mock.method(Math, 'random', () => 0);
    const room = new XordleRoom('room', 'host');
    room.addUser('guest');
    room.setSettings('host', { CHAIN: true, 'GAME TIMER': false });
    room.start();
    guess(room, 'host', 'ABACK');
    room.end();

    // Repeated commands around the rematch must preserve the opening clue.
    assert.equal(room.end(), false);
    assert.equal(room.start(), true);
    assert.equal(room.start(), false);

    assert.equal(room.getData().status, 1);
    assert.equal(room.getData().word, null);

    for (const id of ['host', 'guest']) {
        const player = room.getPlayerData(id);
        const boardWords = player?.history.map((row) => row.map(({ letter }) => letter).join(''));

        assert.equal(player?.inProgress, true);
        assert.equal(player?.attempts, 1);
        assert.deepEqual(boardWords, ['ABACK']);
    }

    const nextAnswer = room.word;

    assert.notEqual(nextAnswer, 'ABACK');
    assert.deepEqual(guess(room, 'host', nextAnswer), SOLVED);
    assert.equal(room.getData().word, nextAnswer);
});

test('a Chain opening clue expires like a submitted row', (t) => {
    let now = 0;
    t.mock.method(Math, 'random', () => 0);
    t.mock.method(performance, 'now', () => now);
    const room = new XordleRoom('room', 'host');
    room.setSettings('host', { CHAIN: true, 'GUESS TIMER': true });
    room.start();
    guess(room, 'host', 'ABACK');
    room.end();
    room.start();
    room.addUser('late');

    assert.equal(room.getPlayerData('host')?.history.length, 1);
    assert.equal(room.getPlayerData('late')?.history.length, 0);

    now = 31_000;
    guess(room, 'host', 'A');

    assert.equal(room.getPlayerData('host')?.history.length, 0);
    assert.equal(room.getPlayerData('host')?.attempts, 1);
});

test('a finished result includes departed players and distinguishes matching names by seat', (t) => {
    let now = 0;
    t.mock.method(Math, 'random', () => 0);
    t.mock.method(performance, 'now', () => now);
    const room = new XordleRoom('room', 'host', 'SAME');
    room.addUser('guest', 'SAME');
    room.start();
    room.addUser('left', 'SAME');
    guess(room, 'left', 'SLATE');
    room.removeUser('left');
    room.removeUser('guest', { resumable: true });
    room.addUser('guest');

    now = 3250;
    assert.deepEqual(guess(room, 'host', 'ABACK'), SOLVED);
    room.addUser('spectator', 'SAME');

    const result = room.getFinishedRound();
    assert.ok(result);
    assert.equal(result.roundNumber, 1);
    assert.equal(result.reason, 'first-solve');
    assert.equal(result.answer, 'ABACK');
    assert.deepEqual(result.solvedSeatIds, ['host']);
    assert.deepEqual(
        result.players.map(({ seatId, name, outcome, solveTimeMs, attempts }) => ({
            seatId,
            name,
            outcome,
            solveTimeMs,
            attempts,
        })),
        [
            { seatId: 'host', name: 'SAME', outcome: 'solved', solveTimeMs: 3250, attempts: 1 },
            { seatId: 'guest', name: 'SAME', outcome: 'unfinished', solveTimeMs: null, attempts: 0 },
            { seatId: 'left', name: 'SAME', outcome: 'unfinished', solveTimeMs: null, attempts: 1 },
        ],
    );
    assert.deepEqual(
        result.players.find(({ seatId }) => seatId === 'left')?.board[0]?.map(({ letter }) => letter),
        'SLATE'.split(''),
    );
});

test('solve times exclude an empty-room pause and survive later solves and ranking', (t) => {
    let now = 0;
    t.mock.method(Math, 'random', () => 0);
    t.mock.method(performance, 'now', () => now);
    const room = new XordleRoom('room', 'host');
    room.setSettings('host', {
        'GAME TIMER': false,
        'STOP AT FIRST WINNER': false,
        'WIN BY LEAST ATTEMPTS': true,
    });
    room.start();
    guess(room, 'host', 'CRANE');

    now = 2000;
    room.removeUser('host', { resumable: true });
    now = 12_000;
    room.addUser('host');
    room.addUser('late');

    now = 13_000;
    assert.deepEqual(guess(room, 'host', 'ABACK'), SOLVED);
    assert.equal(room.getFinishedRound(), undefined);
    now = 15_000;
    assert.deepEqual(guess(room, 'late', 'ABACK'), SOLVED);

    const result = room.getFinishedRound();
    assert.equal(result?.reason, 'no-eligible-players');
    assert.deepEqual(result?.solvedSeatIds, ['late', 'host']);
    assert.deepEqual(
        result?.players.map(({ seatId, solveTimeMs }) => ({ seatId, solveTimeMs })),
        [
            { seatId: 'host', solveTimeMs: 3000 },
            { seatId: 'late', solveTimeMs: 5000 },
        ],
    );
});

test('a no-winner result separates exhausted players from unfinished players', (t) => {
    t.mock.method(Math, 'random', () => 0);
    const room = new XordleRoom('room', 'host');
    room.addUser('guest');
    room.setSettings('host', { 'SIX ATTEMPTS': true, 'GAME TIMER': false });
    room.start();
    room.removeUser('guest', { resumable: true });
    MISSES.forEach((word) => guess(room, 'host', word));

    const result = room.getFinishedRound();
    assert.equal(result?.reason, 'no-eligible-players');
    assert.deepEqual(result?.solvedSeatIds, []);
    assert.deepEqual(
        result?.players.map(({ outcome, attempts, solveTimeMs }) => ({ outcome, attempts, solveTimeMs })),
        [
            { outcome: 'exhausted', attempts: 6, solveTimeMs: null },
            { outcome: 'unfinished', attempts: 0, solveTimeMs: null },
        ],
    );
});

test('a timed result records attempts without restoring expired clues', (t) => {
    let now = 0;
    t.mock.method(Math, 'random', () => 0);
    t.mock.method(performance, 'now', () => now);
    const room = new XordleRoom('room', 'host', 'HOST');
    room.setSettings('host', { 'GUESS TIMER': true });
    room.start();
    guess(room, 'host', 'CRANE');
    now = 120_000;
    assert.deepEqual(guess(room, 'host', 'ABACK'), INELIGIBLE);

    const result = room.getFinishedRound();
    assert.equal(result?.reason, 'time-limit');
    assert.deepEqual(result?.solvedSeatIds, []);
    assert.deepEqual(result?.players, [
        { seatId: 'host', name: 'HOST', attempts: 1, outcome: 'unfinished', solveTimeMs: null, board: [] },
    ]);
});

test('the saved board survives live mutation, Chain rematch and an abort until the next completion', (t) => {
    t.mock.method(Math, 'random', () => 0);
    const room = new XordleRoom('room', 'host');
    room.setSettings('host', { CHAIN: true });
    room.start();
    guess(room, 'host', 'ABACK');

    const first = room.getFinishedRound();
    const liveCell = room.getPlayerData('host')?.history[0]?.[0];
    assert.ok(liveCell);
    liveCell.letter = 'Z';
    assert.equal(first?.players[0]?.board[0]?.[0]?.letter, 'A');

    room.end();
    room.start();
    assert.equal(room.getFinishedRound(), first);
    assert.equal(room.getPlayerData('host')?.attempts, 1);

    room.end();
    assert.equal(room.getFinishedRound(), first);

    room.start();
    guess(room, 'host', room.word);
    const latest = room.getFinishedRound();
    assert.equal(latest?.roundNumber, 3);
    assert.notEqual(latest, first);
});
