import { estimateTokens } from './tokenEstimator';

export interface RoutingContext {
  userQuery: string;
  intentPrimary?: string;
  hasTools?: boolean;
  enableExtendedThinking?: boolean;
}

const SIMPLE_INTENTS = new Set([
  'greeting','small_talk','general','client_communication'
]);

export function decideModel(ctx: RoutingContext): { model: string; variant: 'simple' | 'complex'; reason: string } {
  const lengthTokens = estimateTokens(ctx.userQuery);
  const simpleModel = process.env.CLAUDE_SIMPLE_MODEL || 'claude-haiku-4-20240510';
  const complexModel = process.env.CLAUDE_MODEL || 'claude-sonnet-4-20250514';

  // Heuristics for simple
  const lowLength = lengthTokens < 200;
  const simpleIntent = ctx.intentPrimary ? SIMPLE_INTENTS.has(ctx.intentPrimary) : false;
  const noTools = !ctx.hasTools;
  const noThinking = !ctx.enableExtendedThinking;

  if (lowLength && noTools && noThinking && (simpleIntent || lengthTokens < 120)) {
    return { model: simpleModel, variant: 'simple', reason: 'low_length_no_tools_simple_intent' };
  }
  return { model: complexModel, variant: 'complex', reason: 'default_or_complex_requirements' };
}
