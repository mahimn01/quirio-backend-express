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
  // Remove fields not supported by gpt-5-nano (Responses-only model behind chat shim)
  // See: OpenAI API errors "unsupported_parameter" for nano models
  delete (sanitized as any).stop; // use default stopping
  delete (sanitized as any).n;
  delete (sanitized as any).top_p;
  delete (sanitized as any).frequency_penalty;
  delete (sanitized as any).presence_penalty;
  return sanitized;
}

export async function executeNanoChatCompletion<T = any>(openai: any, rawParams: OpenAIChatParams): Promise<T> {
  // Start with sanitized params and be resilient to unsupported parameters by retrying
  let params: OpenAIChatParams = sanitizeNanoChatParams(rawParams);
  const triedParams = new Set<string>();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await openai.chat.completions.create(params);
    } catch (err: any) {
      const msg = (err?.message || '').toString();
      const body = err?.error || err?.response?.data || err?.body;
      const code = err?.code || body?.code || body?.error?.code;
      const unsupportedParam = body?.param || body?.error?.param;

      // If the model complains about a specific unsupported parameter, drop it and retry
      if (code === 'unsupported_parameter' || /Unsupported parameter/i.test(msg)) {
        let keyToDrop: string | undefined = unsupportedParam;
        if (!keyToDrop) {
          // Try to extract from message: "Unsupported parameter: 'stop'"
          const m = msg.match(/Unsupported parameter: '?([a-zA-Z0-9_]+)'?/i);
          if (m) keyToDrop = m[1];
        }
        if (keyToDrop && (params as any)[keyToDrop] !== undefined && !triedParams.has(keyToDrop)) {
          logger.warn(`[OpenAIParamSanitizer] Dropping unsupported param "${keyToDrop}" and retrying`);
          triedParams.add(keyToDrop);
          const { [keyToDrop]: _omit, ...rest } = params as any;
          params = rest as OpenAIChatParams;
          continue; // retry loop
        }
        // Fallback: common offenders
        const commonOffenders = ['temperature', 'stop', 'n', 'top_p', 'logprobs', 'top_logprobs'];
        const offender = commonOffenders.find(k => (params as any)[k] !== undefined && !triedParams.has(k));
        if (offender) {
          logger.warn(`[OpenAIParamSanitizer] Dropping potential unsupported param "${offender}" and retrying`);
          triedParams.add(offender);
          const { [offender]: _omit2, ...rest2 } = params as any;
          params = rest2 as OpenAIChatParams;
          continue;
        }
      }

      // Legacy fallback: if message contains 'unsupported' and temperature exists, retry without temperature
      if (/unsupported/i.test(msg) && (params as any).temperature !== undefined && !triedParams.has('temperature')) {
        logger.warn('[OpenAIParamSanitizer] Retrying without temperature after unsupported param error');
        triedParams.add('temperature');
        const retryParams = { ...params } as any;
        delete retryParams.temperature;
        params = retryParams;
        continue;
      }

      throw err; // Non-parameter issue or exhausted retries
    }
  }
  // If we somehow exit loop without returning, throw a generic error
  throw new Error('Failed to complete OpenAI nano chat completion after removing unsupported params');
}
