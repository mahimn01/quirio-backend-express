import crypto from 'crypto';

// Simple heuristic tokenizer: ~4 chars per token fallback; can be swapped with model-specific tokenizers later.
export function estimateTokens(text: string): number {
  if (!text) return 0;
  // Fast path: count spaces for coarse approximation
  const rough = Math.max(1, Math.round(text.length / 4));
  return rough;
}

export interface PreflightMessage {
  role: string;
  content: any;
}

export function estimateMessagesTokens(messages: PreflightMessage[]): number {
  return messages.reduce((sum, m) => {
    if (Array.isArray(m.content)) {
      return sum + m.content.reduce((s, c) => s + estimateContentBlockTokens(c), 0) + 4; // overhead per msg
    }
    if (typeof m.content === 'string') return sum + estimateTokens(m.content) + 4;
    return sum + 10; // unknown block fallback
  }, 0);
}

function estimateContentBlockTokens(block: any): number {
  if (!block) return 0;
  if (block.type === 'text' && block.text) return estimateTokens(block.text);
  if (block.type === 'tool_result' && block.content) {
    if (Array.isArray(block.content)) return block.content.slice(0,3).reduce((s: number, c: any) => s + estimateContentBlockTokens(c), 0);
    if (typeof block.content === 'string') return estimateTokens(block.content);
  }
  if (block.type === 'image') return 512; // crude placeholder cost for image input
  if (block.type === 'thinking') return estimateTokens(block.thinking || '');
  return 20; // default
}

export interface TrimDecision {
  originalTokens: number;
  trimmedTokens: number;
  removedMessages: number;
  appliedSummarization: boolean;
  thinkingBudgetAdjusted?: number;
}

export interface TrimOptions {
  maxInputTokens: number; // hard ceiling for input (excluding max_tokens for output)
  reserveForOutput: number; // tokens reserved for output
  maxThinkingBudget?: number; // upper bound for thinking tokens
}

export function trimConversation(messages: PreflightMessage[], options: TrimOptions): { messages: PreflightMessage[]; decision: TrimDecision } {
  const originalTokens = estimateMessagesTokens(messages);
  const target = options.maxInputTokens - options.reserveForOutput;
  if (originalTokens <= target) {
    return { messages, decision: { originalTokens, trimmedTokens: originalTokens, removedMessages: 0, appliedSummarization: false } };
  }
  // Remove oldest assistant/user pairs until within target.
  const trimmed = [...messages];
  let removed = 0;
  while (estimateMessagesTokens(trimmed) > target && trimmed.length > 1) {
    trimmed.splice(0, 1); // remove oldest
    removed++;
  }
  const trimmedTokens = estimateMessagesTokens(trimmed);
  return { messages: trimmed, decision: { originalTokens, trimmedTokens, removedMessages: removed, appliedSummarization: false } };
}
