import logger from '../../lib/logger';

type Provider = 'openai' | 'anthropic';

/**
 * Approximate token estimation for mixed message formats (Anthropic-style content blocks or plain strings).
 * Falls back to char/4 heuristic with a fixed overhead.
 */
export function estimateTokensForMessages(
  messages: any[],
  system?: string,
  maxOutputTokens: number = 0,
): number {
  try {
    let chars = 0;
    const add = (s: string) => { if (s) chars += s.length; };
    if (system && typeof system === 'string') add(system);
    for (const m of Array.isArray(messages) ? messages : []) {
      const content = (m && (m.content ?? m.text)) as any;
      if (typeof content === 'string') add(content);
      else if (Array.isArray(content)) {
        for (const p of content) {
          if (!p) continue;
          if (typeof p === 'string') add(p);
          else if (typeof p.text === 'string') add(p.text);
          else if (typeof p.content === 'string') add(p.content);
          else add(JSON.stringify(p));
        }
      } else if (content && typeof content === 'object') {
        add(JSON.stringify(content));
      }
    }
    const approxInput = Math.ceil(chars / 4);
    return Math.max(0, approxInput + (maxOutputTokens || 0) + 200);
  } catch (e) {
    logger.debug(`[tokenUtils] estimateTokensForMessages failed, using fallback: ${e instanceof Error ? e.message : String(e)}`);
    return Math.max(0, Math.ceil(JSON.stringify({ messages, system }).length / 4) + (maxOutputTokens || 0) + 200);
  }
}

export function getContextWindowTokens(provider: Provider, model: string | undefined): number {
  try {
    if (provider === 'openai') {
      const def = 250000;
      const envVal = parseInt(process.env.OPENAI_CONTEXT_WINDOW_TOKENS || String(def), 10);
      return isFinite(envVal) && envVal > 0 ? envVal : def;
    }
    // Anthropic/Claude
    const def = 250000;
    const envVal = parseInt(process.env.CLAUDE_CONTEXT_WINDOW_TOKENS || String(def), 10);
    return isFinite(envVal) && envVal > 0 ? envVal : def;
  } catch {
    return 250000;
  }
}

export function getTriggerPct(): number {
  const v = parseFloat(process.env.CONTEXT_SUMMARY_TRIGGER_PCT || '0.85');
  return isFinite(v) && v > 0 && v < 1 ? v : 0.85;
}

export function getTargetPct(): number {
  const v = parseFloat(process.env.CONTEXT_SUMMARY_TARGET_PCT || '0.40');
  return isFinite(v) && v > 0 && v < 1 ? v : 0.40;
}


