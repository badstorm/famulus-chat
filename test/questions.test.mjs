// Replies in the chat become the answers to the agent's questions and to the approvals.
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

test('an approval: 1, yes, ok approve; 2, no reject; anything else rejects, with the words as the note', async () => {
  const { parseApproval } = await import('../dist/questions.js');
  assert.deepEqual(parseApproval('1'), { id: 'decision', values: ['approve'] });
  assert.deepEqual(parseApproval('Sì, vai'), { id: 'decision', values: ['approve'], otherText: 'vai' });
  assert.deepEqual(parseApproval('no: too vague'), { id: 'decision', values: ['reject'], otherText: 'too vague' });
  assert.deepEqual(parseApproval('2'), { id: 'decision', values: ['reject'] });
  assert.deepEqual(parseApproval('not sure'), { id: 'decision', values: ['reject'], otherText: 'not sure' });
});

test("an approval in the agent's language", async () => {
  const { formatApproval } = await import('../dist/questions.js');
  const q = { id: 'decision', question: 'Inviare la risposta a Rossi', detail: 'Gentile Rossi…', options: [] };
  assert.equal(formatApproval(q, 'italiano'),
    '🔐 Serve la tua approvazione\n\nInviare la risposta a Rossi\n\nGentile Rossi…\n\n1) Approva\n2) Rifiuta\nRispondi sì o no; dopo puoi aggiungere una nota.');
  assert.match(formatApproval(q, 'English'), /^🔐 Your approval is needed/);
});
