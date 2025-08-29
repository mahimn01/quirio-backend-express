import { OpenAI } from 'openai';
import logger from '../../lib/logger';
import { sanitizeNanoChatParams, executeNanoChatCompletion } from './openai/openAIParamSanitizer';

export interface ConversationSummaryInput {
	chatId?: string;
	userId?: string;
	messagesHead: any[]; // Anthropic-style messages to summarize (older slice)
	knowledge?: string;
	properties?: any[];
	currentGoalsHint?: string | null;
	openTasksHint?: string | null;
	targetTokens?: number; // desired max tokens for the summary text
}

export interface ConversationSummaryResult {
	summaryText: string;
	goals?: string[];
	openTasks?: string[];
}

function buildHeadTranscript(messagesHead: any[]): string {
	try {
		const parts: string[] = [];
		for (const m of messagesHead || []) {
			const role = m?.role || 'user';
			const c = m?.content;
			if (typeof c === 'string') {
				parts.push(`${role.toUpperCase()}: ${c}`);
			} else if (Array.isArray(c)) {
				const txt = c.map((b: any) => (typeof b?.text === 'string' ? b.text : '')).filter(Boolean).join('\n');
				if (txt) parts.push(`${role.toUpperCase()}: ${txt}`);
			}
		}
		return parts.join('\n');
	} catch {
		return '';
	}
}

export async function summarizeConversationHead(input: ConversationSummaryInput): Promise<ConversationSummaryResult> {
	const apiKey = process.env.OPENAI_API_KEY;
	if (!apiKey) {
		logger.warn('[contextSummarizer] OPENAI_API_KEY missing; returning trivial summary');
		return { summaryText: 'Conversation summary unavailable.' };
	}
	const openai = new OpenAI({ apiKey });

	const headText = buildHeadTranscript(input.messagesHead);

	const systemPrompt = `You are a precise, hierarchical summarizer for a real-estate conversational agent. Create an evergreen, lossless summary that preserves critical facts, decisions, and follow-ups. Output MUST be JSON with these keys: summary (dense markdown), goals (array), open_tasks (array).`;

	const target = Math.max(800, Math.min(input.targetTokens || 3000, 12000));
	const userPrompt = `Summarize the older portion of the chat. Keep it useful for future turns without needing originals.
\nGuidelines:
\n- Summarize in rigorous, structured markdown with headings and bullet points.
- Preserve concrete facts: addresses, prices, criteria, key preferences, constraints, decisions, and rationales.
- Capture referenced homes and datasets at a high level.
- Extract user goals and any explicit constraints.
- Extract open tasks or pending follow‑ups.
- Avoid fluff; no conversational tone.
- Length budget: ~${target} tokens equivalent.
\nContext:
\n[HEAD TRANSCRIPT]\n${headText.substring(0, 120000)}
\n[OPTIONAL KNOWLEDGE]\n${(input.knowledge || '').substring(0, 30000)}
\n[OPTIONAL PROPERTIES COUNT]\n${Array.isArray(input.properties) ? input.properties.length : 0}
\n[HINT GOALS]\n${input.currentGoalsHint || ''}
\n[HINT TASKS]\n${input.openTasksHint || ''}`;

	const model = process.env.SUMMARIZER_MODEL || 'gpt-5-mini';
	const resp = await executeNanoChatCompletion(openai, sanitizeNanoChatParams({
		model,
		messages: [
			{ role: 'system', content: systemPrompt },
			{ role: 'user', content: userPrompt },
		],
		response_format: { type: 'json_object' },
	}));

	try {
		const content = resp.choices?.[0]?.message?.content || '{}';
		const parsed = JSON.parse(content);
		return {
			summaryText: String(parsed.summary || '').trim() || 'Conversation summary.',
			goals: Array.isArray(parsed.goals) ? parsed.goals : undefined,
			openTasks: Array.isArray(parsed.open_tasks) ? parsed.open_tasks : undefined,
		};
	} catch (e) {
		logger.warn('[contextSummarizer] Failed to parse JSON; returning raw content');
		return { summaryText: resp.choices?.[0]?.message?.content || 'Conversation summary.' };
	}
}


