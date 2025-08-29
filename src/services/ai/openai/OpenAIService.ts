import OpenAI from 'openai';
import logger from '../../../lib/logger';
import { v4 as uuidv4 } from 'uuid';
import {
	ClaudeResponse,
	ContentBlock,
	StreamingOptions,
	ClaudeToolCall,
} from '../types';
import { circuitBreakerManager, CIRCUIT_BREAKER_CONFIGS } from '../../circuitBreaker';
import redisClient from '../../../lib/redisClient';

type AnyTool = any;
type AnyMessage = any;

const NOOP = () => { /* intentional noop */ };

interface ActiveStream {
	controller: AbortController;
	requestId: string;
	startTime: number;
	lastActivity: number;
	responseId?: string; // For Responses API cancellation
	// Enhanced thinking tracking
	thinkingStartTime?: number;
	thinkingHeartbeat?: NodeJS.Timeout;
	thinkingEpisodes?: {
		id: string;
		index: number;
		status: string;
		progress: number;
		isInterleaved: boolean;
		startTime: number;
		endTime?: number;
	}[];
	currentEpisode?: any;
}

export class OpenAIService {
	private client: OpenAI;
	private circuitBreaker: any;
	private activeStreams = new Map<string, ActiveStream>();

	// Map messageId -> requestId for precise cancellation routing
	public messageIdToRequestId = new Map<string, string>();
	/**
	 * Cancel an active Responses stream by requestId. Attempts Responses.cancel using captured responseId,
	 * falling back to AbortController.
	 */
	public async cancelStreamByRequestId(requestId: string): Promise<{ success: boolean; method: 'responses_cancel' | 'abort_controller' | 'none'; }> {
		try {
			const stream = this.activeStreams.get(requestId);
			if (!stream) return { success: false, method: 'none' };
			
			// Clean up thinking heartbeat on cancellation
			if (stream.thinkingHeartbeat) {
				clearInterval(stream.thinkingHeartbeat);
				stream.thinkingHeartbeat = undefined;
			}
			
			// Try Responses cancel first if responseId known
			if (stream.responseId) {
				try {
					await (this.client as any).responses.cancel(stream.responseId);
					// Also abort controller to stop local iteration
					if (stream.controller && !stream.controller.signal.aborted) stream.controller.abort('cancelled');
					return { success: true, method: 'responses_cancel' };
				} catch (e) {
					logger.warn(`[OpenAIService] responses.cancel failed for ${stream.responseId}, falling back to AbortController`);
				}
			}
			// Fallback to abort controller
			if (stream.controller && !stream.controller.signal.aborted) {
				stream.controller.abort('cancelled');
				return { success: true, method: 'abort_controller' };
			}
			return { success: false, method: 'none' };
		} catch (err) {
			logger.error('[OpenAIService] cancelStreamByRequestId error', err);
			return { success: false, method: 'none' };
		}
	}

	constructor() {
		const apiKey = process.env.OPENAI_API_KEY;
		if (!apiKey) {
			logger.warn('[OpenAIService] OPENAI_API_KEY not set; service will fail if invoked');
		}
		this.client = new OpenAI({ apiKey });
		this.circuitBreaker = circuitBreakerManager.getBreaker(
			'OPENAI_API',
			CIRCUIT_BREAKER_CONFIGS.CLAUDE_API, // Reuse sane defaults
		);
	}

	// --- Global GPT-5 rate guards (RPM + concurrency) ---
	private async acquireGpt5RateSlot(model: string, estimatedTokens: number = 0): Promise<() => Promise<void>> {
		const isGpt5 = typeof model === 'string' && model.toLowerCase().includes('gpt-5');
		if (!isGpt5) {
			return async () => { /* noop */ };
		}
		const concLimit = parseInt(process.env.OPENAI_GPT5_GLOBAL_CONCURRENCY || '2', 10);
		const rpmLimit = parseInt(process.env.OPENAI_GPT5_RPM || '90', 10);
		const tpmLimit = parseInt(process.env.OPENAI_GPT5_TPM || '420000', 10);
		const enqueueTimeoutMs = parseInt(process.env.OPENAI_GPT5_ENQUEUE_TIMEOUT_MS || '8000', 10);
		const pollIntervalMs = 150;
		const start = Date.now();

		const concKey = 'openai:gpt5:active';
		let reservedConcurrency = false;

		function minuteBucket(ts: number): number { return Math.floor(ts / 60000); }

		while (Date.now() - start < enqueueTimeoutMs) {
			try {
				const now = Date.now();
				const bucketKey = `openai:gpt5:rpm:${minuteBucket(now)}`;
				const tpmKey = `openai:gpt5:tpm:${minuteBucket(now)}`;
				const [activeStr, rpmStr, tpmStr] = await Promise.all([
					redisClient.get(concKey),
					redisClient.get(bucketKey),
					redisClient.get(tpmKey),
				]);
				const active = activeStr ? parseInt(activeStr, 10) || 0 : 0;
				const rpm = rpmStr ? parseInt(rpmStr, 10) || 0 : 0;
				const tpmUsed = tpmStr ? parseInt(tpmStr, 10) || 0 : 0;
				const est = Math.max(0, Math.floor(estimatedTokens || 0));
				if (active < concLimit && rpm < rpmLimit && (tpmUsed + est) <= tpmLimit) {
					await redisClient.incr(concKey);
					await redisClient.pexpire(concKey, 120000);
					reservedConcurrency = true;
					await redisClient.incr(bucketKey);
					await redisClient.pexpire(bucketKey, 70000);
					if (est > 0) {
						try {
							const cur = (await redisClient.get(tpmKey)) || '0';
							const next = (parseInt(cur, 10) || 0) + est;
							await redisClient.set(tpmKey, String(next), 70);
						} catch { /* noop */ }
					}
					return async () => { try { if (reservedConcurrency) await redisClient.decr(concKey); } catch { /* noop */ } };
				}
			} catch { /* noop */ }
			await new Promise((r) => setTimeout(r, pollIntervalMs + Math.floor(Math.random() * 100)));
		}
		return async () => { /* noop */ };
	}

	private estimateTokensForResponsesBody(body: any): number {
		try {
			let chars = 0;
			const add = (s: string) => { if (s) chars += s.length; };
			const input = (body && (body.input ?? body.messages)) as any;
			if (typeof input === 'string') add(input);
			else if (Array.isArray(input)) {
				for (const m of input) {
					const c = (m && (m.content ?? m.text)) as any;
					if (typeof c === 'string') add(c);
					else if (Array.isArray(c)) for (const p of c) add(typeof p === 'string' ? p : (p?.text || ''));
					else if (c && typeof c === 'object') add(JSON.stringify(c));
				}
			} else if (input && typeof input === 'object') add(JSON.stringify(input));
			const approxInput = Math.ceil(chars / 4);
			const maxOut = Number((body && (body.max_output_tokens || body.max_tokens)) || 0) || 0;
			return Math.max(0, approxInput + maxOut + 200);
		} catch { return 0; }
	}

	/**
	 * Convert Claude-style tool definitions to OpenAI Chat Completions tools
	 */
	private convertClaudeToolsToOpenAI(tools?: AnyTool[]): AnyTool[] | undefined {
		if (!tools || !Array.isArray(tools) || tools.length === 0) return undefined;
		try {
			return tools.map((t: any) => {
				const name = t?.name || t?.function?.name;
				const description = t?.description || t?.function?.description;
				const parameters = t?.input_schema || t?.function?.parameters;
				return {
					type: 'function',
					function: {
						name,
						description,
						parameters: parameters || { type: 'object', properties: {}, additionalProperties: true },
					},
				};
			});
		} catch (err) {
			logger.warn('[OpenAIService] Failed to convert tools to OpenAI format; proceeding without tools', err);
			return undefined;
		}
	}

	/**
	 * Convert Chat-style tools to Responses API tools
	 */
	private convertOpenAIToolsToResponsesFormat(tools?: AnyTool[]): AnyTool[] | undefined {
		if (!tools || !Array.isArray(tools) || tools.length === 0) return undefined;
		try {
			const out = tools
				.map((t: any) => {
					if (t?.type === 'function' && t?.function?.name) {
						return {
							type: 'function',
							name: t.function.name,
							description: t.function.description,
							parameters: t.function.parameters,
						};
					}
					if (t?.type === 'function' && t?.name) return t; // already responses-format
					return null;
				})
				.filter(Boolean) as AnyTool[];
			return out.length > 0 ? out : undefined;
		} catch (err) {
			logger.warn('[OpenAIService] Failed mapping tools to Responses format; omitting tools');
			return undefined;
		}
	}

