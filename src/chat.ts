// The agent's chat with its owner, on Telegram or Nextcloud Talk (config section "chat"; "notify" still read).
import * as fs from 'fs';
import * as path from 'path';
import * as core from '@duckpage/famulus';
import { BaseModule, logger, renderSkillMap, loadAllSkills, userSkillsDir } from '@duckpage/famulus';
import type { ConfigTab, ModuleContext, OwnerRequest, Run, WebUiApp } from '@duckpage/famulus';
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

const HELP = 'Write a request and the agent works on it; its questions come here too.\n'
  + 'Commands: new (start a new conversation), status, stop (pause cloud consultations), start (resume).';

/** The owner's current conversation in the chat: continued while recent, `new` starts another. */
interface ChatConversation {
  id: number;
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
  private ctx: ModuleContext | null = null;
  private removeAskHandler: (() => void) | null = null;
  private language = '';
  /** Runs requested from the chat and not finished yet. */
  private pending = new Set<number>();
  private conversation: ChatConversation | null = null;
  // The owner's next message, while a question waits for it.
  private waiting: ((text: string | null) => void) | null = null;
  private askChain: Promise<unknown> = Promise.resolve();
  /** Requests being asked or queued here, with the way to stop asking (answered elsewhere, expired). */
  private asking = new Map<number, AbortController>();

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

  setup(config: any, ctx?: ModuleContext): void {
    const extra = config?.extra ?? config ?? {};
    if (!extra.chat && extra.notify) logger.warning('chat: the "notify" section is deprecated, rename it to "chat"');
    this.cfg = section(config)!;
    this.channel = createChannel(this.cfg);
    logger.info(`chat: on (${this.cfg.provider})`);

    if (consult && this.cfg.mirror_consult !== false) {
      this.unsubscribe = consult.onConsult((event: any) => this.mirror(event));
    }
    this.language = String(config?.ai?.language || '').trim();
    this.attach(ctx);
    logger.info(`chat: requests to the agent ${this.requestsOn ? 'on' : 'off'}, questions ${ctx?.runs ? 'answered here' : 'off'}`);
    void this.listen(ctx);
  }

  /** Joins the core: the agent's questions are asked here, the chat's runs come back here. */
  attach(ctx?: ModuleContext): void {
    this.ctx = ctx || null;
    const runs = ctx?.runs;
    if (runs && ctx?.owner) {
      // The agent's questions: asked here, one at a time; one answered elsewhere is no longer asked.
      const onRequest = ({ request }: { request: OwnerRequest }) => this.offer(request);
      const onAnswered = ({ requestId }: { requestId: number }) => this.asking.get(requestId)?.abort();
      ctx.events.on('run.request', onRequest);
      ctx.events.on('request.answered', onAnswered);
      this.removeAskHandler = () => {
        ctx.events.off('run.request', onRequest);
        ctx.events.off('request.answered', onAnswered);
      };
      // Questions still open from before a restart.
      void ctx.owner.open().then((open) => open.forEach((request) => this.offer(request)))
        .catch((exc) => logger.warning(`chat: open questions not read: ${exc?.message || exc}`));
      if (this.cfg?.requests !== false) runs.onFinished(this.name, (run) => this.finished(run));
    }
  }

  private get requestsOn(): boolean {
    return Boolean(this.ctx?.runs) && this.cfg?.requests !== false;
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

  async handle(message: IncomingMessage, ctx?: ModuleContext): Promise<void> {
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
      const work = !this.requestsOn ? 'off' : this.pending.size ? `${this.pending.size} in progress` : 'idle';
      await this.notify(`Requests: ${work}.\nCloud consultations: ${state}${consult?.cloudModel ? ` (${consult.cloudModel})` : ''}.`);
    } else if (command === 'help') {
      await this.notify(HELP);
    } else if (this.requestsOn && message.text.trim()) {
      await this.request(message);
    }
  }

