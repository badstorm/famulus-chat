// The agent's chat with its owner, on Telegram or Nextcloud Talk (config section "chat"; "notify" still read).
import * as fs from 'fs';
import * as path from 'path';
import * as core from '@duckpage/famulus';
import { BaseModule, logger, renderSkillMap, scaffoldSkillsToProject, type ConfigTab, type ModuleContext, type WebUiApp } from '@duckpage/famulus';
import { CHAT_PROVIDERS, createChannel, describeError, type Channel, type ChatConfig, type IncomingMessage } from './channels';
import { formatQuestion, isCancel, parseAnswer, type Answer, type Question } from './questions';

/** Sends one message with the given config; throws when it fails. */
export async function sendMessage(cfg: ChatConfig, text: string): Promise<void> {
  try {
    await createChannel(cfg).send(text);
  } catch (exc: any) {
    throw new Error(`${cfg.provider}: ${describeError(exc)}`);
  }
}

/** The section from the tab's form; keys the form does not show are kept. */
export function chatFromForm(existing: any, form: Record<string, string>): ChatConfig {
  const prev = existing && typeof existing === 'object' ? existing : {};
  return {
    ...prev,
    provider: (form.chat_provider || '') as ChatConfig['provider'],
    mirror_consult: form.chat_mirror_consult === '1',
    telegram: {
      ...prev.telegram,
      bot_token: (form.chat_telegram_bot_token || '').trim(),
      chat_id: (form.chat_telegram_chat_id || '').trim(),
      owner_id: (form.chat_telegram_owner_id || '').trim(),
    },
    nextcloud_talk: {
      ...prev.nextcloud_talk,
      url: (form.chat_nc_url || '').trim(),
      username: (form.chat_nc_username || '').trim(),
      password: form.chat_nc_password || '',
      room_token: (form.chat_nc_room_token || '').trim(),
      ssl_verify: form.chat_nc_ssl_verify === '1',
      owner: (form.chat_nc_owner || '').trim(),
    },
  };
}

function section(config: any): ChatConfig | undefined {
  const extra = config?.extra ?? config ?? {};
  return extra.chat ?? extra.notify;
}

// A core without cloud consult has no CONSULT: the chat then has no commands, only messages.
const consult: any = (core as any).CONSULT;
// Cores before session questions have neither: the chat then only sends and reads.
const ownerQuestions: any = (core as any).OWNER_QUESTIONS;
const activity: any = (core as any).ACTIVITY_REGISTRY;
const canConverse = typeof (core as any).PiWebProjectClient?.prototype?.converse === 'function';

const HELP = 'Write a request and the agent works on it; its questions come here too.\n'
  + 'Commands: new (start a new conversation), status, stop (pause cloud consultations), start (resume).';

/** What the owner asks in the chat: one conversation (a PI Web session) continued while recent. */
interface Conversation {
  sessionId: string;
  at: number;
}

export class ChatModule extends BaseModule {
  name = 'chat';
  description = 'Chat with the owner on Telegram or Nextcloud Talk: requests to the agent, its questions, notifications, commands';

  configTabs: ConfigTab[] = [{
    id: 'chat',
    label: 'Chat',
    section: 'chat',
    fields: [],
    view: 'chat-tab.view.html',
    save: (sectionValue: any, form: Record<string, string>) => chatFromForm(sectionValue, form),
  }];

  private cfg: ChatConfig | null = null;
  private channel: Channel | null = null;
  private lastError: string | null = null;
  private abort = new AbortController();
  private unsubscribe: (() => void) | null = null;
  private removeAskHandler: (() => void) | null = null;
  private piweb: any = null;
  private language = '';
  private requests: IncomingMessage[] = [];
  private working = false;
  private conversation: Conversation | null = null;
  // The owner's next message, while a question waits for it.
  private waiting: ((text: string | null) => void) | null = null;
  private askChain: Promise<unknown> = Promise.resolve();

  // Test send with the values in the form, without saving them.
  webui(app: WebUiApp): void {
    app.post('/chat/test', async (request) => {
      const cfg = chatFromForm({}, request.body as Record<string, string>);
      if (!cfg.provider) return { ok: false, error: 'no channel selected' };
      try {
        await sendMessage(cfg, 'Test message from Famulus: the chat works.');
        return { ok: true };
      } catch (exc: any) {
        return { ok: false, error: String(exc?.message || exc) };
      }
    });
  }

  isAvailable(config: any): boolean {
    return CHAT_PROVIDERS.includes(section(config)?.provider as any);
  }

  // PI Web's ask_user is off in the image: on when someone answers the questions here.
  sessionEnv(): Record<string, string> {
    return ownerQuestions ? { PI_WEB_ASK_USER: 'true' } : {};
  }

