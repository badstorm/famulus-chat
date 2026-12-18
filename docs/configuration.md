# Configuration

```yaml
chat:
  provider: ""          # telegram | nextcloud_talk; empty = off
  mirror_consult: true  # copy cloud consultations into the chat
  forward_notifications: true  # forward the core's notifications (module updates, the agent's notify_owner)
  requests: true        # the owner's messages are requests to the agent
  project: "chat"       # the workspace of the requests (chat:<project>, a folder under the core's workspaces_dir)
  conversation_minutes: 60  # a request within this time of the last answer continues the conversation; 0 = always new
  telegram:
    bot_token: ""
    chat_id: ""
    owner_id: ""        # user id allowed to give commands; empty = the chat itself, when it is a private chat
  nextcloud_talk:
    url: ""
    username: ""
    password: ""        # an app password
    room_token: ""
    ssl_verify: true
    owner: ""           # Nextcloud user allowed to give commands
```

The section is described with JSON Schema (`configSection`, also exported as `CHAT_SCHEMA`): the CLI and the app
edit it through the core's API (`PUT /api/v1/config/chat`), validated, with the token and the password masked. The
action `test` (`POST /api/v1/modules/chat/actions/test`) sends a test message with the saved section, or with
`{ "section": {…} }` before saving it.

Both channels' credentials can stay saved; `provider` picks the one in use. Messages go only to the configured
service. A `notify:` section from an older config is still read, with a warning: rename it to `chat:`.

## Telegram

- Create the bot with @BotFather; `bot_token` is the token it gives.
- `chat_id` is a user or a group the bot is in.
- `owner_id` is the Telegram user id of the owner. In a private chat with the bot it can stay empty: the chat id is
  the user's id.
- The bot must not have a webhook set, and only one program may read its updates: give Famulus its own bot.

## Nextcloud Talk

- `username` and `password`: a Nextcloud user for the agent and an app password (*Settings > Security*).
- `room_token`: the last part of the conversation's URL, `/call/<token>`. The agent's user must be in it.
- `owner`: the Nextcloud user id of the owner.

Only the owner (`owner_id`, `owner`) can send requests and answer questions: set it. How long a question waits for an
answer is the core's `runs.ask_timeout_minutes` (default 60).

## Network

The module opens one connection, only while `chat.provider` is set: to `api.telegram.org`, or to the Nextcloud
server in `nextcloud_talk.url`. It sends the messages and long-polls for new ones; nothing else leaves.
