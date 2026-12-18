// The `chat:` section as JSON Schema, for the CLI and the app (the core validates it and masks the secrets).
const id = { type: ['string', 'integer'] };

export const CHAT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    provider: { type: 'string', title: 'Channel', enum: ['', 'telegram', 'nextcloud_talk'], default: '', description: 'Empty: off' },
    mirror_consult: { type: 'boolean', title: 'Copy cloud consultations here', default: true },
    forward_notifications: { type: 'boolean', title: 'Forward notifications', default: true, description: 'Send the core notifications (module updates, the agent\'s notify_owner) to the chat' },
    requests: { type: 'boolean', title: "The owner's messages are requests to the agent", default: true },
    project: { type: 'string', title: 'Workspace', default: 'chat', pattern: '^[a-zA-Z0-9._-]*$', description: 'The requests run in the workspace chat:<this>' },
    conversation_minutes: {
      type: 'integer', title: 'Conversation (minutes)', minimum: 0, default: 60,
      description: 'A request within this time of the last answer continues the conversation; 0 = always new',
    },
    telegram: {
      type: 'object',
      title: 'Telegram',
      additionalProperties: false,
      properties: {
        bot_token: { type: 'string', title: 'Bot token', writeOnly: true, description: 'From @BotFather' },
        chat_id: { ...id, title: 'Chat id', description: 'A user or a group the bot is in' },
        owner_id: { ...id, title: 'Owner id', description: 'The Telegram user allowed to give commands; empty = the chat itself, when private' },
      },
    },
    nextcloud_talk: {
      type: 'object',
      title: 'Nextcloud Talk',
      additionalProperties: false,
      properties: {
        url: { type: 'string', title: 'Nextcloud URL', examples: ['https://cloud.example.com'] },
        username: { type: 'string', title: "The agent's user" },
        password: { type: 'string', title: 'App password', writeOnly: true },
        room_token: { type: 'string', title: 'Room token', description: 'The last part of the conversation URL, /call/<token>' },
        ssl_verify: { type: 'boolean', title: 'Verify the certificate', default: true },
        owner: { type: 'string', title: 'Owner', description: 'The Nextcloud user allowed to give commands' },
      },
    },
  },
};
