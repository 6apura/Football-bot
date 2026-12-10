// 🧠 Запити до Claude API з відповіддю у форматі JSON. Без ANTHROPIC_API_KEY усе, що від нього залежить, вимкнене.

import Anthropic from '@anthropic-ai/sdk';

const MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';
let client = null;
export const claudeEnabled = () => Boolean(process.env.ANTHROPIC_API_KEY);

// → об'єкт за схемою або null, якщо модель не відповіла до кінця. api — для тестів
export async function askClaude({ label, system, content, schema }, api = null) {
  api ??= client ??= new Anthropic({ timeout: 60_000 });
  const response = await api.beta.messages.create({
    model: MODEL,
    max_tokens: 4000,
    // Відмову моделі сервер сам повторить на іншій (Haiku такого параметра не має)
    ...(MODEL.includes('haiku') ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    system,
    messages: [{ role: 'user', content }],
  });
  const { input_tokens, output_tokens } = response.usage || {};
  console.log(`🧠 ${label}: ${response.model}, токенів ${input_tokens} + ${output_tokens}`);
  if (response.stop_reason !== 'end_turn') {
    console.log(`🧠 ${label}: відповіді немає (${response.stop_reason})`);
    return null;
  }
  return JSON.parse(response.content.filter((b) => b.type === 'text').map((b) => b.text).join(''));
}
