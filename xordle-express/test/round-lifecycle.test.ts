import assert from 'node:assert/strict';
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
    t.after(() => room.stopInterval());
    room.addUser('guest');
    room.start();
    room.startInterval(() => room.decrementCountdown(), 1000);

    guess(room, 'host', 'ABACK');
    room.addUser('late');

    assert.equal(room.getData().status, 2);
    assert.equal(room.getData().word, 'ABACK');
    assert.equal(room.interval, null);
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
    room.removeUser('host');
    room.removeUser('host');
    room.refreshUser('host', 'returned');
    room.addUser('returned');

    room.removeUser('second');
    room.refreshUser('second', 'second-returned');
    room.addUser('second-returned');

    assert.equal(room.getPlayerData('returned')?.inProgress, false);
    assert.equal(room.getPlayerData('returned')?.history.length, 1);
    assert.equal(room.getData().winOrder[0]?.id, 'returned');

    assert.equal(room.getPlayerData('second-returned')?.inProgress, false);
    assert.equal(room.getPlayerData('second-returned')?.attempts, 6);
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

test('an empty active room can pause and resume a returning player’s board', (t) => {
    t.mock.method(Math, 'random', () => 0);

    // Model the room registry's pending expiry so rejoining can cancel it without waiting.
    let hasExpiry = false;
    const room = new XordleRoom('room', 'host', 'HOST', () => {
        const clearedExpiry = hasExpiry;
        hasExpiry = false;
        return clearedExpiry;
    });

    room.start();
    guess(room, 'host', 'CRANE');
    const activeTime = room.getData().timeRemaining;

    room.removeUser('host');
    room.pauseInterval();
    hasExpiry = true;
    room.decrementCountdown();

    assert.equal(room.getData().status, 1);
    assert.equal(room.getData().timeRemaining, activeTime);

    room.refreshUser('host', 'returned');
    room.addUser('returned');
    room.decrementCountdown();

    assert.equal(room.getData().host, 'returned');
    assert.equal(room.getData().timeRemaining, activeTime - 1);

    assert.equal(room.getPlayerData('returned')?.attempts, 1);
    assert.equal(room.getPlayerData('returned')?.inProgress, true);
});

test('countdown expiry reveals the answer and stops the interval', (t) => {
    t.mock.method(Math, 'random', () => 0);
    const room = new XordleRoom('room', 'host');
    t.after(() => room.stopInterval());
    room.start();
    room.startInterval(() => room.decrementCountdown(), 1000);
    const duration = room.getData().timeRemaining;

    // Advance the clock directly so the test can reach expiry without waiting for the timer.
    for (let tick = 0; tick < duration; tick++) {
        room.decrementCountdown();
    }

    assert.equal(room.getData().timeRemaining, 0);
    assert.equal(room.getData().status, 2);
    assert.equal(room.getData().word, 'ABACK');
    assert.equal(room.getPlayerData('host')?.inProgress, false);
    assert.equal(room.interval, null);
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
