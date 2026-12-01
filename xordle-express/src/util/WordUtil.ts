import { readFileSync } from 'fs';
import { join } from 'path';

const wordleAnswers = readFileSync(join(__dirname, '../data/wordle-answers.txt'), 'utf-8');
const wordlePossible = readFileSync(join(__dirname, '../data/wordle-possible.txt'), 'utf-8');

let answers: string[] = [];
let possible: string[] = [];


answers = wordleAnswers.split('\n');
console.log('Loaded', answers.length, 'answers');

possible = wordlePossible.split('\n');
possible = possible.map((w) => w.replace('\r', ''));
console.log('Loaded', possible.length, 'answers');

export const getRandomWord = (excludedWord?: string): string => {
    // In Chain, the previous answer becomes the opening guess against a different answer.
    const excludedAnswer = excludedWord?.toLowerCase();
    const choices = excludedAnswer ? answers.filter((answer) => answer !== excludedAnswer) : answers;
    return choices[Math.floor(Math.random() * choices.length)].toUpperCase();
};

export const findWord = (word: string): boolean => {
    return possible.includes(word.toLowerCase());
};
