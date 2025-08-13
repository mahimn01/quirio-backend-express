import logger from '../../../lib/logger';

export interface OpenAIChatParams {
  model?: string;
  messages: any[];
  temperature?: number;
  max_tokens?: number;
  max_completion_tokens?: number;
  response_format?: any;
  [k: string]: any;
}

export function sanitizeNanoChatParams(params: OpenAIChatParams): OpenAIChatParams {
  const sanitized: OpenAIChatParams = { ...params };
  sanitized.model = 'gpt-5-nano';
  if (sanitized.temperature !== undefined && sanitized.temperature !== 1) {
    logger.debug('[OpenAIParamSanitizer] Overriding temperature -> 1 for gpt-5-nano');
  }
  sanitized.temperature = 1;
  if (sanitized.max_tokens !== undefined) {
    if (!sanitized.max_completion_tokens) {
      sanitized.max_completion_tokens = sanitized.max_tokens;
    }
    delete sanitized.max_tokens;
  }
  delete (sanitized as any).top_p;
  delete (sanitized as any).frequency_penalty;
  delete (sanitized as any).presence_penalty;
  return sanitized;
}

export async function executeNanoChatCompletion<T = any>(openai: any, rawParams: OpenAIChatParams): Promise<T> {
  const params = sanitizeNanoChatParams(rawParams);
  try {
    return await openai.chat.completions.create(params);
  } catch (err: any) {
    const msg = err?.message || '';
    if (msg.includes('unsupported') && params.temperature) {
      logger.warn('[OpenAIParamSanitizer] Retrying without temperature after unsupported param error');
      const retryParams = { ...params };
      delete retryParams.temperature;
      return await openai.chat.completions.create(retryParams);
    }
    throw err;
  }
}
