# @duckpage/famulus-chat

The chat between a [Famulus](https://github.com/duckpage/famulus) agent and its owner, on **Telegram** or
**Nextcloud Talk**: the owner's requests to the agent, the agent's questions back to the owner, notifications,
commands, and a copy of every cloud consultation.

## Install

In a Famulus project:

```sh
npx famulus add @duckpage/famulus-chat
```

Then fill the `chat:` section of the config (or edit it from the CLI or the app) and restart:

```yaml
chat:
  provider: telegram      # or nextcloud_talk; empty = off
  telegram:
    bot_token: ""
    chat_id: ""
```

## Documentation

| | |
|---|---|
| [Usage](docs/usage.md) | notifications, commands, cloud consultations, the `chat.message` event |
| [Configuration](docs/configuration.md) | every key, Telegram and Nextcloud Talk setup |
| [Development](docs/development.md) | build, try it from a core build, the source files |

## License

Apache-2.0 ([LICENSE](LICENSE)).