  setup(config: any, ctx?: ModuleContext): void {
    const extra = config?.extra ?? config ?? {};
    if (!extra.chat && extra.notify) logger.warning('chat: the "notify" section is deprecated, rename it to "chat"');
    this.cfg = section(config)!;
    this.channel = createChannel(this.cfg);
    logger.info(`chat: on (${this.cfg.provider})`);

    if (consult && this.cfg.mirror_consult !== false) {
      this.unsubscribe = consult.onConsult((event: any) => this.mirror(event));
    }
    if (ownerQuestions) {
      this.removeAskHandler = ownerQuestions.setHandler((ask: any, signal: AbortSignal) => this.answerAsk(ask, signal));
    }
    this.language = String(config?.ai?.language || '').trim();
    const pw = canConverse && this.cfg.requests !== false ? (core as any).loadPiWebProjectConfig(config, 'piweb', 'chat') : null;
    if (pw) this.piweb = new (core as any).PiWebProjectClient(pw, 'chat');
    logger.info(`chat: requests to the agent ${this.piweb ? 'on' : 'off'}, questions ${ownerQuestions ? 'answered here' : 'off'}`);
    void this.listen(ctx);
  }

  teardown(): void {
    this.abort.abort();
    this.unsubscribe?.();
    this.removeAskHandler?.();
  }

  get available(): boolean {
    return this.channel !== null;
  }

  /** Status bar label, e.g. "Chat (Talk)". */
  get statusLabel(): string {
    return `Chat (${this.cfg?.provider === 'nextcloud_talk' ? 'Talk' : 'Telegram'})`;
  }

  getHealthStatus(): { state: 'ok' | 'error' | 'unknown'; message?: string } {
    if (!this.channel) return { state: 'unknown' };
    return this.lastError ? { state: 'error', message: this.lastError } : { state: 'ok' };
  }

  /** Best effort: never throws, false when not sent. */
  async notify(text: string): Promise<boolean> {
    if (!this.channel) return false;
    try {
      await this.channel.send(text);
      this.lastError = null;
      return true;
    } catch (exc: any) {
      this.lastError = `${this.cfg?.provider}: ${describeError(exc)}`;
      logger.warning(`chat: sending failed: ${this.lastError}`);
      return false;
    }
  }

  /** Same as notify(), for messages that are not notifications. */
  send(text: string): Promise<boolean> {
    return this.notify(text);
  }

  /** Like notify(), as a reply to the message with that id. */
  async reply(id: string, text: string): Promise<boolean> {
    if (!this.channel) return false;
    try {
      await this.channel.send(text, id);
      this.lastError = null;
      return true;
    } catch (exc: any) {
      this.lastError = `${this.cfg?.provider}: ${describeError(exc)}`;
      logger.warning(`chat: sending failed: ${this.lastError}`);
      return false;
    }
  }

  // Long poll until teardown; backs off on errors so a wrong token does not hammer the service.
  private async listen(ctx?: ModuleContext): Promise<void> {
    let backoff = 5000;
    while (!this.abort.signal.aborted && this.channel) {
      try {
        const messages = await this.channel.receive(this.abort.signal);
        backoff = 5000;
        for (const message of messages) await this.handle(message, ctx);
      } catch (exc: any) {
        if (this.abort.signal.aborted) return;
        this.lastError = `${this.cfg?.provider}: ${describeError(exc)}`;
        logger.warning(`chat: receiving failed: ${this.lastError} (retry in ${backoff / 1000}s)`);
        await new Promise((resolve) => setTimeout(resolve, backoff));
        backoff = Math.min(backoff * 2, 300000);
      }
    }
  }

  private async handle(message: IncomingMessage, ctx?: ModuleContext): Promise<void> {
    // Other modules may react to the chat (e.g. commands of their own).
    ctx?.events.emit('chat.message', message);
    // In a group the agent hears only what is meant for it; only the owner drives it.
    if (!message.addressed || !message.fromOwner) return;
    // A question is waiting: the owner's message is its answer.
    if (this.waiting) {
      this.waiting(message.text);
      return;
    }
    const command = message.text.trim().toLowerCase();
    if (command === 'new') {
      this.conversation = null;
      await this.notify('✓');
    } else if (command === 'stop' || command === 'start') {
      if (!consult) {
        await this.notify('Cloud consultations are not available in this core.');
        return;
      }
      consult.paused = command === 'stop';
      logger.info(`chat: cloud consultations ${consult.paused ? 'paused' : 'resumed'} by the owner`);
      await this.notify(consult.paused ? 'Cloud consultations paused.' : 'Cloud consultations resumed.');
    } else if (command === 'status') {
      const state = !consult?.cloudModel ? 'off' : consult.paused ? 'paused' : consult.enabled ? 'on' : 'not configured';
      const work = !this.piweb ? 'off' : this.working ? `working${this.requests.length ? `, ${this.requests.length} waiting` : ''}` : 'idle';
      await this.notify(`Requests: ${work}.\nCloud consultations: ${state}${consult?.cloudModel ? ` (${consult.cloudModel})` : ''}.`);
    } else if (command === 'help') {
      await this.notify(HELP);
    } else if (this.piweb && message.text.trim()) {
      this.request(message);
    }
  }