	/**
	 * Convert Anthropic-style message history to OpenAI Chat Completions messages
	 * - Flattens Claude content blocks into OpenAI roles/content
	 * - Translates tool_result blocks to tool-role messages
	 */
	private convertMessagesClaudeToOpenAI(messages: AnyMessage[], system?: string): AnyMessage[] {
		const out: AnyMessage[] = [];
		if (system && typeof system === 'string' && system.trim()) {
			out.push({ role: 'system', content: system });
		}

		for (const m of messages || []) {
			const role = m?.role;
			const content = m?.content;
			if (!role) continue;

			if (role === 'user') {
				// Anthropic allows content to be string or array of blocks including tool_result
				if (typeof content === 'string') {
					if (content.trim()) out.push({ role: 'user', content });
					continue;
				}
				if (Array.isArray(content)) {
					let accumulatedUserText: string[] = [];
					for (const block of content) {
						if (block?.type === 'text') {
							accumulatedUserText.push(block.text || '');
						} else if (block?.type === 'tool_result') {
							// Emit any accumulated user text first
							if (accumulatedUserText.length > 0) {
								out.push({ role: 'user', content: accumulatedUserText.join('\n') });
								accumulatedUserText = [];
							}
							// Then output a tool message with the RESULT content
							const toolCallId = block.tool_use_id || block.tool_call_id || uuidv4();
							let toolContentStr: string = '';
							try {
								if (typeof (block as any).content === 'string') {
									toolContentStr = (block as any).content as string;
								} else if (Array.isArray((block as any).content)) {
									// If content is an array of text/image blocks, stringify conservatively
									toolContentStr = (block as any).content
										.map((c: any) => (c?.type === 'text' ? String(c.text || '') : JSON.stringify(c)))
										.join('\n');
								} else if ((block as any).output !== undefined) {
									// Some upstream builders name it 'output'
									toolContentStr = typeof (block as any).output === 'string'
										? (block as any).output
										: JSON.stringify((block as any).output);
								} else {
									toolContentStr = JSON.stringify(block);
								}
							} catch {
								toolContentStr = JSON.stringify(block);
							}
							out.push({ role: 'tool', tool_call_id: toolCallId, content: toolContentStr });
						}
					}
					if (accumulatedUserText.length > 0) {
						out.push({ role: 'user', content: accumulatedUserText.join('\n') });
					}
					continue;
				}
			}

			if (role === 'assistant') {
				if (typeof content === 'string') {
					out.push({ role: 'assistant', content });
					continue;
				}
				if (Array.isArray(content)) {
					const assistantText: string[] = [];
					const tool_calls: any[] = [];
					for (const block of content) {
						if (block?.type === 'text') {
							assistantText.push(block.text || '');
						} else if (block?.type === 'tool_use' && role === 'assistant') {
							// Restore tool_use for assistant so next user tool_result can pair by id
							try {
								const id = (block as any).id || (block as any).tool_call_id || uuidv4();
								const name = (block as any).name || 'unknown_tool';
								const inputObj = (block as any).input || {};
								tool_calls.push({ id, type: 'function', function: { name, arguments: inputObj } });
							} catch {
								// ignore malformed tool_use
							}
						} else if (block?.type === 'tool_result' && role === 'user') {
							// Provide proper tool_result for user role so pairing works
							try {
								const toolUseId = (block as any).tool_use_id || (block as any).tool_call_id || 'unknown';
								const contentAny = (block as any).content ?? (block as any).output;
								const contentVal = typeof contentAny === 'string' ? contentAny : JSON.stringify(contentAny);
								tool_calls.push({ id: toolUseId, type: 'function', function: { name: 'tool_result', arguments: contentVal } });
							} catch {
								const txt = JSON.stringify(block);
								tool_calls.push({ id: 'unknown', type: 'function', function: { name: 'tool_result', arguments: txt } });
							}
						}
					}
					const base: any = { role: 'assistant' };
					if (assistantText.length > 0) base.content = assistantText.join('\n');
					if (tool_calls.length > 0) base.tool_calls = tool_calls;
					// Only push if there is content or tool_calls
					if (base.content || base.tool_calls) out.push(base);
					continue;
				}
			}

			// Fallback: pass-through roles
			if (typeof content === 'string') out.push({ role, content });
		}

		return out;
	}

	private trackStream(requestId: string, controller: AbortController): void {
		this.activeStreams.set(requestId, {
			controller,
			requestId,
			startTime: Date.now(),
			lastActivity: Date.now(),
		});
	}

