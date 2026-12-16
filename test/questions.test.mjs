// Replies in the chat become the answers PI Web expects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { parseAnswer, formatQuestion, isCancel } = createRequire(import.meta.url)('../dist/questions.js');
const lang = { id: 'lang', question: 'Which language?', options: [{ value: 'it', label: 'Italian' }, { value: 'en', label: 'English' }] };

test('a number or a label picks the option, other text is free text', () => {
  assert.deepEqual(parseAnswer(lang, '2'), { id: 'lang', values: ['en'] });
  assert.deepEqual(parseAnswer(lang, ' italian '), { id: 'lang', values: ['it'] });
  assert.deepEqual(parseAnswer(lang, 'German, please'), { id: 'lang', values: [], otherText: 'German, please' });
  assert.deepEqual(parseAnswer(lang, '1 2'), { id: 'lang', values: [], otherText: '1 2' });
  assert.deepEqual(parseAnswer({ ...lang, multiple: true }, '1, 2'), { id: 'lang', values: ['it', 'en'] });
  assert.deepEqual(parseAnswer({ id: 'name', question: 'Name?', options: [] }, 'Marco'), { id: 'name', values: [], otherText: 'Marco' });
});

test('skip leaves a question unanswered, cancel skips all', () => {
  assert.equal(parseAnswer(lang, 'skip'), null);
  assert.equal(isCancel('Annulla'), true);
  assert.equal(isCancel('2'), false);
});

test('a question is only the agent\'s words, with numbered options', () => {
  assert.equal(formatQuestion(lang), 'Which language?\n1) Italian\n2) English');
  assert.equal(formatQuestion({ id: 'name', question: 'Name?', options: [] }), 'Name?');
});