  // Never awaited by the listen loop: the loop must keep reading, the owner may have to answer a question.
  private request(message: IncomingMessage): void {
    this.requests.push(message);
    if (!this.working) void this.work();
  }

  private async work(): Promise<void> {
    this.working = true;
    try {
      while (this.requests.length && !this.abort.signal.aborted) await this.run(this.requests.shift()!);
    } finally {
      this.working = false;
    }
  }

  // One request in the chat project: continues the conversation while recent, sends back the agent's last message.
  private async run(message: IncomingMessage): Promise<void> {
    const { text } = message;
    const piweb = this.piweb;
    const project = String(this.cfg?.project || 'chat').replace(/[^a-zA-Z0-9._-]/g, '') || 'chat';
    const minutes = Number(this.cfg?.conversation_minutes ?? 60);
    const recent = this.conversation && minutes > 0 && Date.now() - this.conversation.at < minutes * 60000;
    // startRunning, not start: a pending row would be taken by the agent's task queue.
    const id = activity ? await activity.startRunning((core as any).KIND_LLM || 'llm', `chat: ${text.slice(0, 80)}`) : null;
    try {
      const localDir = path.join(piweb.config.localRoot, project);
      fs.mkdirSync(localDir, { recursive: true });
      const skills = scaffoldSkillsToProject(process.env.SKILLS_DIR || '/app/skills', localDir);
      fs.writeFileSync(path.join(localDir, 'AGENTS.md'), this.agentsMd(skills));
      const cwd = path.join(piweb.config.projectsRoot, project);
      await piweb.trustMainWorkspace(await piweb.findOrCreateProject(cwd, 'Chat'));
      const { sessionId, answer } = await piweb.converse({
        cwd, text, sessionId: recent ? this.conversation!.sessionId : undefined, name: `Chat · ${text.slice(0, 50)}`,
      });
      if (sessionId) this.conversation = { sessionId, at: Date.now() };
      // Only the agent's words reach the chat, as a reply to the request.
      await this.reply(message.id, answer.trim() || '✓');
      if (id !== null) await activity.finish(id, 'done');
    } catch (exc: any) {
      logger.error(`chat: request failed: ${exc?.message || exc}`);
      await this.reply(message.id, `⚠️ ${exc?.message || exc}`);
      if (id !== null) await activity.finish(id, 'error', String(exc?.message || exc));
    }
  }

  private agentsMd(skills: any[]): string {
    const language = this.language ? `Always reply in ${this.language}.` : 'Reply in the language of the request.';
    return `# Agent instructions — chat with the owner

Requests come from the owner through a chat (Telegram or Nextcloud Talk). Your last message is sent back to the
chat as it is: keep it short and in plain text, no tables. Put long results in files in this project and say
where they are.

When you need information, a decision or an approval, ask with the ask_user tool: the questions reach the owner in
the chat and the answers come back to you. Do not guess what only the owner knows.

${renderSkillMap(skills)}
${language}
`;
  }

  // One ask at a time: a second session's questions wait until the owner has answered the first.
  private answerAsk(ask: any, signal: AbortSignal): Promise<Answer[] | null> {
    const run = this.askChain.then(() => this.askOwner(ask, signal));
    this.askChain = run.catch(() => {});
    return run;
  }

  private async askOwner(ask: any, signal: AbortSignal): Promise<Answer[] | null> {
    if (signal.aborted) return null;
    const questions: Question[] = ask.questions || [];
    const answers: Answer[] = [];
    const context = String(ask.message || '').trim();
    // Only the agent's words: its text before asking, then one question per message. Timeout and cancel are silent.
    for (const [i, q] of questions.entries()) {
      const intro = i === 0 && context && context !== q.question ? `${context}\n\n` : '';
      await this.notify(intro + formatQuestion(q));
      const reply = await this.nextReply(signal);
      if (reply === null || isCancel(reply)) return null;
      const answer = parseAnswer(q, reply);
      if (answer) answers.push(answer);
    }
    return answers;
  }

  private nextReply(signal: AbortSignal): Promise<string | null> {
    return new Promise((resolve) => {
      const done = (text: string | null) => {
        signal.removeEventListener('abort', onAbort);
        if (this.waiting === done) this.waiting = null;
        resolve(text);
      };
      const onAbort = () => done(null);
      this.waiting = done;
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  private async mirror(event: any): Promise<void> {
    const r = event.result || {};
    const lines = [`Cloud consult (${event.source === 'escalation' ? 'automatic, session stuck' : 'asked by the agent'}): ${r.status}`];
    lines.push(`Question: ${event.question}`);
    if (r.reasons?.length) lines.push(`Why: ${r.reasons.join('; ')}`);
    if (r.answer) lines.push(`Answer: ${r.answer.length > 3000 ? `${r.answer.slice(0, 3000)}…` : r.answer}`);
    await this.notify(lines.join('\n'));
  }
}

export const MODULE = new ChatModule();