	/**
	 * Stream a message using OpenAI Chat Completions, normalizing to our Claude-like callbacks and response shape
	 */
	async streamMessage(
		params: {
			model: string;
			max_tokens: number;
			messages: any[];
			system?: string;
			temperature?: number;
			tools?: any[];
			[key: string]: any;
		},
		options: StreamingOptions = {},
	): Promise<ClaudeResponse> {
		const requestId = options.requestId || uuidv4().substring(0, 8);
		const onStart = options.onStart || NOOP;
		const onChunk = options.onChunk || NOOP;
		const onToolCall = options.onToolCall || NOOP;
		const onToolCallUpdate = options.onToolCallUpdate || NOOP;
		const onToolCallComplete = options.onToolCallComplete || NOOP;
		const onComplete = options.onComplete || NOOP;
		const onError = options.onError || ((err) => logger.error('[OpenAIService] Stream error', err));
		const onThinkingProgress = options.onThinkingProgress || NOOP;
		const onThinkingSummary = (options as any).onThinkingSummary || NOOP;

		let isCancelled = false;
		let fullText = '';
		const abortController = new AbortController();
		
		// Set up abort detection
		const abortListener = () => {
			isCancelled = true;
			logger.info(`[OpenAIService] Stream ${requestId} aborted gracefully`);
		};
		abortController.signal.addEventListener('abort', abortListener);

		try {
			const openaiTools = this.convertClaudeToolsToOpenAI(params.tools);
			let openaiMessages = this.convertMessagesClaudeToOpenAI(
				params.messages,
				params.system,
			);

			// ENTERPRISE: Enforce input token/content budget by trimming large history segments
			try {
				const maxMsgs = parseInt(process.env.GPT5_MAX_MESSAGES || '40');
				const maxChars = parseInt(process.env.GPT5_MAX_INPUT_CHARS || '120000');
				// Keep system + last N most recent messages; approximate char budget cap
				const sys = openaiMessages.filter((m: any) => m.role === 'system');
				const nonSys = openaiMessages.filter((m: any) => m.role !== 'system');
				const trimmed = nonSys.slice(-maxMsgs);
				let total = JSON.stringify([...sys, ...trimmed]).length;
				while (total > maxChars && trimmed.length > 1) {
					trimmed.shift();
					total = JSON.stringify([...sys, ...trimmed]).length;
				}
				openaiMessages = [...sys, ...trimmed];
			} catch { /* noop */ }

			// Branch streaming implementation by model
			const model = params.model || process.env.OPENAI_MODEL || 'gpt-5';
			const isGpt5 = /^gpt-5/i.test(model);
			
            // Announce start (coarse only; no synthetic CoT or heartbeats)
			onStart();
			logger.info(`[OpenAIService] Starting stream (model=${model}, requestId=${requestId})`);
			
			// TEMP: Disable thinking for GPT-5 to simplify streaming until positioning is perfect
			const interleavedEnabled = false;
            if (isGpt5 && (options.enableExtendedThinking || interleavedEnabled)) {
                onThinkingProgress({ status: 'thinking_started', progress: 0 });
                const stream0 = this.activeStreams.get(requestId) || { controller: new AbortController(), requestId, startTime: Date.now(), lastActivity: Date.now() } as any;
                stream0.thinkingStartTime = Date.now();
                stream0.thinkingEpisodes = [];
                // Explicitly do NOT start any local heartbeat or synthetic hints
                if (stream0.thinkingHeartbeat) {
                    clearInterval(stream0.thinkingHeartbeat);
                    stream0.thinkingHeartbeat = undefined;
                }
                this.activeStreams.set(requestId, stream0);
            }

			this.trackStream(requestId, abortController);
			// Bind messageId to requestId for cancellation
			try {
				if ((options as any).messageId) {
					this.messageIdToRequestId.set((options as any).messageId!, requestId);
				}
			} catch (e) { /* noop */ }

			const toolCallsByIndex = new Map<number, ClaudeToolCall & { rawArgs?: string }>();
			let textPosition = 0;
			// Track web search start times per index for duration calculation
			const webSearchStartTimeByIndex = new Map<number, number>();

			// GPT-5 SPECIFIC FIX: INDEX-BASED CONTENT ORDERING SYSTEM
			// PROBLEM: GPT-5 streams can send tool calls out of order, causing them to appear
			// at wrong positions in the UI, then "jump" to correct positions later.
			// SOLUTION: Store all content by index, then emit in sequential order only.
			// This matches Claude's proven content block system.
			// CRITICAL: NO direct callbacks from event handlers - only emit through emitReadyContent()!
            interface IndexedContent {
				index: number;
				type: 'text' | 'tool_use';
				content?: string; // For text blocks
				toolCall?: ClaudeToolCall & { rawArgs?: string }; // For tool blocks
			}
			
			const indexedContent = new Map<number, IndexedContent>(); // All content blocks by index
			const completedToolCalls = new Set<string>(); // Track which tool calls we've marked complete
			const initializedToolCalls = new Set<string>(); // Track which tool calls we've initialized
			const emittedTextLength = new Map<number, number>(); // Track how much text we've emitted for each index
			const canonicalBlocks: any[] = []; // Append-only ordered render plan [{index,type,text|tool}]
			const ensureCanonicalBlock = (index: number, type: 'text'|'tool_use') => {
				const exists = canonicalBlocks.find((b) => b.index === index && b.type === type);
				if (!exists) canonicalBlocks.push({ index, type });
			};

			// SINGLE SOURCE OF TRUTH: Build canonicalBlocks directly from API ordering
			logger.info(`[GPT-5 CANONICAL DEBUG] Starting stream with canonicalBlocks for requestId=${requestId}`);
			// REMOVED: calculateTextPositionFromIndex - canonicalBlocks is single source of truth

			/**
			 * EMIT CONTENT IN CORRECT INDEX ORDER
			 * Process and emit any content blocks that are ready
			 * THIS IS THE ONLY PLACE WHERE CALLBACKS SHOULD BE CALLED!
			 */
            const emitReadyContent = () => {
                // Process content blocks in sorted index order, not assuming contiguous from 0
                const indices = Array.from(indexedContent.keys()).sort((a, b) => a - b);
                // Sync canonical blocks to streaming cache BEFORE emitting chunks so WS 'message:chunk' can include renderPlan
                try {
                    /* eslint-disable @typescript-eslint/no-var-requires */
                    /* eslint-disable global-require */
                    const streamingModule = require('../../streamingService');
                    const streamingSvc = streamingModule.default || streamingModule;
                    const msgId = (options as any).messageId;
                    if (msgId && streamingSvc?.activeStreams?.get) {
                        const stream: any = streamingSvc.activeStreams.get(msgId) || {};
                        const existing: any[] = Array.isArray(stream.canonicalBlocks) ? stream.canonicalBlocks : [];
                        const maxExisting = existing.length > 0 ? Math.max(...existing.map((b: any) => Number(b.index) || 0)) : -1;
                        const baseByReq = (stream.indexBaseByRequest || {}) as Record<string, number>;
                        const base = typeof baseByReq[requestId] === 'number' ? baseByReq[requestId] : (maxExisting + 1);
                        baseByReq[requestId] = base;
                        const orderedLocal = Array.from(indexedContent.keys()).sort((a,b)=>a-b).map((idx) => {
                            const b = indexedContent.get(idx)!;
                            const globalIdx = base + idx;
                            if (b.type === 'text') return { index: globalIdx, type: 'text', text: b.content || '' };
                            return { index: globalIdx, type: 'tool_use', tool: toolCallsByIndex.get(idx) };
                        });
                        const mergedByIndex = new Map<number, any>(existing.map((b: any) => [Number(b.index) || 0, b]));
                        for (const b of orderedLocal) mergedByIndex.set(Number(b.index) || 0, b);
                        stream.canonicalBlocks = Array.from(mergedByIndex.values()).sort((a: any, b: any) => (Number(a.index) || 0) - (Number(b.index) || 0));
                        stream.indexBaseByRequest = baseByReq;
                        streamingSvc.activeStreams.set(msgId, stream);
                    }
                    /* eslint-enable global-require */
                    /* eslint-enable @typescript-eslint/no-var-requires */
                } catch { /* noop */ }
                const emittedItems: string[] = [];
                for (const currentIndex of indices) {
                    const block = indexedContent.get(currentIndex)!;
                    if (block.type === 'text' && block.content) {
                        // Emit only the delta since last emission for this index
                        const previouslyEmittedLength = emittedTextLength.get(currentIndex) || 0;
                        const newContent = block.content.substring(previouslyEmittedLength);
                        if (newContent.length > 0) {
                            // REMOVED: position calculation - canonicalBlocks handles ordering
                            onChunk(newContent, null, false, currentIndex, requestId); // Use index instead of position
                            emittedTextLength.set(currentIndex, block.content.length);
                            emittedItems.push(`text[${currentIndex}]:"${newContent.substring(0, 30)}${newContent.length > 30 ? '...' : ''}"`);
                        }
                    } else if (block.type === 'tool_use' && block.toolCall) {
                        // REMOVED: position calculation - canonicalBlocks handles ordering
                        const toolCallWithIndex = { ...block.toolCall }; // No position field
                        if (!initializedToolCalls.has(toolCallWithIndex.id)) {
                            initializedToolCalls.add(toolCallWithIndex.id);
                            onToolCall(toolCallWithIndex);
                            emittedItems.push(`tool_init[${currentIndex}]:${block.toolCall.name}`);
                        }
                        // Always send updates so UIs can reflect progress
                        onToolCallUpdate(toolCallWithIndex);
                        if (toolCallWithIndex.status === 'ready' && !completedToolCalls.has(toolCallWithIndex.id)) {
                            completedToolCalls.add(toolCallWithIndex.id);
                            onToolCallComplete(toolCallWithIndex);
                            emittedItems.push(`tool_complete[${currentIndex}]:${block.toolCall.name}`);
                        }
                    }
                }
                if (emittedItems.length > 0) {
                    logger.debug(`[GPT-5 CANONICAL DEBUG] Emitted content: ${emittedItems.join(', ')}`);
                }
                // Sync current canonical blocks to streaming cache for live renderPlan
                try {
                    (async () => {
                        const streamingModule = await import('../../streamingService');
                        const streamingSvc: any = (streamingModule as any).default || (streamingModule as any);
                        const msgId = (options as any).messageId;
                        if (msgId && streamingSvc?.activeStreams?.get) {
                            const stream: any = streamingSvc.activeStreams.get(msgId);
                            if (stream) {
                                // Compute a stable global index base per requestId so subsequent iterations don't overwrite earlier blocks
                                const existing: any[] = Array.isArray(stream.canonicalBlocks) ? stream.canonicalBlocks : [];
                                const maxExisting = existing.length > 0 ? Math.max(...existing.map((b: any) => Number(b.index) || 0)) : -1;
                                const baseByReq = ((stream as any).indexBaseByRequest || {}) as Record<string, number>;
                                const base = typeof baseByReq[requestId] === 'number' ? baseByReq[requestId] : (maxExisting + 1);
                                baseByReq[requestId] = base;

                                // Merge current iteration blocks with global indices
                                const orderedLocal = Array.from(indexedContent.keys()).sort((a,b)=>a-b).map((idx) => {
                                    const b = indexedContent.get(idx)!;
                                    const globalIdx = base + idx;
                                    if (b.type === 'text') return { index: globalIdx, type: 'text', text: b.content || '' };
                                    return { index: globalIdx, type: 'tool_use', tool: toolCallsByIndex.get(idx) };
                                });
                                const mergedByIndex = new Map<number, any>(existing.map((b: any) => [Number(b.index) || 0, b]));
                                for (const b of orderedLocal) mergedByIndex.set(Number(b.index) || 0, b);
                                stream.canonicalBlocks = Array.from(mergedByIndex.values()).sort((a: any, b: any) => (Number(a.index) || 0) - (Number(b.index) || 0));
                                stream.indexBaseByRequest = baseByReq;
                                streamingSvc.activeStreams.set(msgId, stream);
                            }
                        }
                    })();
                } catch { /* noop */ }
            };

			if (isGpt5) {
				// Responses API streaming for GPT-5
				const maxOut = (params as any).max_completion_tokens ?? params.max_tokens;
                // Disable reasoning for GPT-5 temporarily
                const enableReasoning = false;
                const effort: 'low' | 'medium' | 'high' = (options as any).reasoningEffort || ((options.enableExtendedThinking || (options as any).thinkingBudget) ? 'medium' : 'low');
				// Build Responses API input from Claude-style messages
				const responsesInput: any[] = [];
				for (const m of (params.messages || [])) {
					const roleRaw = m?.role || 'user';
					const role = roleRaw === 'system' ? 'system' : (roleRaw === 'assistant' ? 'assistant' : 'user');
					// Skip system messages here; put system prompt in instructions instead
					if (role === 'system') continue;
					const content = m?.content;
					const parts: any[] = [];
					if (typeof content === 'string') {
						if (content.trim()) parts.push({ type: role === 'assistant' ? 'output_text' : 'input_text', text: content });
					} else if (Array.isArray(content)) {
						for (const block of content) {
							if (block?.type === 'text' && block.text) {
								parts.push({ type: role === 'assistant' ? 'output_text' : 'input_text', text: block.text });
							} else if (block?.type === 'image' && block?.source && role === 'user') {
								try {
									let url: string | undefined;
									if (block.source.type === 'url' && typeof block.source.url === 'string') {
										url = block.source.url;
									} else if (block.source.type === 'base64' && block.source.data && block.source.media_type) {
										url = `data:${block.source.media_type};base64,${block.source.data}`;
									}
									if (url) parts.push({ type: 'input_image', image_url: url });
								} catch {
									logger.warn('[OpenAIService] Skipped invalid image block in responses input');
								}
							} else if (block?.type === 'document' && block?.source) {
								// Skip binary document blocks
							} else if (block?.type === 'tool_use') {
								// Responses input does not support tool_use parts; omit
								continue;
							} else if (block?.type === 'tool_result') {
								// Map tool_result to supported input_text with clear prefix
								try {
									const toolUseId = (block as any).tool_use_id || (block as any).tool_call_id || 'unknown';
									const contentAny = (block as any).content ?? (block as any).output;
									const contentVal = typeof contentAny === 'string' ? contentAny : JSON.stringify(contentAny);
									// Prepend sentinel for NO_RESULTS to encourage plan adaptation
									let textPayload = `Tool result (${toolUseId}): ${contentVal}`;
									try {
										const parsed = JSON.parse(contentVal);
										if (parsed && parsed.errorType === 'NO_RESULTS') {
											textPayload = `NO_RESULTS: ${textPayload}`;
										}
									} catch { /* not JSON, keep as-is */ }
									parts.push({ type: role === 'assistant' ? 'output_text' : 'input_text', text: textPayload });
								} catch {
									const txt = JSON.stringify(block);
									parts.push({ type: role === 'assistant' ? 'output_text' : 'input_text', text: `Tool result: ${txt}` });
								}
							}
						}
					}
					if (parts.length > 0) {
						const sanitized = parts.filter((p: any) => p?.type !== 'input_document' && p?.type !== 'document');
						responsesInput.push({ role, content: sanitized });
					}
				}

				// Determine if we can send a simple string input for better streaming
				let simpleInputText: string | null = null;
				try {
					const textParts: string[] = [];
					for (const m of (params.messages || []).slice(-6)) { // last few messages
						const role = m?.role || 'user';
						if (role !== 'user' && role !== 'assistant') continue;
						const content = m?.content;
						if (typeof content === 'string') {
							if (content.trim()) textParts.push(`${role}: ${content.trim()}`);
						} else if (Array.isArray(content)) {
							const onlyText = content.every((b: any) => b?.type === 'text' && typeof b.text === 'string');
							if (onlyText) {
								textParts.push(`${role}: ${content.map((b: any) => b.text).join('\n')}`);
							} else {
								// Non-text content present; cannot simplify to string mode
								textParts.length = 0;
								break;
							}
						}
					}
                    if (textParts.length > 0) {
						const sys = (params.system && String(params.system).trim()) ? `system: ${String(params.system).trim()}\n` : '';
						simpleInputText = `${sys}${textParts.join('\n')}`.trim();
					}
				} catch { /* noop */ }
                const responsesBody: any = {
                    model,
                    // Prefer structured input to preserve images; fallback to simple string only if we have no non-text parts
                    input: (() => {
                        const hasNonText = Array.isArray(responsesInput) && responsesInput.some((m: any) => Array.isArray(m?.content) && m.content.some((p: any) => p?.type !== 'input_text'));
                        return hasNonText ? responsesInput : (simpleInputText || responsesInput);
                    })(),
                    tools: (() => {
                        const mapped = this.convertOpenAIToolsToResponsesFormat(openaiTools) as any;
                        const enableWeb = (process.env.OPENAI_WEB_SEARCH_ENABLED || 'true').toLowerCase() !== 'false';
                        if (enableWeb && isGpt5) {
                            const webTool: any = { type: 'web_search_preview' };
                            // Optional search context size (low|medium|high). Default to 'medium' if unspecified.
                            const ctxRaw = process.env.OPENAI_WEB_SEARCH_CONTEXT;
                            const ctx = (ctxRaw && ctxRaw.toLowerCase()) || 'medium';
                            if (ctx === 'low' || ctx === 'medium' || ctx === 'high') webTool.search_context_size = ctx;
                            // Approximate user location: default to Texas region if unspecified
                            const country = process.env.OPENAI_WEB_SEARCH_COUNTRY || 'US';
                            const city = process.env.OPENAI_WEB_SEARCH_CITY || 'Austin';
                            const region = process.env.OPENAI_WEB_SEARCH_REGION || 'Texas';
                            webTool.user_location = { type: 'approximate', country, city, region };
                            return Array.isArray(mapped) ? [...mapped, webTool] : [webTool];
                        }
                        return mapped;
                    })(),
                    reasoning: enableReasoning ? { effort } : undefined,
                    text: { verbosity: 'medium' },
                    instructions: typeof params.system === 'string' ? params.system : undefined,
                    store: false,
                    stream: true,
                };
                // Optional: structured outputs if caller requests; map to text.format (json_schema only)
                if ((params as any).response_format) {
                    try {
                        const rf = (params as any).response_format;
                        responsesBody.text = responsesBody.text || {};
                        if (rf && typeof rf === 'object' && rf.type === 'json_schema') {
                            responsesBody.text.format = rf; // pass through valid json_schema object
                        } else if (typeof rf === 'string' && rf.toLowerCase().includes('json')) {
                            // Map simple 'json' request to permissive json_schema
                            responsesBody.text.format = {
                                type: 'json_schema',
                                json_schema: {
                                    name: 'auto_schema',
                                    schema: { type: 'object', additionalProperties: true },
                                },
                            };
                        }
                    } catch { /* noop */ }
                }
                // Optionally force web_search tool_choice for consistency/latency
                try {
                    const forceWeb = (process.env.OPENAI_WEB_SEARCH_FORCE || 'false').toLowerCase() === 'true';
                    if (forceWeb && isGpt5) {
                        (responsesBody as any).tool_choice = { type: 'web_search_preview' } as any;
                    }
                } catch { /* noop */ }
                // Do NOT set text.format by default for plain text; omit unless structured output requested
                if (typeof maxOut === 'number') responsesBody.max_output_tokens = maxOut;

				// Acquire global GPT-5 slot (TPM + RPM + concurrency)
				const releaseSlot = await this.acquireGpt5RateSlot(model, this.estimateTokensForResponsesBody(responsesBody));
				let responsesStream: any;
				let lastErr: any;
				for (let attempt = 0; attempt < 3; attempt++) {
					try {
						responsesStream = await this.circuitBreaker.execute(async () => {
							const streamObj: any = await (this.client as any).responses.stream(responsesBody, { signal: abortController.signal });
							// Capture response id for cancellation if available
							try {
								const rid = streamObj?.response?.id || streamObj?.id || streamObj?.response_id;
								if (rid) {
									const current = this.activeStreams.get(requestId) || { controller: abortController, requestId, startTime: Date.now(), lastActivity: Date.now() } as any;
									current.responseId = rid;
									this.activeStreams.set(requestId, current);
									// If a cancellation has already been requested for this message, proactively cancel the response
									try {
										const msgId = (options as any).messageId;
										if (msgId) {
											const streamingModule = await import('../../streamingService');
											const streamingSvc = (streamingModule as any).default || (streamingModule as any);
											const active = streamingSvc?.activeStreams?.get?.(msgId);
											if (active?.cancelled) {
												try { await (this.client as any).responses.cancel(rid); } catch (cancelErr) { /* noop */ }
												if (abortController && !abortController.signal.aborted) abortController.abort('cancelled');
												logger.info(`[OpenAIService] Proactively cancelled response ${rid} due to prior cancellation flag`);
											}
										}
									} catch (idErr) { /* noop */ }
								}
							} catch (e) { /* noop */ }
							return streamObj;
						});
						break; // success
					} catch (err: any) {
						lastErr = err;
						const msg = (err && (err.message || String(err))) || '';
						if (/rate limit|tpm|rpm|429/i.test(msg)) {
							const backoff = 600 + attempt * 900 + Math.floor(Math.random() * 400);
							await new Promise((r) => setTimeout(r, backoff));
							continue;
						}
						throw err;
					}
				}
				if (!responsesStream) { try { await releaseSlot(); } catch (releaseErr) { /* noop */ } throw lastErr || new Error('Failed to create response stream'); }

				// Ensure release when stream completes/errs
				const __release = async () => { try { await releaseSlot(); } catch { /* noop */ } };

				let encryptedReasoning: string | undefined;
				let reasoningSignature: string | undefined;
				let reasoningSummary: string | undefined;
				let reasoningDeltaCount = 0;
				let reasoningPartCount = 0;
				let lastTextSnapshot: string = '';
				const functionCallNamesByIndex = new Map<number, { id: string; name: string }>();
				let gotAnyDelta = false;
				if (responsesStream && typeof (responsesStream as any).on === 'function') {
					await new Promise<void>((resolve, reject) => {
						// Wrap resolve/reject to handle cancellation gracefully
						const safeResolve = () => {
							try {
								if (!isCancelled) {
									resolve();
								} else {
									logger.info(`[OpenAIService] Stream ${requestId} resolved after cancellation - handling gracefully`);
									resolve(); // Still resolve to prevent hanging
								}
							} catch (e) {
								logger.error(`[OpenAIService] Error in safeResolve: ${e}`);
								reject(e);
							}
						};
						
						const safeReject = (error: any) => {
							try {
								// Handle AbortError gracefully
								if (error?.name === 'AbortError' || error?.message?.includes('abort') || error?.code === 'ABORT_ERR' || isCancelled) {
									logger.info(`[OpenAIService] Stream ${requestId} aborted gracefully: ${error?.message || 'cancelled'}`);
									resolve(); // Resolve instead of reject for cancellation
									return;
								}
								reject(error);
							} catch (e) {
								logger.error(`[OpenAIService] Error in safeReject: ${e}`);
								reject(error instanceof Error ? error : new Error(String(error)));
							}
						};
						const s: any = responsesStream;
						const onTextDelta = (event: any) => {
							const outputIndex = typeof event?.output_index === 'number' ? event.output_index : 0;
							const snapshot: string = typeof event?.snapshot === 'string' ? event.snapshot : '';
							let delta = event?.delta || '';
							if (!delta && snapshot) {
								// Compute delta from snapshot diff as a fallback
								delta = snapshot.substring(lastTextSnapshot.length);
							}
							if (delta) {
								const firstDelta = !gotAnyDelta;
								gotAnyDelta = true;
								// Stop heartbeat on first visible text and mark thinking complete
								if (firstDelta) {
									const s0 = this.activeStreams.get(requestId);
									if (s0?.thinkingHeartbeat) {
										clearInterval(s0.thinkingHeartbeat);
										s0.thinkingHeartbeat = undefined;
										this.activeStreams.set(requestId, s0);
									}
									// Delay thinking_complete until Responses reports reasoning completion; no-op here
								}
								fullText += delta;
								
								// INDEX-BASED POSITIONING: Store text at its proper index (EVENT PATH)
								logger.debug(`[GPT-5 POSITIONING DEBUG] Text delta at index ${outputIndex}: "${delta.substring(0, 50)}${delta.length > 50 ? '...' : ''}"`);
								const existingBlock = indexedContent.get(outputIndex);
								if (existingBlock?.type === 'text') {
									// Update existing text block
									existingBlock.content = (existingBlock.content || '') + delta;
								} else {
									// Create new text block
									indexedContent.set(outputIndex, {
										index: outputIndex,
										type: 'text',
										content: delta
									});
								}
								ensureCanonicalBlock(outputIndex, 'text');
								
								textPosition = fullText.length;
								if (snapshot) lastTextSnapshot = snapshot;
								
								// INDEX-BASED POSITIONING: Emit content in proper order (EVENT PATH)
								emitReadyContent();
							}
						};
						const onFuncDelta = (event: any) => {
							const idx = typeof event?.output_index === 'number' ? event.output_index : 0;
							const existent = functionCallNamesByIndex.get(idx);
							const id = existent?.id || toolCallsByIndex.get(idx)?.id || uuidv4();
							const name = existent?.name || toolCallsByIndex.get(idx)?.name || 'unknown_tool';
							const argsDelta = event?.delta || event?.arguments || '';
							const prev = toolCallsByIndex.get(idx);
							const rawArgs = (prev?.rawArgs || '') + argsDelta;
							const assembled: ClaudeToolCall & { rawArgs?: string } = {
								id,
								name,
								input: (() => { try { return JSON.parse(rawArgs || '{}'); } catch { return {}; } })(),
								type: 'tool_use',
								status: 'in_progress',
								partialInputChunk: argsDelta,
								accumulatedInput: rawArgs,
								position: 0, // Will be calculated correctly based on index
								sequence: idx,
								rawArgs,
							};
							toolCallsByIndex.set(idx, assembled);
							
							// INDEX-BASED POSITIONING: Store tool call at its proper index (EVENT PATH)
							logger.debug(`[GPT-5 POSITIONING DEBUG] Tool call delta ${name} at index ${idx}, args: "${argsDelta.substring(0, 100)}${argsDelta.length > 100 ? '...' : ''}"`);
							
							// IMPORTANT: Only update the tool call, don't replace the entire block (preserve any existing data)
							const existingBlock = indexedContent.get(idx);
							if (existingBlock?.type === 'tool_use') {
								// Update existing tool call block
								existingBlock.toolCall = assembled;
							} else {
								// Create new tool call block
								indexedContent.set(idx, {
									index: idx,
									type: 'tool_use',
									toolCall: assembled
								});
							}
							ensureCanonicalBlock(idx, 'tool_use');
							
							// INDEX-BASED POSITIONING: Emit content in proper order (EVENT PATH)
							emitReadyContent();
						};
						const onFuncDone = (event: any) => {
							const idx = typeof event?.output_index === 'number' ? event.output_index : 0;
							const call = toolCallsByIndex.get(idx);
							if (call) {
								const finalized: ClaudeToolCall = {
									...call,
									status: 'ready',
									input: (() => { try { return JSON.parse(call.rawArgs || '{}'); } catch { return {}; } })(),
								};
								
								// INDEX-BASED POSITIONING: Update the tool call in the indexed content (EVENT PATH)
								logger.debug(`[GPT-5 POSITIONING DEBUG] Tool call ${call.name} completed at index ${idx}`);
								const existingBlock = indexedContent.get(idx);
								if (existingBlock?.type === 'tool_use') {
									existingBlock.toolCall = finalized;
								} else {
									indexedContent.set(idx, {
										index: idx,
										type: 'tool_use',
										toolCall: finalized
									});
								}
								
								// NO DIRECT CALLBACKS! Only emit through emitReadyContent
								// INDEX-BASED POSITIONING: Emit content in proper order (EVENT PATH)
								emitReadyContent();
							}
						};
						const onOutputItemAdded = (event: any) => {
							try {
								const item = event?.item;
								if (item?.type === 'function_call') {
									const idx = typeof event?.output_index === 'number' ? event.output_index : 0;
									const id = item?.id || uuidv4();
									const name = item?.name || 'unknown_tool';
									functionCallNamesByIndex.set(idx, { id, name });
									const existing = toolCallsByIndex.get(idx);
									const assembled: ClaudeToolCall & { rawArgs?: string } = {
										id: existing?.id || id,
										name,
										input: existing?.input || {},
										type: 'tool_use',
										status: 'in_progress',
										partialInputChunk: existing?.partialInputChunk || '',
										accumulatedInput: existing?.rawArgs || '',
										position: 0, // Will be calculated correctly based on index
										sequence: idx,
										rawArgs: existing?.rawArgs || '',
									};
									toolCallsByIndex.set(idx, assembled);
									
									// INDEX-BASED POSITIONING: Store tool call at its proper index (EVENT PATH)
									logger.debug(`[GPT-5 POSITIONING DEBUG] Tool call ${name} added at index ${idx}`);
									indexedContent.set(idx, {
										index: idx,
										type: 'tool_use',
										toolCall: assembled
									});
									ensureCanonicalBlock(idx, 'tool_use');
								} else if (item?.type === 'web_search_call') {
									// Synthesize a tool call for OpenAI web search so UI can reflect state
									const idx = typeof event?.output_index === 'number' ? event.output_index : 0;
									const id = item?.id || uuidv4();
									const name = 'openai_web_search';
									webSearchStartTimeByIndex.set(idx, Date.now());
									const assembled: any = {
										id,
										name,
										input: {},
										type: 'tool_use',
										status: 'in_progress',
										// REMOVED: position - canonicalBlocks handles ordering
										sequence: idx,
										startedAt: new Date(),
									};
									toolCallsByIndex.set(idx, assembled);
									// REMOVED: position calculation - canonicalBlocks handles ordering
									indexedContent.set(idx, { index: idx, type: 'tool_use', toolCall: assembled });
									// Emit init/update so UI shows placeholder and footer reflects activity
									onToolCall(assembled); // No position field
									onToolCallUpdate(assembled); // No position field
								}
							} catch { /* noop */ }
						};

						const onOutputItemCompleted = async (event: any) => {
							try {
								const item = event?.item;
								if (item?.type === 'web_search_call') {
									const idx = typeof event?.output_index === 'number' ? event.output_index : 0;
									const existing = toolCallsByIndex.get(idx) as any;
									if (existing) {
										const started = webSearchStartTimeByIndex.get(idx);
										const ended = Date.now();
										const finalized: any = {
											...existing,
											status: 'ready',
											startedAt: started ? new Date(started) : undefined,
											endedAt: new Date(ended),
											durationMs: started ? (ended - started) : undefined,
										};
										// REMOVED: position calculation - canonicalBlocks handles ordering
										indexedContent.set(idx, { index: idx, type: 'tool_use', toolCall: finalized });
										onToolCallUpdate(finalized); // No position field
										onToolCallComplete(finalized); // No position field
										// NEW: persist partial web search results immediately to message.webSearchResults via streaming service
										try {
											const streamingModule = await import('../../streamingService');
											const streamingSvc = (streamingModule as any).default || (streamingModule as any);
											const msgId = (options as any).messageId;
											const chatId = (options as any).chatId;
											if (streamingSvc && msgId && chatId && Array.isArray((item?.results || []))) {
												const results = (item.results || []).map((r: any) => ({
													title: r?.title,
													url: r?.url,
													content: r?.content,
													score: r?.score
												}));
												const batch = { queryUsed: item?.query || '', results, timestamp: new Date().toISOString() };
												try { await (streamingSvc as any).appendWebSearchResults?.(msgId, chatId, batch); } catch (e) { /* noop */ }
											}
										} catch { /* noop */ }
									}
								}
							} catch { /* noop */ }
						};
                        const onContentPartAdded = async (event: any) => {
                            try {
                                const part = event?.part;
                                if (!part) return;
                                if (part.type === 'reasoning') {
                                    reasoningPartCount++;
                                    const text = typeof part.text === 'string' ? part.text : '';
                                    if (text && (options as any).messageId && (options as any).chatId) {
                                        const streamingModule = await import('../../streamingService');
                                        const streamingSvc = (streamingModule as any).default || (streamingModule as any);
                                        if (streamingSvc && typeof streamingSvc['handleThinkingChunk'] === 'function') {
                                            streamingSvc.handleThinkingChunk((options as any).messageId, (options as any).chatId, text, '', reasoningSignature, false);
                                        }
                                    }
                                }
                            } catch { /* noop */ }
                        };
                        const onReasoningDelta = async (event: any) => {
                            reasoningDeltaCount++;
							const sig = event?.signature || event?.id;
							if (sig) reasoningSignature = sig;
							
							// Clear heartbeat when we get actual reasoning data
							const stream = this.activeStreams.get(requestId);
							if (stream?.thinkingHeartbeat) {
								clearInterval(stream.thinkingHeartbeat);
								stream.thinkingHeartbeat = undefined;
								this.activeStreams.set(requestId, stream);
							}
							
							onThinkingProgress({ status: 'thinking_in_progress', progress: 75, signature: reasoningSignature });
                            // Append ONLY real reasoning text if provided by the event (tolerate multiple shapes)
                            try {
                                const textChunk: string = (() => {
                                    if (typeof event?.delta === 'string') return event.delta;
                                    if (typeof event?.text === 'string') return event.text;
                                    const d = event?.delta || event;
                                    // Common SDK shapes
                                    if (typeof d?.reasoning_text === 'string') return d.reasoning_text;
                                    if (Array.isArray(d?.content)) {
                                        // Find any reasoning/text parts
                                        const parts = d.content
                                            .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
                                            .filter(Boolean);
                                        if (parts.length) return parts.join('');
                                    }
                                    if (Array.isArray(d?.reasoning)) {
                                        const parts = d.reasoning
                                            .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
                                            .filter(Boolean);
                                        if (parts.length) return parts.join('');
                                    }
                                    return '';
                                })();
                                if (textChunk && (options as any).messageId && (options as any).chatId) {
                                    const streamingModule = await import('../../streamingService');
                                    const streamingSvc = (streamingModule as any).default || (streamingModule as any);
                                    if (streamingSvc && typeof streamingSvc['handleThinkingChunk'] === 'function') {
                                        streamingSvc.handleThinkingChunk((options as any).messageId, (options as any).chatId, textChunk, '', reasoningSignature, false);
                                    }
                                }
                            } catch { /* noop */ }
						};
						const onReasoningCompleted = (event: any) => {
							if (event?.encrypted_content) encryptedReasoning = event.encrypted_content;
							if (event?.signature) reasoningSignature = event.signature;
							
							// Clean up thinking heartbeat
							const stream = this.activeStreams.get(requestId);
							if (stream?.thinkingHeartbeat) {
								clearInterval(stream.thinkingHeartbeat);
								stream.thinkingHeartbeat = undefined;
								this.activeStreams.set(requestId, stream);
							}
							
							onThinkingProgress({ status: 'thinking_complete', progress: 100, signature: reasoningSignature });
						};
                        const onReasoningSummary = (event: any) => {
                            // Be tolerant to various SDK shapes for summary text
                            reasoningSummary = (
                                event?.text ||
                                event?.summary?.text ||
                                (Array.isArray(event?.content) ? event.content.map((c: any) => c?.text).filter(Boolean).join('\n') : '') ||
                                ''
                            );
							try {
								if (reasoningSummary && typeof onThinkingSummary === 'function') {
									onThinkingSummary(reasoningSummary, false);
								}
							} catch (e) {
								/* noop */
							}
						};
                        const onCompleted = () => {
                            logger.info(`[OpenAIService] Reasoning stats for request ${requestId}: delta=${reasoningDeltaCount}, parts=${reasoningPartCount}, summary=${reasoningSummary ? 'yes' : 'no'}`);
                            
                            // INDEX-BASED POSITIONING: Final emit of any remaining content (EVENT PATH)
                            logger.debug(`[GPT-5 POSITIONING DEBUG] Event stream completed, final content emission`);
                            emitReadyContent();
                            
                            safeResolve();
                        };
						const onErrorEvt = (event: any) => safeReject(new Error(event?.error?.message || 'OpenAI Responses stream error'));
						s.on('response.output_text.delta', onTextDelta);
						s.on('response.function_call_arguments.delta', onFuncDelta);
						s.on('response.function_call_arguments.done', onFuncDone);
						s.on('response.content_part.added', onContentPartAdded);
						s.on('response.output_item.added', onOutputItemAdded);
						s.on('response.output_item.completed', onOutputItemCompleted);
						if (enableReasoning) {
							s.on('response.reasoning.delta', onReasoningDelta);
							s.on('response.reasoning.completed', onReasoningCompleted);
							s.on('response.reasoning.summary', onReasoningSummary);
						}
						// Backup: some SDK/event sources may use 'response.text.delta'
						s.on('response.text.delta', onTextDelta);
						s.on('response.completed', onCompleted);
						s.on('response.error', onErrorEvt);
						// Catch low-level emitter errors (e.g., AbortError) to avoid unhandled rejections
						s.on('error', (err: any) => {
							const msg = (err?.message || '').toString().toLowerCase();
							if (msg.includes('abort') || msg.includes('aborted') || err?.name === 'AbortError') {
								logger.info('[OpenAIService] Stream aborted (graceful)');
								return safeResolve();
							}
							safeReject(err instanceof Error ? err : new Error(String(err)));
						});
						s.on('end', async () => {
							try {
								// Finalize any pending reasoning
								if (enableReasoning) {
									onThinkingProgress({ status: 'thinking_complete', progress: 100 });
								}

								// Emit final onComplete
								// Assemble Claude-style content blocks from indexed content for downstream extraction
								const finalContentBlocks: any[] = Array.from(indexedContent.keys())
									.sort((a, b) => a - b)
									.map((idx) => {
										const blk = indexedContent.get(idx)!;
										if (blk.type === 'text') {
											return { type: 'text', text: blk.content || '' };
										}
										const tc = toolCallsByIndex.get(idx);
										// Ensure minimal required fields
										return tc
											? { type: 'tool_use', id: tc.id, name: tc.name, input: tc.input }
											: { type: 'tool_use', id: `tool-${idx}`, name: 'unknown_tool', input: {} };
									});

								onComplete({
									id: requestId,
									role: 'assistant',
									content: finalContentBlocks,
									stop_reason: 'end',
									// Provide provider stream request id for iteration tracking
									streamProviderRequestId: requestId as any,
								} as any);

								// Attach canonical blocks to streaming service cache for WS renderPlan
								try {
									const streamingModule = await import('../../streamingService');
									const streamingSvc = (streamingModule as any).default || (streamingModule as any);
									const msgId = (options as any).messageId;
									if (msgId && streamingSvc?.activeStreams?.get) {
										const stream: any = streamingSvc.activeStreams.get(msgId);
										if (stream) {
											const existing: any[] = Array.isArray((stream as any).canonicalBlocks) ? (stream as any).canonicalBlocks : [];
											const maxExisting = existing.length > 0 ? Math.max(...existing.map((b: any) => Number(b.index) || 0)) : -1;
											const baseByReq = ((stream as any).indexBaseByRequest || {}) as Record<string, number>;
											const base = typeof baseByReq[requestId] === 'number' ? baseByReq[requestId] : (maxExisting + 1);
											baseByReq[requestId] = base;
											const orderedLocal = Array.from(indexedContent.keys()).sort((a,b)=>a-b).map((idx) => {
												const b = indexedContent.get(idx)!;
												const globalIdx = base + idx;
												if (b.type === 'text') return { index: globalIdx, type: 'text', text: b.content || '' };
												return { index: globalIdx, type: 'tool_use', tool: toolCallsByIndex.get(idx) };
											});
											const mergedByIndex = new Map<number, any>(existing.map((b: any) => [Number(b.index) || 0, b]));
											for (const b of orderedLocal) mergedByIndex.set(Number(b.index) || 0, b);
											(stream as any).canonicalBlocks = Array.from(mergedByIndex.values()).sort((a: any, b: any) => (Number(a.index) || 0) - (Number(b.index) || 0));
											(stream as any).indexBaseByRequest = baseByReq;
											streamingSvc.activeStreams.set(msgId, stream);
										}
									}
								} catch { /* noop */ }
								await __release();
								resolve();
							} catch (streamEndErr) {
								await __release();
								reject(streamEndErr);
							}
						});
						// Debug: surface unexpected events during integration
						s.on('event', (evt: any) => {
							if (evt?.type && !String(evt.type).includes('response.')) {
								logger.debug(`[OpenAIService] Responses stream event: ${evt.type}`);
							}
						});
					});
				} else {
					// Handle async iterator path with robust error handling
					try {
						for await (const event of responsesStream as any) {
							// Check for cancellation in each iteration
							if (isCancelled || abortController.signal.aborted) {
								logger.info(`[OpenAIService] Async iterator stream ${requestId} cancelled gracefully`);
								break;
							}
						const type = event?.type;
						if (type === 'response.output_text.delta' || type === 'response.text.delta') {
							const outputIndex = typeof event?.output_index === 'number' ? event.output_index : 0;
							const snapshot: string = typeof event?.snapshot === 'string' ? event.snapshot : '';
							let delta = event?.delta || '';
							if (!delta && snapshot) {
								delta = snapshot.substring(lastTextSnapshot.length);
							}
							if (delta) {
								fullText += delta;
								
								// INDEX-BASED POSITIONING: Store text at its proper index (ASYNC ITERATOR PATH)
								logger.debug(`[GPT-5 POSITIONING DEBUG] ASYNC: Text delta at index ${outputIndex}: "${delta.substring(0, 50)}${delta.length > 50 ? '...' : ''}"`);
								const existingBlock = indexedContent.get(outputIndex);
								if (existingBlock?.type === 'text') {
									// Update existing text block
									existingBlock.content = (existingBlock.content || '') + delta;
								} else {
									// Create new text block
									indexedContent.set(outputIndex, {
										index: outputIndex,
										type: 'text',
										content: delta
									});
								}
								ensureCanonicalBlock(outputIndex, 'text');
								
								textPosition = fullText.length;
								if (snapshot) lastTextSnapshot = snapshot;
								
								// INDEX-BASED POSITIONING: Emit content in proper order (ASYNC ITERATOR PATH)
								emitReadyContent();
							}
						} else if (type === 'response.function_call_arguments.delta') {
							const idx = typeof event?.output_index === 'number' ? event.output_index : 0;
							const existent = functionCallNamesByIndex.get(idx);
							const id = existent?.id || toolCallsByIndex.get(idx)?.id || uuidv4();
							const name = existent?.name || toolCallsByIndex.get(idx)?.name || 'unknown_tool';
							const argsDelta = event?.delta || event?.arguments || '';
							const prev = toolCallsByIndex.get(idx);
							const rawArgs = (prev?.rawArgs || '') + argsDelta;
							const assembled: ClaudeToolCall & { rawArgs?: string } = {
								id,
								name,
								input: (() => { try { return JSON.parse(rawArgs || '{}'); } catch { return {}; } })(),
								type: 'tool_use',
								status: 'in_progress',
								partialInputChunk: argsDelta,
								accumulatedInput: rawArgs,
								position: 0, // Will be calculated correctly based on index
								sequence: idx,
								rawArgs,
							};
							toolCallsByIndex.set(idx, assembled);
							ensureCanonicalBlock(idx, 'tool_use');

							// INDEX-BASED POSITIONING: Store tool call at its proper index (ASYNC ITERATOR PATH)
							logger.debug(`[GPT-5 POSITIONING DEBUG] ASYNC: Tool call delta ${name} at index ${idx}, args: "${argsDelta.substring(0, 100)}${argsDelta.length > 100 ? '...' : ''}"`);
							
							// IMPORTANT: Only update the tool call, don't replace the entire block (preserve any existing data)
							const existingBlock = indexedContent.get(idx);
							if (existingBlock?.type === 'tool_use') {
								// Update existing tool call block
								existingBlock.toolCall = assembled;
							} else {
								// Create new tool call block
								indexedContent.set(idx, {
									index: idx,
									type: 'tool_use',
									toolCall: assembled
								});
							}
							
							// INDEX-BASED POSITIONING: Emit content in proper order (ASYNC ITERATOR PATH)
							emitReadyContent();
						} else if (type === 'response.function_call_arguments.done') {
							const idx = typeof event?.output_index === 'number' ? event.output_index : 0;
							const call = toolCallsByIndex.get(idx);
							if (call) {
								const finalized: ClaudeToolCall = {
									...call,
									status: 'ready',
									input: (() => { try { return JSON.parse(call.rawArgs || '{}'); } catch { return {}; } })(),
								};

								// INDEX-BASED POSITIONING: Update the tool call in the indexed content (ASYNC ITERATOR PATH)
								logger.debug(`[GPT-5 POSITIONING DEBUG] ASYNC: Tool call ${call.name} completed at index ${idx}`);
								const existingBlock = indexedContent.get(idx);
								if (existingBlock?.type === 'tool_use') {
									existingBlock.toolCall = finalized;
								} else {
									indexedContent.set(idx, {
										index: idx,
										type: 'tool_use',
										toolCall: finalized
									});
								}
								
								// NO DIRECT CALLBACKS! Only emit through emitReadyContent
								// INDEX-BASED POSITIONING: Emit content in proper order (ASYNC ITERATOR PATH)
								emitReadyContent();
							}
						} else if (type === 'response.output_item.added') {
							try {
								const item = event?.item;
								if (item?.type === 'function_call') {
									const idx = typeof event?.output_index === 'number' ? event.output_index : 0;
									const id = item?.id || uuidv4();
									const name = item?.name || 'unknown_tool';
									functionCallNamesByIndex.set(idx, { id, name });
									const existing = toolCallsByIndex.get(idx);
									const assembled: ClaudeToolCall & { rawArgs?: string } = {
										id: existing?.id || id,
										name,
										input: existing?.input || {},
										type: 'tool_use',
										status: 'in_progress',
										partialInputChunk: existing?.partialInputChunk || '',
										accumulatedInput: existing?.rawArgs || '',
										position: 0, // Will be calculated correctly based on index
										sequence: idx,
										rawArgs: existing?.rawArgs || '',
									};
									toolCallsByIndex.set(idx, assembled);
									ensureCanonicalBlock(idx, 'tool_use');
								}
							} catch { /* noop */ }
                    } else if (type === 'response.reasoning.delta') {
                            const sig = event?.signature || event?.id;
                            if (sig) reasoningSignature = sig;
                            onThinkingProgress({ status: 'thinking_in_progress', progress: 50, signature: reasoningSignature });
                            // Append ONLY real reasoning text if provided by the event
                            try {
                                const textChunk: string = typeof (event as any)?.delta === 'string'
                                    ? (event as any).delta
                                    : (typeof (event as any)?.text === 'string' ? (event as any).text : '');
                                if (textChunk && (options as any).messageId && (options as any).chatId) {
                                    const streamingModule = await import('../../streamingService');
                                    const streamingSvc = (streamingModule as any).default || (streamingModule as any);
                                    if (streamingSvc && typeof streamingSvc['handleThinkingChunk'] === 'function') {
                                        streamingSvc.handleThinkingChunk((options as any).messageId, (options as any).chatId, textChunk, '', reasoningSignature, false);
                                    }
                                }
                            } catch { /* noop */ }
						} else if (type === 'response.reasoning.completed') {
							if (event?.encrypted_content) encryptedReasoning = event.encrypted_content;
							if (event?.signature) reasoningSignature = event.signature;
						} else if (type === 'response.reasoning.summary') {
							reasoningSummary = event?.text;
							try {
								if (reasoningSummary && typeof onThinkingSummary === 'function') {
									onThinkingSummary(reasoningSummary, !!encryptedReasoning);
								}
							} catch (e) {
								/* noop */
							}
                        } else if (type === 'response.content_part.added') {
                            try {
                                const part = event?.part;
                                if (part?.type === 'reasoning') {
                                    onThinkingProgress({ status: 'thinking_in_progress', progress: 50 });
                                    const text = typeof part.text === 'string' ? part.text : '';
                                    if (text && (options as any).messageId && (options as any).chatId) {
                                        const streamingModule = await import('../../streamingService');
                                        const streamingSvc = (streamingModule as any).default || (streamingModule as any);
                                        if (streamingSvc && typeof streamingSvc['handleThinkingChunk'] === 'function') {
                                            streamingSvc.handleThinkingChunk((options as any).messageId, (options as any).chatId, text, '', reasoningSignature, false);
                                        }
                                    }
                                }
                            } catch { /* noop */ }
						} else if (type === 'response.error') {
							throw new Error(event?.error?.message || 'OpenAI Responses stream error');
						} else if (type === 'response.completed') {
							// INDEX-BASED POSITIONING: Final emit of any remaining content (ASYNC ITERATOR PATH)
							logger.debug(`[GPT-5 POSITIONING DEBUG] ASYNC: Stream completed, final content emission`);
							emitReadyContent();
							break;
						}
					}
					} catch (iteratorError: any) {
						// INDEX-BASED POSITIONING: Final emit of remaining content on error (ASYNC ITERATOR PATH)
						logger.debug(`[GPT-5 POSITIONING DEBUG] ASYNC: Stream error, final content emission`);
						emitReadyContent();
						
						// Handle async iterator errors gracefully
						if (iteratorError?.name === 'AbortError' || iteratorError?.message?.includes('abort') || iteratorError?.code === 'ABORT_ERR' || isCancelled) {
							logger.info(`[OpenAIService] Async iterator stream ${requestId} aborted gracefully: ${iteratorError?.message || 'cancelled'}`);
						} else {
							logger.error(`[OpenAIService] Async iterator stream ${requestId} error: ${iteratorError?.message || iteratorError}`);
							throw iteratorError;
						}
					}
					// Also listen for generic stream error from async iterator with safe handling
					if ((responsesStream as any)?.on) {
						(responsesStream as any).on('error', (err: any) => {
							if (err?.name === 'AbortError' || err?.message?.includes('abort') || err?.code === 'ABORT_ERR' || isCancelled) {
								logger.info(`[OpenAIService] Async iterator stream ${requestId} error event aborted gracefully: ${err?.message || 'cancelled'}`);
								return; // Don't throw for abort errors
							}
							throw (err instanceof Error ? err : new Error(String(err?.message || err)));
						});
					}
				}
				// Persist final reasoning state via progress callback
				if (options.enableExtendedThinking) {
					onThinkingProgress({ status: 'thinking_complete', progress: 100, signature: reasoningSignature, totalChars: fullText.length, error: undefined });
				}
				try {
					if (reasoningSummary && typeof onThinkingSummary === 'function') {
						onThinkingSummary(reasoningSummary, !!encryptedReasoning);
					}
				} catch (e) {
					/* noop */
				}
				// Attach encrypted reasoning to message model via streamingService if available
				try {
					if (encryptedReasoning && options.messageId) {
						const streamingModule = await import('../../streamingService');
						const streamingSvc = (streamingModule as any).default || (streamingModule as any);
						if (streamingSvc && typeof streamingSvc['setThinkingSignature'] === 'function') {
							streamingSvc.setThinkingSignature(options.messageId, reasoningSignature || '');
						}
						// Save encrypted state for UI/context
						try {
							const modelsModule = await import('../../../models/message.model');
							const MessageModel = (modelsModule as any).Message || (modelsModule as any).default || modelsModule;
							if (MessageModel && typeof MessageModel.update === 'function') {
								await MessageModel.update({ hasEncryptedThinking: true, encryptedThinking: encryptedReasoning, thinkingSignature: reasoningSignature }, { where: { id: options.messageId } });
							}
						} catch (e) {
							logger.debug('[OpenAIService] message update for encrypted reasoning skipped');
						}
					}
				} catch (e) {
					logger.debug('[OpenAIService] streamingService reasoning signature save skipped');
				}
			} else {
				// Chat Completions streaming for non-GPT-5 models
				// NOTE: This path uses immediate emission because non-GPT-5 models stream content
				// in order and don't have the positioning issues that GPT-5 has.
				const stream = await this.circuitBreaker.execute(async () => {
					try {
						const maxOut = (params as any).max_completion_tokens ?? params.max_tokens;
						const body: any = {
							model,
							messages: openaiMessages as any,
							stream: true,
							tools: openaiTools as any,
							tool_choice: openaiTools && openaiTools.length > 0 ? 'auto' : undefined,
						};
						if (typeof maxOut === 'number') body.max_tokens = maxOut;
						if (typeof params.temperature === 'number') body.temperature = params.temperature;
						if ((params as any).response_format) body.response_format = (params as any).response_format;
						return await this.client.chat.completions.create(body, { signal: abortController.signal });
					} catch (chatError: any) {
						// Handle Chat Completions creation errors (including AbortError)
						if (chatError.name === 'AbortError' || chatError.message?.includes('abort') || chatError.code === 'ABORT_ERR') {
							logger.info(`[OpenAIService] Chat completions stream ${requestId} creation aborted gracefully: ${chatError.message}`);
							isCancelled = true;
							throw new Error('REQUEST_CANCELLED');
						}
						throw chatError;
					}
				});

				try {
					for await (const chunk of stream as any) {
						// Check for cancellation in each iteration
						if (isCancelled || abortController.signal.aborted) {
							logger.info(`[OpenAIService] Chat completions stream ${requestId} cancelled gracefully`);
							break;
						}
					const choice = chunk?.choices?.[0];
					if (!choice) continue;
					const delta = choice.delta || {};

					if (typeof delta.content === 'string' && delta.content.length > 0) {
						fullText += delta.content;
						onChunk(delta.content, null, false, textPosition, requestId);
						textPosition = fullText.length;
					}

					const tc = delta.tool_calls;
					if (Array.isArray(tc)) {
						for (const t of tc) {
							const idx = typeof t.index === 'number' ? t.index : 0;
							const id = t.id || toolCallsByIndex.get(idx)?.id || uuidv4();
							const name = t.function?.name || toolCallsByIndex.get(idx)?.name || 'unknown_tool';
							const argsDelta = t.function?.arguments || '';
							const prev = toolCallsByIndex.get(idx);
							const rawArgs = (prev?.rawArgs || '') + argsDelta;
							const assembled: ClaudeToolCall & { rawArgs?: string } = {
								id,
								name,
								input: (() => { try { return JSON.parse(rawArgs || '{}'); } catch { return {}; } })(),
								type: 'tool_use',
								status: 'in_progress',
								partialInputChunk: argsDelta,
								accumulatedInput: rawArgs,
								position: textPosition,
								sequence: idx,
								rawArgs,
							};
							toolCallsByIndex.set(idx, assembled);
							onToolCallUpdate(assembled);
						}
					}
				}
				} catch (streamIteratorError: any) {
					// Handle Chat Completions iterator errors gracefully
					if (streamIteratorError?.name === 'AbortError' || streamIteratorError?.message?.includes('abort') || streamIteratorError?.code === 'ABORT_ERR' || isCancelled) {
						logger.info(`[OpenAIService] Chat completions stream ${requestId} iterator aborted gracefully: ${streamIteratorError?.message || 'cancelled'}`);
					} else {
						logger.error(`[OpenAIService] Chat completions stream ${requestId} iterator error: ${streamIteratorError?.message || streamIteratorError}`);
						throw streamIteratorError;
					}
				}
			}

			// Finalize any remaining tool calls in indexed content
			for (const [idx, call] of toolCallsByIndex.entries()) {
				const finalized: ClaudeToolCall = {
					...call,
					status: 'ready',
					input: (() => { try { return JSON.parse(call.rawArgs || '{}'); } catch { return {}; } })(),
				};
				// Update in indexed content, don't emit directly
				const existingBlock = indexedContent.get(idx);
				if (existingBlock?.type === 'tool_use') {
					existingBlock.toolCall = finalized;
				}
			}
			// Final emission of any remaining content
			emitReadyContent();

			// Build Claude-like response content
			const content: ContentBlock[] = [];
			if (fullText.trim()) {
				content.push({ type: 'text', text: fullText });
			}
			for (const call of toolCallsByIndex.values()) {
				content.push({
					type: 'tool_use',
					id: call.id,
					name: call.name,
					input: (() => { try { return JSON.parse(call.rawArgs || '{}'); } catch { return {}; } })(),
					status: 'complete',
				});
			}
			// Encrypted reasoning content from Responses path (scoped variables defined above only in GPT-5 branch)
			// We defensively check on (content as any).reasoningData attached via closures is not reliable; instead, we'll attach via locals only.

			const finalResponse: ClaudeResponse = {
				id: uuidv4(),
				content,
				model: params.model || process.env.OPENAI_MODEL || 'gpt-5',
				role: 'assistant',
				type: 'message',
				usage: { input_tokens: 0, output_tokens: 0 },
				// Provide provider stream request id for iteration tracking
				streamProviderRequestId: requestId as any,
			} as any;

			// Clean up thinking heartbeat on completion
			const stream = this.activeStreams.get(requestId);
			if (stream?.thinkingHeartbeat) {
				clearInterval(stream.thinkingHeartbeat);
				stream.thinkingHeartbeat = undefined;
				this.activeStreams.set(requestId, stream);
			}

			if (options.enableExtendedThinking) {
				onThinkingProgress({ status: 'thinking_complete', progress: 100 });
			}

			logger.info(`[OpenAIService] Stream completed (model=${finalResponse.model}, requestId=${requestId})`);
			onComplete(finalResponse);
			return finalResponse;
		} catch (err: any) {
			// Clean up thinking heartbeat on error
			const stream = this.activeStreams.get(requestId);
			if (stream?.thinkingHeartbeat) {
				clearInterval(stream.thinkingHeartbeat);
				stream.thinkingHeartbeat = undefined;
				this.activeStreams.set(requestId, stream);
			}
			
			// Handle AbortError gracefully - don't propagate as error
			if (err?.name === 'AbortError' || err?.message?.includes('abort') || err?.code === 'ABORT_ERR' || err?.message === 'REQUEST_CANCELLED' || isCancelled) {
				logger.info(`[OpenAIService] Stream ${requestId} cancelled gracefully: ${err?.message || 'cancelled'}`);
				// Call onComplete instead of onError for cancellation
				const finalResponse: ClaudeResponse = {
					id: uuidv4(),
					content: fullText ? [{ type: 'text', text: fullText }] : [],
					model: params.model || process.env.OPENAI_MODEL || 'gpt-5',
					role: 'assistant',
					type: 'message',
					usage: { input_tokens: 0, output_tokens: 0 },
					// Provide provider stream request id for iteration tracking
					streamProviderRequestId: requestId as any,
				} as any;
				onComplete(finalResponse);
				return finalResponse;
			}
			
			onError(err);
			throw err;
		} finally {
			// Clean up abort listener
			try {
				abortController.signal.removeEventListener('abort', abortListener);
			} catch (e) {
				// Ignore cleanup errors
			}
			
			// Clean up from activeStreams
			this.activeStreams.delete(requestId);
			
			// Clean up messageId mapping
			try {
				const messageId = (options as any).messageId;
				if (messageId) {
					this.messageIdToRequestId.delete(messageId);
				}
			} catch (e) {
				// Ignore cleanup errors
			}
		}
	}
}

export const openaiService = new OpenAIService();


