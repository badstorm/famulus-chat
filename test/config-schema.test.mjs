// The chat section against the core's validation, its secrets masked and kept; the test action with the saved
// section or one not saved yet, its masked secrets filled from the saved one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { validateSection, maskSecrets } = require('@duckpage/famulus');
const { ChatModule, CHAT_SCHEMA } = require('../dist/index.js');
const channels = require('../dist/channels.js');

const saved = {
  provider: 'telegram', conversation_minutes: 60,
  telegram: { bot_token: '123:abc', chat_id: 42, owner_id: '' },
  nextcloud_talk: { url: 'https://cloud.example.com', username: 'agent', password: 'app-pw', room_token: 'r', ssl_verify: true, owner: 'me' },
};

test('the documented section is valid; mistakes are named; secrets masked', () => {
  assert.deepEqual(validateSection(CHAT_SCHEMA, saved), []);
  const errors = validateSection(CHAT_SCHEMA, { provider: 'signal', telegram: { token: 'x' } });
  assert.equal(errors.length, 2, errors.join('; '));
  const masked = maskSecrets(saved, CHAT_SCHEMA);
  assert.deepEqual([masked.telegram.bot_token, masked.nextcloud_talk.password, masked.telegram.chat_id], ['***', '***', 42]);
});

test('the test action sends with the saved section, or with one not saved, its masked secrets kept', async () => {
  const sent = [];
  const original = channels.createChannel;
  // The module calls createChannel through the channels module's exports.
  channels.createChannel = (cfg) => ({ send: async (text) => { sent.push({ cfg, text }); }, receive: async () => [] });
  try {
    const chat = new ChatModule();
    assert.equal(chat.configTabs, undefined);
    const run = (input) => chat.actions.test.run(input, { config: saved, modules: new Map() });
    assert.deepEqual(await run({}), { sent: true, provider: 'telegram' });
    const draft = { ...maskSecrets(saved, CHAT_SCHEMA), provider: 'nextcloud_talk' };
    assert.deepEqual(await run({ section: draft, text: 'hello' }), { sent: true, provider: 'nextcloud_talk' });
    assert.equal(sent[1].cfg.nextcloud_talk.password, 'app-pw');
    assert.equal(sent[1].text, 'hello');
    await assert.rejects(run({ section: { provider: '' } }), /no channel/);
    await assert.rejects(run({ section: { provider: 'signal' } }), /invalid section/);
  } finally {
    channels.createChannel = original;
  }
});
