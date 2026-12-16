# Usage

`@duckpage/famulus-chat` is the chat between the agent and its owner, on Telegram or Nextcloud Talk. It was
`@famulus/notify`: it still sends notifications, and it also reads the chat.

## Who the agent listens to

In a group conversation the agent takes only the messages meant for it: those that mention it (`@agent`) and the
replies to one of its messages. In a one-to-one conversation (Talk) or a private chat (Telegram) every message is
meant for it. Of these, only the owner's count: requests, commands and answers to questions come from the owner;
anyone else is ignored, since the agent can run commands on its machine. The agent answers as a reply to the message
it answers, and leaves out its own mention from what it passes on. This is the same on Telegram and on Talk.

## Requests

Every message of the owner that is not a command is a request to the agent. It runs in the PI Web project `chat`
(`chat.project`), and the agent's last message comes back to the chat: only the agent writes, the module adds no
text of its own (`✓` when the agent ends without a message, `⚠️` and the error when the request fails). A request within an hour of the last answer
(`chat.conversation_minutes`) continues the same session, so the agent remembers the conversation; `new` starts a
new one. Requests run one at a time: one written while the agent works waits its turn.

## Questions from the agent

When a session needs something only the owner knows — a decision, a missing detail, an approval — it asks, and the
question comes to the chat, whatever started the session: a chat request, an email, a task. Each question is one
message in the agent's words, options numbered; the owner replies with a number, an option's name or in their own
words. `skip` (or `salta`) leaves a question unanswered, `cancel` (or `annulla`) skips them all. While a question
waits, the owner's next message to the agent (a mention or a reply) is its answer, not a new request. With no answer in `piweb.ask_timeout_ms` (default
one hour) the agent goes on with its own judgement.

The module turns on PI Web's `ask_user` tool for this (`PI_WEB_ASK_USER=true`, written by `famulus prepare`); it
needs a core with session questions (`OWNER_QUESTIONS`). With an older core the chat only sends and reads.

## Notifications

From the agent and from other modules:

```ts
const chat = ctx.modules.get('chat') as any;
await chat?.notify('Order 42 imported');   // best effort: false when not sent, never throws
```

`send(text)` does the same, for messages that are not notifications. Long messages are split in numbered parts.

## Cloud consultations

With the core's [cloud consult](https://github.com/duckpage/famulus/blob/main/docs/cloud-consult.md) on, every
consultation — sent, refused, paused or over the limit — is copied into the chat with its question, the reason when
refused, and the answer. Turn it off with `mirror_consult: false`.

## Commands

The owner writes a whole message:

| message | effect |
|---|---|
| `new` | the next request starts a new conversation (answers `✓`) |
| `stop` | pauses cloud consultations: they are refused until `start` or a restart |
| `start` | resumes them |
| `status` | whether the agent is working on a request, and the state of cloud consultations |
| `help` | the list of commands |

Messages from anyone else, and the bot's own, are neither commands nor requests: anyone in the chat can read it,
only the owner drives the agent.

## Reading the chat

New messages are read by long polling — Telegram `getUpdates`, the Talk chat API — so there is no webhook and no
public URL. At start the module skips what was written while the agent was down, so an old `stop` is not replayed.
When the service cannot be reached, it retries from 5 seconds up to 5 minutes, and the status bar shows the error.

Every incoming message is emitted on the agent's event bus as `chat.message` (`{ text, from, fromOwner }`), so other
modules can add their own commands:

```ts
setup(config, ctx) {
  ctx.events.on('chat.message', (msg) => {
    if (msg.fromOwner && msg.text.trim() === 'report') { /* ... */ }
  });
}
```