  // A run in the chat's workspace, continuing the conversation while recent. Queued, so the listen loop goes on reading:
  // the owner may have to answer a question meanwhile. The answer comes back from finished().
  private async request(message: IncomingMessage): Promise<void> {
    const runs = this.ctx!.runs!;
    try {
      const project = String(this.cfg?.project || 'chat').replace(/[^a-zA-Z0-9._-]/g, '') || 'chat';
      const workspace = await runs.workspaces.get(`chat:${project}`, { name: 'Chat' });
      fs.writeFileSync(path.join(workspace.path, 'AGENTS.md'), this.agentsMd(loadAllSkills(userSkillsDir())));
      const minutes = Number(this.cfg?.conversation_minutes ?? 60);
      const recent = this.conversation && minutes > 0 && Date.now() - this.conversation.at < minutes * 60000;
      if (!recent) {
        this.conversation = { id: (await runs.conversations.get(workspace, `chat-${Date.now()}`, { title: message.text.slice(0, 80) })).id, at: Date.now() };
      }
      this.conversation!.at = Date.now();
      const id = await runs.request({
        workspace, conversation: this.conversation!.id, continueSession: true, origin: this.name, ref: message.id,
        prompt: message.text, title: `Chat: ${message.text.split('\n')[0].slice(0, 80)}`,
      });
      this.pending.add(id);
    } catch (exc: any) {
      logger.error(`chat: request failed: ${exc?.message || exc}`);
      await this.reply(message.id, `⚠️ ${exc?.message || exc}`);
    }
  }

  // Only the agent's words reach the chat, as a reply to the request.
  private async finished(run: Run): Promise<void> {
    this.pending.delete(run.id);
    if (this.conversation) this.conversation.at = Date.now();
    const ref = run.ref || '';
    if (run.status === 'done') await this.reply(ref, run.answer.trim() || '✓');
    else await this.reply(ref, `⚠️ ${run.status === 'interrupted' ? 'interrupted' : 'failed'}: ${run.error || ''}`.trim());
  }

  private agentsMd(skills: any[]): string {
    const language = this.language ? `Always reply in ${this.language}.` : 'Reply in the language of the request.';
    return `# Agent instructions — chat with the owner

Requests come from the owner through a chat (Telegram or Nextcloud Talk). Your last message is sent back to the
chat as it is: keep it short and in plain text, no tables. Put long results in files in this folder and say
where they are.

When you need information, a decision or an approval, ask with the ask_owner tool: the questions reach the owner in
the chat and the answers come back to you. Do not guess what only the owner knows.

${renderSkillMap(skills)}
${language}
`;
  }

  // One request at a time: a second run's questions wait until the owner has answered the first.
  private offer(request: OwnerRequest): void {
    if (this.asking.has(request.id)) return;
    const stop = new AbortController();
    this.asking.set(request.id, stop);
    const expires = request.expiresAt ? new Date(request.expiresAt).getTime() - Date.now() : 0;
    const timer = expires > 0 ? setTimeout(() => stop.abort(), expires) : undefined;
    const run = this.askChain.then(() => this.ask(request, stop.signal));
    this.askChain = run.catch(() => {}).finally(() => {
      clearTimeout(timer);
      this.asking.delete(request.id);
    });
  }

  private async ask(request: OwnerRequest, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    const answers = await this.askOwner(request, signal);
    // Expired, or answered elsewhere: nothing to send.
    if (signal.aborted) return;
    const ok = await this.ctx!.owner!.answer(request.id, answers && answers.map((a) => ({ id: a.id, values: a.values, ...(a.otherText ? { text: a.otherText } : {}) })));
    if (!ok) logger.info(`chat: question ${request.id} was already answered`);
  }

  private async askOwner(request: OwnerRequest, signal: AbortSignal): Promise<Answer[] | null> {
    const questions: Question[] = request.questions || [];
    const answers: Answer[] = [];
    const context = String(request.message || '').trim();
    // Only the agent's words: its message before asking, then one question per message. Timeout and cancel are silent.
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
