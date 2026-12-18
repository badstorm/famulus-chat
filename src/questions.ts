// A session's questions as chat text, and the owner's replies back as answers.

export interface QuestionOption {
  value: string;
  label: string;
  detail?: string;
}

export interface Question {
  id: string;
  question: string;
  detail?: string;
  options: QuestionOption[];
  multiple?: boolean;
}

export interface Answer {
  id: string;
  values: string[];
  otherText?: string;
}

const SKIP = ['skip', 'salta', '-'];
const CANCEL = ['cancel', 'annulla'];

/** One question as a chat message, only the agent's words: the question, its detail, numbered options. */
export function formatQuestion(q: Question): string {
  const lines = [q.question];
  if (q.detail) lines.push(q.detail);
  q.options.forEach((o, i) => lines.push(`${i + 1}) ${o.label}${o.detail ? ` — ${o.detail}` : ''}`));
  return lines.join('\n');
}

export function isCancel(reply: string): boolean {
  return CANCEL.includes(reply.trim().toLowerCase());
}

/** The answer to one question, or null when the owner skipped it. */
export function parseAnswer(q: Question, reply: string): Answer | null {
  const text = reply.trim();
  if (!text || SKIP.includes(text.toLowerCase())) return null;
  if (q.options.length) {
    const tokens = text.split(/[\s,;]+/).filter(Boolean);
    const numbers = tokens.map(Number);
    const allNumbers = numbers.every((n) => Number.isInteger(n) && n >= 1 && n <= q.options.length);
    if (allNumbers && (q.multiple || numbers.length === 1)) {
      return { id: q.id, values: [...new Set(numbers)].map((n) => q.options[n - 1].value) };
    }
    const byLabel = q.options.find((o) => o.label.toLowerCase() === text.toLowerCase() || o.value.toLowerCase() === text.toLowerCase());
    if (byLabel) return { id: q.id, values: [byLabel.value] };
  }
  return { id: q.id, values: [], otherText: text };
}

const YES = ['1', 'approve', 'approved', 'yes', 'y', 'ok', 'sì', 'si', 'approva', 'approvo', 'vai'];
const NO = ['2', 'reject', 'rejected', 'no', 'n', 'rifiuta', 'rifiuto'];

/**
 * The answer to an approval: 1 / yes / ok approves, 2 / no rejects; words after the first are the owner's note
 * ("no, too vague"). Anything else is a rejection with the reply as its note: nothing is done without a clear yes.
 */
export function parseApproval(reply: string): Answer {
  const text = reply.trim();
  const [first, ...rest] = text.split(/[\s,;:.!]+/);
  const word = (first || '').toLowerCase();
  const note = rest.join(' ').trim();
  if (YES.includes(word)) return { id: 'decision', values: ['approve'], ...(note ? { otherText: text.slice(first.length).replace(/^[\s,;:.!]+/, '') } : {}) };
  if (NO.includes(word)) return { id: 'decision', values: ['reject'], ...(note ? { otherText: text.slice(first.length).replace(/^[\s,;:.!]+/, '') } : {}) };
  return { id: 'decision', values: ['reject'], otherText: text };
}

/** True for Italian ("italiano", "Italian", "it"): the chat's own words follow the agent's language. */
export function isItalian(language: string): boolean {
  return /^(it\b|ital)/i.test(String(language || '').trim());
}

/** An approval in the chat: what is about to happen, its detail, how to answer; in the agent's language. */
export function formatApproval(q: Question, language: string): string {
  const it = isItalian(language);
  return [
    it ? '🔐 Serve la tua approvazione' : '🔐 Your approval is needed',
    '',
    q.question,
    ...(q.detail ? ['', q.detail] : []),
    '',
    it ? '1) Approva\n2) Rifiuta' : '1) Approve\n2) Reject',
    it ? 'Rispondi sì o no; dopo puoi aggiungere una nota.' : 'Reply yes or no; a note may follow.',
  ].join('\n');
}
