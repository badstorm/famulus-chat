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
