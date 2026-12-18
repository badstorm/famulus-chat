// @duckpage/famulus-chat: the agent's chat with its owner; it forwards the core's notifications to the channel.
export { MODULE, ChatModule, sendMessage } from './chat';
export { CHAT_SCHEMA } from './schema';
export { CHAT_PROVIDERS, TelegramChannel, TalkChannel, createChannel } from './channels';
export type { ChatConfig, ChatProvider, Channel, IncomingMessage, TelegramConfig, TalkConfig } from './channels';
