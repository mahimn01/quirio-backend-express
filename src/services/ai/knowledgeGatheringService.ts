/**
 * @file knowledgeGatheringService.ts
 * Optimized knowledge gathering service for Liora's advanced RAG capabilities
 * Designed for Claude 3.7 Sonnet with extended thinking and parallel tool calls
 */

import logger from '../../lib/logger';
import { v4 as uuidv4 } from 'uuid';
import { Message as MessageModel } from '../../models/message.model';
import { KnowledgeSource, MessageStatus } from '../../models/message.model';
import { getKnowledgeTools } from './tools/definitions';
import { convertAttachmentsToClaudeFormat } from './utils/attachmentHandler';
import { formatMessagesWithAttachments } from './formatters/messageFormatter';
import websocketService from '../websocketService';
import streamingService from '../streamingService';
import { claudeService } from './claudeService';
import { ClientDetails } from '../client/types';
import { IntentClassification } from './intentClassificationService';
import handleToolCalls from './tools/handlers'; // Import the central tool handler
import { ToolResult } from './types'; // Import ToolResult if not already present

// Import types
import {
	MessageAttachment,
	ChatCompletionMessageParam,
	StreamingOptions,
	ClaudeToolCall,
	ThinkingProgress,
} from './types';

// Knowledge gathering phase definitions with optimized prompts for parallel tool execution
const KNOWLEDGE_GATHERING_PHASES = [
	{
		name: 'Initial Knowledge Exploration',
		description:
			'Broad exploration of key knowledge areas related to the query',
		// Updated prompt to encourage parallel tool calls
		prompt: `You are an expert real estate knowledge gathering system operating in the Initial Exploration phase.

Your task is to IDENTIFY and GATHER ESSENTIAL BASELINE INFORMATION needed to understand the user's query context.
USE ONLY THE AVAILABLE KNOWLEDGE TOOLS TO GATHER INFORMATION - DO NOT GENERATE A RESPONSE YET.

USER QUERY: "{query}"
INTENT: {intent}
TRANSACTION STAGE: {stage}
CLIENT CONTEXT: {clientContext}

KNOWLEDGE GATHERING INSTRUCTIONS:
1. Identify 3-5 CORE KNOWLEDGE AREAS crucial for addressing this query.
2. For each area, formulate a PRECISE question suitable for the 'query' parameter of the 'retrieve_real_estate_knowledge' tool.
3. **CRITICAL: In this single response, you MUST generate AT LEAST 3 distinct tool calls simultaneously using 'retrieve_real_estate_knowledge' to cover these core areas. Generate all required tool calls NOW.**
4. Focus on FACTUAL INFORMATION relevant to the query's core subject (e.g., market basics, property type definitions, key location stats).
5. Use appropriate parameters like 'documentType' or 'location' if clearly specified or implied in the user query or context.
6. For each tool call, ensure the 'query' parameter contains a specific question. DO NOT call the tool without a specific 'query'.

RECOMMENDED PARALLEL TOOL CALL STRUCTURE:
- Tool 1: Focus on market overview/context
- Tool 2: Focus on specific property details/requirements
- Tool 3: Focus on relevant regulations/requirements
- Tool 4: Focus on financial/investment aspects (if applicable)
- Tool 5: Focus on local area information (if location is specified)

FORMAT YOUR FINDINGS WITH CLEAR HEADERS and STRUCTURE for easy synthesis in later phases.
DO NOT provide opinions, advice, or conclusions - focus ONLY on requesting factual information via tool calls.`,
		maxTools: 5, // Allows up to 5 parallel calls
		maxTokens: 8000,
		temperature: 0.2,
		enableExtendedThinking: false,
	},
	{
		name: 'Deep Knowledge Exploration',
		description:
			'In-depth research based on initial findings to fill knowledge gaps',
		// Updated prompt for parallel tool calls with extended thinking
		prompt: `You are an expert real estate knowledge gathering system operating in the Deep Knowledge Exploration phase.

Your task is to CONDUCT TARGETED, IN-DEPTH RESEARCH based on initial findings to build a comprehensive knowledge base.
USE KNOWLEDGE TOOLS STRATEGICALLY to gather detailed, specific information addressing gaps identified from the initial exploration.

USER QUERY: "{query}"
INTENT: {intent}
TRANSACTION STAGE: {stage}
CLIENT CONTEXT: {clientContext}

INITIAL KNOWLEDGE GATHERED:
{initialKnowledge}

TARGETED RESEARCH QUERIES (Examples - Adapt or create better ones based on actual gaps):
{targetedQueries}

RECOMMENDED DOCUMENT TYPES FOR THIS INTENT:
{documentTypes}

DEEP KNOWLEDGE GATHERING INSTRUCTIONS:
1. **Analyze the INITIAL KNOWLEDGE GATHERED and IDENTIFY specific knowledge gaps** or areas needing more detail relative to the USER QUERY.
2. Based on these gaps, **formulate 5-8 precise, targeted questions.** These questions will be used as the 'query' parameter in your tool calls.
3. **CRITICAL REQUIREMENT: In this single response, you MUST generate MULTIPLE (aim for 5-8) distinct tool calls simultaneously using 'retrieve_real_estate_knowledge'. Each tool call MUST address a specific identified knowledge gap.**
4. **For EVERY tool call, provide a specific, targeted question in the 'query' parameter.** DO NOT make calls with a missing or generic 'query'.
5. **Vary your tool call parameters** strategically for each call to gather diverse information:
    - Use DIFFERENT relevant 'documentType' values (e.g., 'market_report', 'legal', 'listing').
    - Adjust 'precisenessLevel' ('high' for specific facts, 'medium'/'low' for context).
    - Include specific 'location' or 'propertyParameters' when relevant to the gap being addressed.
    - Use 'topicFilters' or 'keywordFilters' for fine-grained searching if applicable.
6. Focus on gathering SPECIFIC DATA POINTS, REQUIREMENTS, TRENDS, or COMPARATIVE DATA needed to fully answer the original user query.
7. Structure the gathered information clearly, noting the source implicitly via the tool call results.

PARALLEL KNOWLEDGE GATHERING STRATEGY:
- Make all tool calls in parallel within this SINGLE response
- Do not wait for the results of one tool call before deciding to make another
- Ensure each tool call targets a different knowledge gap or information need
- Distribute your tool calls across different aspects of the query

**DO NOT summarize or provide conclusions yet.** Your SOLE TASK in this turn is to request the detailed information needed by generating multiple, specific tool calls. Ensure all calls are generated NOW in this response.`,
		maxTools: 8, // Allows up to 8 parallel calls
		maxTokens: 16000,
		temperature: 0.4, // Slightly increased temperature to encourage diverse calls
		enableExtendedThinking: true,
		thinkingBudget: 16000,
	},
	{
		name: 'Knowledge Synthesis and Integration',
		description:
			'Organizing and synthesizing gathered information into a coherent knowledge base',
		// Updated prompt with extended thinking for synthesis
		prompt: `You are an expert real estate knowledge system operating in the Knowledge Synthesis phase.

Your task is to ORGANIZE and SYNTHESIZE all gathered information from previous phases into a structured, comprehensive knowledge base.
This phase is CRITICAL - your synthesis will directly inform the final response to the user.

USER QUERY: "{query}"
INTENT: {intent}
TRANSACTION STAGE: {stage}
CLIENT CONTEXT: {clientContext}

ALL KNOWLEDGE GATHERED:
{allKnowledge}

SYNTHESIS INSTRUCTIONS:
1. Review ALL KNOWLEDGE GATHERED meticulously.
2. CREATE A STRUCTURED KNOWLEDGE BASE organizing the information logically (e.g., by topic, relevance to query).
3. IDENTIFY and HIGHLIGHT KEY INSIGHTS, facts, and data points that directly address the user's query.
4. INTEGRATE information from different sources/tool calls to form a cohesive understanding. Connect related points.
5. IDENTIFY and NOTE any contradictions, uncertainties, or gaps remaining in the gathered information.
6. Ensure all significant facts implicitly reference their origin (based on the structure of {allKnowledge}). Use [Source: Tool Result - Specific Topic/Document Type] format where helpful for clarity ONLY if the raw data doesn't make it obvious.
7. PRIORITIZE information most relevant to the user's specific situation and query.
8. **DO NOT MAKE ADDITIONAL TOOL CALLS unless a critical piece of information, absolutely essential for answering the core query, is clearly missing from {allKnowledge}. If you must make a call, limit it to 1-2 highly targeted requests.**
9. Create a concise EXECUTIVE SUMMARY (200-300 words) of the most critical findings and insights.

EXTENDED THINKING APPROACH FOR SYNTHESIS:
- Take time to deeply analyze the complex relationships between different pieces of information
- Consider how various data points may complement or contradict each other
- Identify patterns and trends across multiple sources
- Evaluate the reliability and relevance of each piece of information
- Connect insights from different domains (e.g., market data with financial implications)
- Structure your thinking to build a coherent "big picture" from diverse information sources

FORMAT YOUR SYNTHESIS CLEARLY (example sections):
- EXECUTIVE SUMMARY: Key findings.
- DETAILED KNOWLEDGE: Organized by topic (e.g., Market Conditions, Property Specifics, Financial Aspects, Legal Considerations).
- KEY DATA POINTS: Bulleted list of important numbers/stats.
- UNCERTAINTIES/GAPS: Note any remaining issues.

Your output should be a well-structured body of synthesized text, ready to be used for generating the final response. Do not add conversational filler.`,
		maxTools: 2, // Limit tool calls in synthesis phase
		maxTokens: 32000, // Allow large context for synthesis
		temperature: 0.5,
		enableExtendedThinking: true,
		thinkingBudget: 24000,
	},
];

/**
 * Enhanced knowledge gathering service with improved multi-phase knowledge collection
 * and deep integration with Claude 3.7's extended thinking capabilities and parallel tool execution
 */
export class knowledgeGatheringService {
	private knowledgeTools: any[];
	private claudeContextLimit: number = 100000; // Character limit for Claude context

	constructor() {
		this.knowledgeTools = getKnowledgeTools();
		logger.info('Enhanced Knowledge Gathering Service initialized');
	}

	/**
	 * Execute the enhanced knowledge gathering process with multiple phases
	 * and extended thinking integration, optimized for parallel tool execution
	 *
	 * @param userQuery The user's query text
	 * @param intentData Intent classification information
	 * @param attachments Optional message attachments for context
	 * @param chatId The current chat ID
	 * @param threadId The current thread ID
	 * @param messageId The current message ID
	 * @param clientDetails Optional client profile information
	 * @returns The gathered knowledge, sources, and tool results
	 */
	async gatherKnowledgeForQuery(
		userQuery: string,
		intentData: IntentClassification,
		attachments: MessageAttachment[] = [],
		chatId: string,
		threadId: string,
		messageId: string,
		clientDetails?: ClientDetails | null,
	): Promise<{
		gatheredKnowledge: string;
		knowledgeSources: KnowledgeSource[];
		toolResults: ToolResult[]; // Use ToolResult type here
		knowledgeSummary: string;
	}> {
		const requestId = uuidv4().substring(0, 8);
		const startTime = Date.now();
		logger.info(
			`[${requestId}] Starting enhanced knowledge gathering for query: "${userQuery.substring(0, 50)}..."`,
		);

		try {
			// Initialize knowledge tracking
			let accumulatedKnowledgeText = ''; // Stores text output from LLM phases
			let allKnowledgeSources: KnowledgeSource[] = []; // Stores structured sources
			let allToolResults: ToolResult[] = []; // Stores raw tool results for potential re-prompting (if looping added later)
			let knowledgeSummary = ''; // Final summary from synthesis phase

			// Initialize phase state tracking
			const phaseState = {
				phaseHistory: [] as string[],
				phaseStartTime: Date.now(),
				totalKnowledgeChars: 0,
				phaseCompletionStatus: {} as Record<string, boolean>,
				phaseTimeouts: {} as Record<string, NodeJS.Timeout>,
				cancelledPhases: new Set<string>(),
				extractedEntities: new Set<string>(),
				extractedConcepts: new Set<string>(),
				extractedQuestions: new Set<string>(),
				topicPriorities: new Map<string, number>(),
				// New tracking for parallel tool calls
				parallelToolCalls: {
					initialPhase: 0,
					deepPhase: 0,
					synthesisPhase: 0,
				},
			};

			// Initialize knowledge gathering metrics
			await this.updateKnowledgeProgress(
				messageId,
				0,
				'Starting knowledge gathering',
			);

			// Try to resume from previous gathering if available
			let startPhaseIndex = 0;
			const recoveryInfo = await this.attemptRecovery(messageId);

			if (recoveryInfo.canRecover) {
				startPhaseIndex = recoveryInfo.phaseIndex;
				accumulatedKnowledgeText = recoveryInfo.knowledge; // Recover raw text
				allKnowledgeSources = recoveryInfo.sources; // Recover structured sources
				// We might lose toolResults on recovery unless explicitly saved/recovered
				logger.info(
					`[${requestId}] Recovered from previous knowledge gathering at phase ${startPhaseIndex + 1} with ${accumulatedKnowledgeText.length} chars of knowledge text`,
				);
			}

			// Format client context for knowledge gathering
			const clientContextStr = this.formatClientContext(clientDetails);

			// Process each knowledge gathering phase sequentially
			for (
				let phaseIndex = startPhaseIndex;
				phaseIndex < KNOWLEDGE_GATHERING_PHASES.length;
				phaseIndex++
			) {
				const phase = KNOWLEDGE_GATHERING_PHASES[phaseIndex];
				const currentPhaseStartTime = Date.now(); // Track start time for this specific phase

				// Skip if phase was already completed in a previous run
				if (phaseState.phaseCompletionStatus[phase.name]) {
					logger.info(
						`[${requestId}] Skipping already completed phase ${phase.name}`,
					);
					continue;
				}

				// Set up phase execution
				phaseState.phaseStartTime = currentPhaseStartTime; // Use current phase start time for heartbeat
				// Setup phase heartbeat monitoring
				this.setupPhaseHeartbeat(
					phase.name,
					phaseState,
					messageId,
					requestId,
					phaseIndex
				);

				// Update message with current phase progress
				const phaseProgress = Math.floor(
					(phaseIndex / KNOWLEDGE_GATHERING_PHASES.length) * 100,
				);
				await this.updateKnowledgeProgress(
					messageId,
					phaseProgress,
					`Starting: ${phase.name}`,
				);
				await this.updateMessageStatus(
					messageId,
					chatId,
					this.getPhaseStatus(phaseIndex),
				);

				logger.info(
					`[${requestId}] Starting knowledge gathering phase: ${phase.name} (${phaseIndex + 1}/${KNOWLEDGE_GATHERING_PHASES.length})`,
				);
 
				// Prepare prompt with dynamic replacements
				let phasePrompt = phase.prompt
					.replace('{query}', userQuery)
					.replace('{intent}', intentData.primaryIntent)
					.replace(
						'{stage}',
						intentData.transactionStage || 'not_applicable',
					)
					.replace('{clientContext}', clientContextStr);

				// Add dynamic content based on phase
				if (phase.name === 'Deep Knowledge Exploration') {
					const initialKnowledgeForPrompt = this.truncateForPrompt(
						accumulatedKnowledgeText,
						4000,
					);
					phasePrompt = phasePrompt.replace(
						'{initialKnowledge}',
						initialKnowledgeForPrompt ||
							'No initial knowledge gathered yet.',
					);

					const targetedQueries = this.generateTargetedQueries(
						userQuery,
						initialKnowledgeForPrompt,
						intentData,
					);
					phasePrompt = phasePrompt.replace(
						'{targetedQueries}',
						targetedQueries
							.map((q, i) => `${i + 1}. "${q}"`)
							.join('\n') || 'No specific queries generated.',
					);

					const documentTypes = this.getDocumentTypesByIntent(
						intentData.primaryIntent,
					);
					phasePrompt = phasePrompt.replace(
						'{documentTypes}',
						documentTypes.map((type) => `- ${type}`).join('\n') ||
							'No recommended types.',
					);
				} else if (
					phase.name === 'Knowledge Synthesis and Integration'
				) {
					phasePrompt = phasePrompt.replace(
						'{allKnowledge}',
						this.truncateForPrompt(
							accumulatedKnowledgeText,
							12000,
						) || // Increase context for synthesis
							'No knowledge gathered in previous phases.',
					);
				}

				// Prepare system message for this phase
				// Refined system messages with clear instructions for each phase
				let phaseSystemMessage = `You are in the ${phase.name} knowledge gathering phase.`;
				
				if (phase.name === 'Initial Knowledge Exploration') {
					phaseSystemMessage = `You are in the Initial Knowledge Exploration phase. Your task is to generate MULTIPLE tool calls in parallel to gather baseline information for the user query: "${userQuery}". 

IMPORTANT INSTRUCTION: Generate AT LEAST 3-5 tool calls simultaneously in a SINGLE response. Do not wait for results from one call before making others. Distribute your tool calls to cover different aspects of the query.

Follow the detailed instructions in the user message. Do NOT answer the query directly. Focus ONLY on generating the required parallel tool calls.`;
				}
				else if (phase.name === 'Deep Knowledge Exploration') {
					phaseSystemMessage = `You are in the Deep Knowledge Exploration phase. Your task is to identify knowledge gaps based on the INITIAL KNOWLEDGE provided, and generate MULTIPLE specific tool calls in parallel to fill ONLY those gaps.

IMPORTANT INSTRUCTION: Generate 5-8 tool calls simultaneously in a SINGLE response. Each tool call should address a different knowledge gap. Do not wait for results between calls.

Follow the instructions in the user message precisely. Do NOT attempt to answer the user's query directly. Focus SOLELY on generating the required parallel tool calls.`;
				}
				else if (phase.name === 'Knowledge Synthesis and Integration') {
					phaseSystemMessage = `You are in the Knowledge Synthesis and Integration phase. Your task is to synthesize the provided knowledge into a structured knowledge base according to the instructions in the user message.

IMPORTANT: Use extended thinking to deeply analyze relationships between information pieces, identify patterns across sources, and build a coherent "big picture".

Avoid making tool calls unless absolutely critical information is missing. Your output should be the synthesized text ONLY.`;
				}

				// Add parallel tool use instruction for relevant phases
				if (phase.name !== 'Knowledge Synthesis and Integration') {
					phaseSystemMessage += `\n\n# PARALLEL TOOL USE INSTRUCTIONS
When using the 'retrieve_real_estate_knowledge' tool:
1. Generate MULTIPLE tool calls in a SINGLE response
2. Make each call specific and targeted to different aspects of the information need
3. Vary parameters between calls (documentType, precisenessLevel, etc.)
4. Do NOT wait for the result of one call before making others
5. Aim for comprehensive coverage through parallel, specialized calls`;
				}

				// Prepare messages for Claude
				const phaseMessages = [
					{
						role: 'user', // Put the detailed prompt in the user message
						content: phasePrompt,
					},
				];

				// Process attachments for context (handled by formatMessagesWithAttachments)
				let attachmentBlocks: any[] = [];
				if (attachments && attachments.length > 0) {
					try {
						attachmentBlocks =
							await convertAttachmentsToClaudeFormat(attachments);
					} catch (error) {
						logger.error(
							`[${requestId}] Error processing attachments for phase ${phase.name}:`,
							error,
						);
					}
				}

				// Format messages with attachments if any
				const claudeMessages = formatMessagesWithAttachments(
					phaseMessages as ChatCompletionMessageParam[],
					attachmentBlocks,
				);

				// Convert knowledge tools to Claude format
				const claudeTools = claudeService.convertToolsToClaudeFormat(
					this.knowledgeTools,
					'knowledge', // Specify tool type if your definition includes it
				);

				// Prepare API parameters
				const apiParams: any = {
					model:
						process.env.CLAUDE_MODEL ||
						'claude-3-7-sonnet-20250219',
					max_tokens: phase.maxTokens,
					messages: claudeMessages, // Use the formatted messages
					system: phaseSystemMessage, // Use the specific system message
					temperature: phase.temperature,
					tools: claudeTools.length > 0 ? claudeTools : undefined,
				};

				// Enable extended thinking if needed
				if (phase.enableExtendedThinking && phase.thinkingBudget) {
					apiParams.thinking = {
						type: 'enabled',
						budget_tokens: phase.thinkingBudget,
					};
					logger.info(
						`[${requestId}] Enabling extended thinking for ${phase.name} with budget ${phase.thinkingBudget} tokens`,
					);
				}

				// Track knowledge and tool results for this specific phase run
				let phaseGeneratedText = '';
				let phaseToolCallsRequested: ClaudeToolCall[] = [];
				let phaseToolResultsExecuted: ToolResult[] = []; // Store results from handleToolCalls

				// Enhanced streaming options for this phase with parallel tool support
				const enhancedStreamingOptions: StreamingOptions = {
					// Use existing messageId
					messageId,
					enableExtendedThinking: phase.enableExtendedThinking,
					thinkingBudget: phase.thinkingBudget,

					onStart: () => {
						logger.info(
							`[${requestId}] Claude API call started for phase: ${phase.name}`,
						);
						this.updateMessageStatus(
							messageId,
							chatId,
							this.getPhaseStatus(phaseIndex),
						);
					},
					onChunk: (chunk: string, fullText: string) => {
						phaseGeneratedText = fullText; // Capture any text generated by the LLM in this phase
						// Optionally update progress based on text length if needed
						const progress = this.calculatePhaseProgress(
							phase.name,
							phaseState,
							phaseIndex,
							phaseGeneratedText.length,
						);
						this.updateKnowledgeProgress(
							messageId,
							progress,
							`${phase.name} - generating (${progress}%)`,
						);
					},
					onToolCall: (toolCall) => {
						phaseToolCallsRequested.push(toolCall); // Collect requested calls
						
						// Track parallel tool call metrics
						if (phase.name === 'Initial Knowledge Exploration') {
							phaseState.parallelToolCalls.initialPhase++;
						} else if (phase.name === 'Deep Knowledge Exploration') {
							phaseState.parallelToolCalls.deepPhase++;
						} else if (phase.name === 'Knowledge Synthesis and Integration') {
							phaseState.parallelToolCalls.synthesisPhase++;
						}
						
						logger.info(
							`[${requestId}] Phase ${phase.name}: Knowledge tool call requested: ${toolCall.name} (ID: ${toolCall.id}) - Total calls in this phase: ${phaseToolCallsRequested.length}`,
						);
						// Log input for debugging the empty call issue
						logger.debug(
							`[${requestId}] Tool call input for ${toolCall.id}: ${JSON.stringify(toolCall.input)}`,
						);

						this.updateMessageWithKnowledgeTool(
							messageId,
							chatId,
							toolCall,
							false, // isComplete = false
						);
					},
					onToolCallUpdate: (toolCall) => {
						// Update the tracked tool call if it exists
						const index = phaseToolCallsRequested.findIndex(tc => tc.id === toolCall.id);
						if (index >= 0) {
							phaseToolCallsRequested[index] = {
								...phaseToolCallsRequested[index],
								...toolCall,
								status: 'in_progress'
							};
						}
						
						logger.debug(
							`[${requestId}] Tool call ${toolCall.id} updated with additional input`,
						);
					},
					onToolCallComplete: (toolCall) => {
						// This is now less important as handleToolCalls will be used for bulk processing,
						// but we still want to track completions for UI updates
						logger.debug(
							`[${requestId}] Tool call ${toolCall.id} stream complete, waiting for execution`,
						);
						
						// Update the tracked tool call status
						const index = phaseToolCallsRequested.findIndex(tc => tc.id === toolCall.id);
						if (index >= 0) {
							phaseToolCallsRequested[index] = {
								...phaseToolCallsRequested[index],
								...toolCall,
								status: 'ready_for_execution'
							};
						}
					},
					onThinkingProgress: (progress: ThinkingProgress) => {
						if (phase.enableExtendedThinking) {
							logger.info(
								`[${requestId}] ${phase.name} thinking progress: ${progress.progress}% (${progress.status})`,
							);
							// Update DB via claudeService's internal handling using messageId
							// Also update the UI with thinking progress
							websocketService.emitMessageUpdate(chatId, messageId, {
								thinkingProgress: progress.progress,
								thinkingStatus: progress.status,
								phaseInfo: phase.name
							});
						}
					},
					onThinkingChunk: (chunk, fullThinking) => {
						if (phase.enableExtendedThinking) {
							// handled internally by claudeService if needed for DB update
							logger.debug(
								`[${requestId}] Thinking chunk received: ${chunk.substring(0, 50)}${chunk.length > 50 ? '...' : ''}`,
							);
						}
					},
					onComplete: async (fullMessage) => {
						// This callback now primarily focuses on processing the *results* of the API call
						phaseGeneratedText = claudeService.extractTextContent(
							fullMessage.content,
						);
						const requestedToolCalls =
							claudeService.extractToolCalls(fullMessage.content);
						phaseToolCallsRequested = requestedToolCalls; // Update with final list

						// Log parallel tool call metrics for this phase
						logger.info(
							`[${requestId}] Phase ${phase.name} generated ${requestedToolCalls.length} parallel tool calls`,
						);

						// *** Execute the requested tool calls in parallel using handleToolCalls ***
						if (requestedToolCalls.length > 0) {
							logger.info(
								`[${requestId}] Phase ${phase.name}: Executing ${requestedToolCalls.length} tool calls in parallel via handleToolCalls...`,
							);
							try {
								// Use the central handler which supports parallel execution
								const handlerResult = await handleToolCalls(
									requestedToolCalls,
									attachments,
									userQuery, // Provide context
									enhancedStreamingOptions, // Pass callbacks if needed by specific handlers
								);

								phaseToolResultsExecuted = handlerResult.toolResults; // Store the actual results

								logger.info(
									`[${requestId}] Phase ${phase.name}: Successfully executed ${phaseToolResultsExecuted.length} tool calls in parallel.`,
								);

								// Update DB with the actual tool results from this phase
								await this.appendKnowledgeToolResults(
									messageId,
									phaseToolResultsExecuted,
								);

								// Update message status to tool_complete after execution
								this.updateMessageStatus(
									messageId,
									chatId,
									MessageStatus.TOOL_COMPLETE,
								);
							} catch (error) {
								logger.error(
									`[${requestId}] Error executing tool calls in phase ${phase.name} via handleToolCalls:`,
									error,
								);
								// Create error results for Claude if needed for re-prompting (not implemented yet)
								phaseToolResultsExecuted =
									requestedToolCalls.map((tc) => ({
										tool_call_id: tc.id,
										output: JSON.stringify({
											success: false,
											error: `Failed to execute tool ${tc.name}: ${error instanceof Error ? error.message : 'Unknown error'}`,
										}),
									}));
								// Update status to reflect error during tool execution
								this.updateMessageStatus(
									messageId,
									chatId,
									MessageStatus.ERROR,
								);
							}
						} else {
							logger.info(
								`[${requestId}] Phase ${phase.name}: No tool calls requested by LLM.`,
							);
						}

						// Process the results to extract knowledge sources
						const newSources =
							this.extractKnowledgeSourcesWithCitations(
								phaseGeneratedText, // Use text generated *in this phase* if any
								phaseToolResultsExecuted, // Use the *executed* results
								phase.name,
							);
						allKnowledgeSources = [
							...allKnowledgeSources,
							...newSources,
						];

						// Accumulate the generated text (often empty except for synthesis phase)
						accumulatedKnowledgeText +=
							(accumulatedKnowledgeText ? '\n\n' : '') +
							`=== ${phase.name.toUpperCase()} GATHERED TEXT ===\n${phaseGeneratedText || '[No direct text output]'}\n\n` +
							`=== ${phase.name.toUpperCase()} TOOL RESULTS ===\n` +
							(phaseToolResultsExecuted.length > 0
								? phaseToolResultsExecuted
										.map(
											(tr) =>
												`[${tr.tool_call_id}]:\n${tr.output}\n`,
										)
										.join('---\n')
								: '[No tool results]');

						// Update overall knowledge in DB
						await this.updateAccumulatedKnowledge(
							messageId,
							accumulatedKnowledgeText,
							allKnowledgeSources,
						);

						// Handle synthesis phase output
						if (
							phase.name === 'Knowledge Synthesis and Integration'
						) {
							knowledgeSummary = phaseGeneratedText; // The main output of synthesis is the summary text
							await this.updateKnowledgeSummary(
								messageId,
								knowledgeSummary,
							);
							logger.info(
								`[${requestId}] Knowledge synthesis complete. Summary length: ${knowledgeSummary.length}`,
							);
						}

						// Mark phase as complete in state
						phaseState.phaseCompletionStatus[phase.name] = true;
						phaseState.phaseHistory.push(phase.name);

						// Log phase completion time
						const phaseDuration =
							Date.now() - currentPhaseStartTime;
						logger.info(
							`[${requestId}] Knowledge phase ${phase.name} processing completed in ${phaseDuration}ms. Requested ${phaseToolCallsRequested.length} tools in parallel, Executed ${phaseToolResultsExecuted.length}. Gathered ${newSources.length} sources.`,
						);
					},
					onError: (error) => {
						logger.error(
							`[${requestId}] Error in Claude API call for phase ${phase.name}:`,
							error,
						);
						// Mark phase as failed/complete to avoid retry loops
						phaseState.phaseCompletionStatus[phase.name] = true;
						phaseState.cancelledPhases.add(phase.name);
						this.updateMessageStatus(
							messageId,
							chatId,
							MessageStatus.ERROR,
						);
					},
				};

				try {
					// Make the API call for the current phase
					await claudeService.streamMessage(
						apiParams,
						enhancedStreamingOptions,
					);

					// Accumulate raw tool results (might be useful if implementing re-prompting later)
					allToolResults.push(...phaseToolResultsExecuted);
				} catch (error) {
					logger.error(
						`[${requestId}] Phase ${phase.name} failed critically: ${error}`,
					);
					phaseState.phaseCompletionStatus[phase.name] = true; // Mark as complete to prevent loops
					phaseState.cancelledPhases.add(phase.name);
					this.updateMessageStatus(
						messageId,
						chatId,
						MessageStatus.ERROR,
					);
					// Potentially break the loop or decide how to proceed
					break; // Exit loop on critical phase failure
				} finally {
					// Clean up phase-specific resources if any (e.g., timeouts)
					if (phaseState.phaseTimeouts[phase.name]) {
						clearTimeout(phaseState.phaseTimeouts[phase.name]);
					}
				}
			} // End phase loop

			// Final update with 100% progress after all phases attempt
			await this.updateKnowledgeProgress(
				messageId,
				100,
				'Knowledge Gathering Complete',
			);

			const totalDuration = Date.now() - startTime;
			logger.info(
				`[${requestId}] Total knowledge gathering process completed in ${totalDuration}ms. Total sources: ${allKnowledgeSources.length}. Total executed tool results: ${allToolResults.length}.`,
			);
			
			// Log parallel tool call metrics
			logger.info(
				`[${requestId}] Parallel tool call metrics - Initial: ${phaseState.parallelToolCalls.initialPhase}, Deep: ${phaseState.parallelToolCalls.deepPhase}, Synthesis: ${phaseState.parallelToolCalls.synthesisPhase}`,
			);

			// Update final knowledge sources in the message
			await this.updateFinalKnowledgeSources(
				messageId,
				allKnowledgeSources,
			);

			// Return the structured results needed by the response generator
			return {
				gatheredKnowledge: accumulatedKnowledgeText, // Pass the accumulated raw text + results
				knowledgeSources: allKnowledgeSources, // Pass the structured sources
				toolResults: allToolResults, // Pass all executed tool results
				knowledgeSummary: knowledgeSummary, // Pass the final summary
			};
		} catch (error) {
			logger.error(
				`[${requestId}] Unhandled error in enhanced knowledge gathering:`,
				error,
			);
			await this.updateMessageStatus(
				messageId,
				chatId,
				MessageStatus.ERROR,
			);
			// Attempt to recover any partial knowledge if possible
			// ... (recovery logic remains similar) ...
			return {
				gatheredKnowledge: '',
				knowledgeSources: [],
				toolResults: [],
				knowledgeSummary: 'Knowledge gathering encountered an error.',
			};
		}
	}

	/**
	 * Update accumulated knowledge text and sources in the database
	 */
	private async updateAccumulatedKnowledge(
		messageId: string,
		knowledgeText: string,
		knowledgeSources: KnowledgeSource[],
	): Promise<void> {
		try {
			await MessageModel.update(
				{
					gatheredKnowledge: knowledgeText, // Store the raw accumulated text/results
					knowledgeSources: knowledgeSources, // Store the structured sources
				},
				{ where: { id: messageId } },
			);
		} catch (error) {
			logger.error(
				`Error updating accumulated knowledge for message ${messageId}:`,
				error,
			);
		}
	}

	/**
	 * Append new tool results to the existing list in the database
	 */
	private async appendKnowledgeToolResults(
		messageId: string,
		newToolResults: ToolResult[],
	): Promise<void> {
		if (!newToolResults || newToolResults.length === 0) {
			return;
		}
		try {
			const message = await MessageModel.findByPk(messageId);
			if (message) {
				const currentResults = message.knowledgeToolResults || [];
				const updatedResults = [...currentResults, ...newToolResults];
				await MessageModel.update(
					{ knowledgeToolResults: updatedResults },
					{ where: { id: messageId } },
				);
			}
		} catch (error) {
			logger.error(
				`Error appending knowledge tool results for message ${messageId}:`,
				error,
			);
		}
	}

	/**
	 * Update the final list of knowledge sources in the database
	 */
	private async updateFinalKnowledgeSources(
		messageId: string,
		finalSources: KnowledgeSource[],
	): Promise<void> {
		try {
			await MessageModel.update(
				{ knowledgeSources: finalSources },
				{ where: { id: messageId } },
			);
			logger.info(
				`Updated final knowledge sources for message ${messageId}`,
			);
		} catch (error) {
			logger.error(
				`Error updating final knowledge sources for message ${messageId}:`,
				error,
			);
		}
	}

	/**
	 * Extract insights from search results to guide future queries
	 */
	private extractInsightsFromResults(results: any[], phaseState: any): void {
		results.forEach((item: any) => {
			if (item.content) {
				// Extract entities (proper nouns, locations, etc.)
				const entityMatches =
					item.content.match(/([A-Z][a-z]+(?:\s[A-Z][a-z]+)+)/g) ||
					[];
				entityMatches.forEach((entity: string) =>
					phaseState.extractedEntities.add(entity.trim()),
				);

				// Extract real estate concepts
				const conceptMatches =
					item.content.match(
						/\b(property|market|investment|mortgage|loan|valuation|appraisal|ROI|closing|escrow|title|zoning|renovation)\b/gi,
					) || [];
				conceptMatches.forEach((concept: string) =>
					phaseState.extractedConcepts.add(
						concept.trim().toLowerCase(),
					),
				);

				// Extract potential questions
				const questionPatterns = [
					/what\s+(?:is|are|were|was)[^.!?]*(?:[.!?])/gi,
					/how\s+(?:to|can|does|do)[^.!?]*(?:[.!?])/gi,
					/why\s+(?:is|are|does|do|would)[^.!?]*(?:[.!?])/gi,
				];

				questionPatterns.forEach((pattern) => {
					const matches = item.content.match(pattern) || [];
					matches.forEach((match: string) =>
						phaseState.extractedQuestions.add(match.trim()),
					);
				});
			}
		});
	}

	/**
	 * Structure the deep knowledge phase output with insights
	 */
	private structureDeepKnowledgePhaseOutput(
		content: string, // This will likely be empty now
		phaseState: any,
		toolResults: ToolResult[], // Use tool results instead
	): string {
		// Example: Structure based on tool results
		let structuredOutput = `\n=== DEEP KNOWLEDGE EXPLORATION RESULTS ===\n`;
		structuredOutput += `\n## Key Concepts Explored:\n${Array.from(
			phaseState.extractedConcepts,
		)
			.slice(0, 10)
			.map((c) => `- ${c}`)
			.join('\n')}\n`;
		structuredOutput += `\n## Tool Results Summary:\n`;
		toolResults.forEach((tr) => {
			structuredOutput += `Tool Call ID: ${tr.tool_call_id}\nOutput Length: ${tr.output?.length || 0} chars\n---\n`;
		});
		return structuredOutput;
	}

	/**
	 * Generate targeted queries for Deep Knowledge phase
	 */
	private generateTargetedQueries(
		originalQuery: string,
		initialKnowledge: string,
		intentData: IntentClassification,
	): string[] {
		const queries: string[] = [];

		// Add original query as baseline
		queries.push(originalQuery);

		// Extract key entities/concepts from initial knowledge
		const entities = this.extractEntitiesFromText(initialKnowledge, 5);
		const concepts = this.extractConceptsFromText(initialKnowledge, 5);

		// Generate entity-specific queries
		entities.forEach((entity) => {
			queries.push(
				`Latest market data about ${entity} for ${originalQuery}`,
			);
			queries.push(
				`Specific information about ${entity} relevant to ${originalQuery}`,
			);
		});

		// Generate concept-specific queries
		concepts.forEach((concept) => {
			queries.push(
				`Details about ${concept} related to ${originalQuery}`,
			);
		});

		// Intent-specific queries
		switch (intentData.primaryIntent) {
			case 'property_search':
				queries.push(
					`Critical factors affecting property values in this search?`,
					`Recent property sales data for this type of search`,
					`Neighborhood statistics for this property type`,
				);
				break;
			case 'market_analysis':
				queries.push(
					`Latest market trends for this analysis area`,
					`Year-over-year comparison data for this market`,
					`Future projections for this market sector`,
				);
				break;
			case 'investment_analysis':
				queries.push(
					`ROI factors for this type of investment`,
					`Risk assessment for this investment scenario`,
					`Comparative performance data for similar investments`,
				);
				break;
			default:
				queries.push(
					`Detailed expert perspectives on ${originalQuery}`,
					`Statistical data relevant to ${originalQuery}`,
					`Key considerations for ${originalQuery}`,
				);
		}

		// Remove duplicates and limit
		return Array.from(new Set(queries)).slice(0, 10);
	}

	/**
	 * Extract entities from text
	 */
	private extractEntitiesFromText(
		text: string,
		maxEntities: number = 5, // Reduced for query generation
	): string[] {
		if (!text) return [];
		// Simplified regex for broader matching in potentially unstructured text
		const entityMatches =
			text.match(/([A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+)*)/g) || [];
		return Array.from(new Set(entityMatches.map((m) => m.trim()))).slice(
			0,
			maxEntities,
		);
	}

	/**
	 * Extract real estate concepts from text
	 */
	private extractConceptsFromText(
		text: string,
		maxConcepts: number = 5, // Reduced for query generation
	): string[] {
		if (!text) return [];
		const conceptKeywords = [
			'mortgage',
			'loan',
			'property',
			'market',
			'appraisal',
			'valuation',
			'inspection',
			'listing',
			'agent',
			'broker',
			'closing',
			'contract',
			'deed',
			'title',
			'escrow',
			'zoning',
			'investment',
			'renovation',
			'development',
			'commercial',
			'residential',
			'industrial',
			'lease',
			'HOA',
			'taxes',
			'insurance',
			'financing',
			'interest rate',
			'down payment',
			'equity',
			'comps',
			'comparable sales',
		];
		const foundConcepts = new Set<string>();
		const lowerText = text.toLowerCase();

		conceptKeywords.forEach((keyword) => {
			if (lowerText.includes(keyword)) {
				foundConcepts.add(keyword);
			}
		});

		return Array.from(foundConcepts).slice(0, maxConcepts);
	}

	/**
	 * Get document types based on intent for targeted retrieval
	 */
	private getDocumentTypesByIntent(intent: string): string[] {
		switch (intent) {
			case 'property_search':
				return ['listing', 'neighborhood', 'general'];
			case 'market_analysis':
				return ['market_report', 'neighborhood', 'general'];
			case 'transaction_guidance':
				return ['legal', 'general', 'financing'];
			case 'investment_analysis':
				return ['market_report', 'financing', 'general'];
			case 'renovation_assessment':
				return ['renovation', 'general'];
			case 'financing_advice':
				return ['financing', 'legal', 'general'];
			case 'legal_compliance':
				return ['legal', 'general'];
			default:
				return ['general'];
		}
	}

/**
 * Set up heartbeat monitoring for a phase to prevent timeout
 */
private setupPhaseHeartbeat(
    phaseName: string,
    phaseState: any,
    messageId: string,
    requestId: string,
    currentPhaseIndex: number = 0,
    contentLength: number = 0
): void {
    // Clear any existing heartbeat
    if (phaseState.phaseTimeouts[phaseName]) {
        clearTimeout(phaseState.phaseTimeouts[phaseName]);
    }

    // Setup new heartbeat that refreshes every 30 seconds
    phaseState.phaseTimeouts[phaseName] = setInterval(async () => {
        // If phase was cancelled, stop heartbeat
        if (phaseState.cancelledPhases.has(phaseName)) {
            clearInterval(phaseState.phaseTimeouts[phaseName]);
            return;
        }

        const elapsedTime = Date.now() - phaseState.phaseStartTime;
        logger.info(
            `[${requestId}] Knowledge gathering heartbeat for phase "${phaseName}" - ${Math.floor(elapsedTime / 1000)}s elapsed`,
        );

        // Update progress in database
        const progress = this.calculatePhaseProgress(phaseName, phaseState, currentPhaseIndex, contentLength);
        await this.updateKnowledgeProgress(
            messageId,
            progress,
            `${phaseName} in progress (${progress}%)`,
        );

        // If phase is taking too long (10 minutes), consider advancing
        if (
            elapsedTime > 600000 &&
            !phaseState.phaseCompletionStatus[phaseName]
        ) {
            logger.warn(
                `[${requestId}] Phase "${phaseName}" is taking too long, advancing to next phase`,
            );
            phaseState.phaseCompletionStatus[phaseName] = true;
            clearInterval(phaseState.phaseTimeouts[phaseName]);
            phaseState.cancelledPhases.add(phaseName);
        }
    }, 30000);
}
     /**
	 * Calculate phase progress based on completed phases and current content
	 */
     private calculatePhaseProgress(
        currentPhaseName: string,
        phaseState: any,
        phaseIndex: number,
        currentContentLength: number = 0 // Add current content length
    ): number {
        const totalPhases = KNOWLEDGE_GATHERING_PHASES.length;
        const baseProgressPerPhase = 100 / totalPhases;

        // Progress from completed phases
        let progress = phaseIndex * baseProgressPerPhase;

        // Estimate progress within the current phase based on content/activity
        // This is heuristic - adjust divisor based on expected output size/tool calls
        const maxPhaseProgress = baseProgressPerPhase * 0.9; // Don't let current phase reach 100% alone
        const currentPhaseActivity = Math.min(maxPhaseProgress, (currentContentLength / 500) * (baseProgressPerPhase/5)); // Example heuristic
        progress += currentPhaseActivity;

        // Factor in parallel tool calls (more tool calls = more progress)
        if (currentPhaseName === 'Initial Knowledge Exploration' && phaseState.parallelToolCalls.initialPhase > 0) {
            // Add additional progress for each parallel tool call up to a reasonable limit
            const toolCallProgress = Math.min(maxPhaseProgress * 0.4, phaseState.parallelToolCalls.initialPhase * 2);
            progress += toolCallProgress;
        } else if (currentPhaseName === 'Deep Knowledge Exploration' && phaseState.parallelToolCalls.deepPhase > 0) {
            const toolCallProgress = Math.min(maxPhaseProgress * 0.5, phaseState.parallelToolCalls.deepPhase * 1.5);
            progress += toolCallProgress;
        }

        return Math.min(99, Math.floor(progress)); // Cap at 99 until truly complete
    }

	/**
	 * Attempt to recover from a previous knowledge gathering session
	 */
	private async attemptRecovery(messageId: string): Promise<{
		canRecover: boolean;
		phaseIndex: number;
		knowledge: string; // Raw accumulated text
		sources: KnowledgeSource[];
	}> {
		try {
			const message = await MessageModel.findByPk(messageId);

			if (message && message.knowledgeProgress && message.knowledgeProgress < 100) {
				// Determine which phase to restart from based on progress
				let phaseIndex = 0;
                const progress = message.knowledgeProgress;
                const phaseCount = KNOWLEDGE_GATHERING_PHASES.length;

				if (progress >= (100 * (phaseCount -1) / phaseCount)) { // e.g., >= 66 for 3 phases
					phaseIndex = phaseCount - 1; // Start from last phase (Synthesis)
				} else if (progress >= (100 * (phaseCount -2) / phaseCount)) { // e.g., >= 33 for 3 phases
					phaseIndex = phaseCount - 2; // Start from second to last (Deep Knowledge)
				}
                // Add more steps if more phases exist

				logger.info(`Attempting recovery for message ${messageId}. Progress: ${progress}%. Restarting at phase ${phaseIndex + 1}`);

				return {
					canRecover: true,
					phaseIndex,
					knowledge: message.gatheredKnowledge || '', // Recover raw text
					sources: message.knowledgeSources || [], // Recover structured sources
				};
			}
		} catch (error) {
			logger.error(
				`Error checking for existing knowledge progress: ${error}`,
			);
		}

		return {
			canRecover: false,
			phaseIndex: 0,
			knowledge: '',
			sources: [],
		};
	}

	/**
	 * Update gathered knowledge in the database
	 */
	private async updateGatheredKnowledge(
		messageId: string,
		knowledge: string,
		knowledgeSources?: KnowledgeSource[],
	): Promise<void> {
		try {
			const updateData: any = { gatheredKnowledge: knowledge };

			if (knowledgeSources && knowledgeSources.length > 0) {
				const message = await MessageModel.findByPk(messageId);
				if (message) {
					const currentSources = message.knowledgeSources || [];
					updateData.knowledgeSources = [
						...currentSources,
						...knowledgeSources,
					];
				} else {
					updateData.knowledgeSources = knowledgeSources;
				}
			}

			await MessageModel.update(updateData, { where: { id: messageId } });
		} catch (error) {
			logger.error(
				`Error updating gathered knowledge for message ${messageId}:`,
				error,
			);
		}
	}

    /**
	 * Update knowledge progress in database
	 */
	private async updateKnowledgeProgress(
		messageId: string,
		progress: number,
		progressLabel?: string,
	): Promise<void> {
		try {
			await MessageModel.update(
				{
					knowledgeProgress: progress,
                    // Use knowledgeSummary primarily for the final synthesis output, or status label
					knowledgeSummary: progressLabel || `Progress: ${progress}%`,
				},
				{ where: { id: messageId } },
			);
            // Emit progress update
            websocketService.emitMessageUpdate(messageId.split('-')[0], messageId, { // Assuming chatId can be derived or passed
                knowledgeProgress: progress,
                knowledgeStatusLabel: progressLabel,
            });
		} catch (error) {
			logger.error(
				`Error updating knowledge progress for message ${messageId}:`,
				error,
			);
		}
	}


    /**
	 * Update knowledge summary in database (typically after Synthesis)
	 */
	private async updateKnowledgeSummary(
		messageId: string,
		summary: string,
	): Promise<void> {
		try {
			await MessageModel.update(
				{ knowledgeSummary: summary },
				{ where: { id: messageId } },
			);
             logger.info(`Updated knowledge summary for message ${messageId}`);
		} catch (error) {
			logger.error(
				`Error updating knowledge summary for message ${messageId}:`,
				error,
			);
		}
	}

	/**
	 * Update knowledge tool results in database
	 */
	private async updateKnowledgeToolResults(
		messageId: string,
		toolResults: any[],
	): Promise<void> {
		try {
			await MessageModel.update(
				{ knowledgeToolResults: toolResults },
				{ where: { id: messageId } },
			);
		} catch (error) {
			logger.error(
				`Error updating knowledge tool results for message ${messageId}:`,
				error,
			);
		}
	}

	/**
	 * Update message with knowledge tool usage (request initiation)
	 */
	private async updateMessageWithKnowledgeTool(
		messageId: string,
		chatId: string,
		toolCall: ClaudeToolCall,
        isComplete: boolean = false // Track completion status here
	): Promise<void> {
		try {
			// Logic to update the message status/tool calls array in DB
            // e.g., Fetch message, update toolCalls array, save
            const message = await MessageModel.findByPk(messageId);
            if(!message) return;

             // If storing tool call state is needed (optional)
            // let toolStates = message.knowledgeToolStates || {}; // Assume a JSONB field 'knowledgeToolStates'
            // toolStates[toolCall.id] = { name: toolCall.name, status: isComplete ? 'complete' : 'running', input: toolCall.input };

			await MessageModel.update({
                status: isComplete ? MessageStatus.TOOL_COMPLETE : MessageStatus.TOOL_RUNNING,
                // knowledgeToolStates: toolStates // Update if tracking state
             }, { where: { id: messageId } });

			// Emit socket update
			websocketService.emitMessageUpdate(chatId, messageId, {
				status: isComplete ? MessageStatus.TOOL_COMPLETE : MessageStatus.TOOL_RUNNING,
                lastToolCall: { id: toolCall.id, name: toolCall.name, status: isComplete ? 'complete' : 'running' },
                knowledgePhase: true, // Indicate update is from knowledge phase
			});
		} catch (error) {
			logger.error(
				`Error updating message with knowledge tool for ${messageId}:`,
				error,
			);
		}
	}


	/**
	 * Update message status
	 */
	private async updateMessageStatus(
		messageId: string,
		chatId: string,
		status: MessageStatus,
	): Promise<void> {
		try {
			await MessageModel.update({ status }, { where: { id: messageId } });

			// Emit status update
			websocketService.emitMessageUpdate(chatId, messageId, {
				status,
				knowledgePhase: true, // Indicate update is from knowledge phase
			});
		} catch (error) {
			logger.error(
				`Error updating message status for ${messageId}:`,
				error,
			);
		}
	}

	/**
	 * Get message status based on phase index
	 */
	private getPhaseStatus(phaseIndex: number): MessageStatus {
		switch (phaseIndex) {
			case 0:
				return MessageStatus.GATHERING;
			case 1:
				return MessageStatus.GATHERING_DEEP;
			case 2:
				return MessageStatus.SYNTHESIZING;
			default:
				return MessageStatus.GATHERING;
		}
	}

	/**
	 * Format client details into context string
	 */
	private formatClientContext(clientDetails?: ClientDetails | null): string {
		if (!clientDetails) {
			return 'No specific client information available';
		}

		let context = '';

		// Personal information
		context += `Client: ${clientDetails.fullName || 'Unknown'}\n`;
		if (clientDetails.clientType)
			context += `Type: ${clientDetails.clientType}\n`;

		// Financial information
		if (clientDetails.annualIncome) {
			const formattedIncome =
				typeof clientDetails.annualIncome === 'number'
					? clientDetails.annualIncome.toLocaleString('en-US', {
							style: 'currency',
							currency: 'USD',
							maximumFractionDigits: 0,
						})
					: clientDetails.annualIncome;
			context += `Income: ${formattedIncome}\n`;
		}

		if (clientDetails.creditScore)
			context += `Credit Score: ${clientDetails.creditScore}\n`;
		if (clientDetails.employmentStatus)
			context += `Employment: ${clientDetails.employmentStatus}\n`;

		// Property preferences
		context += '\nPreferences:\n';
		if (clientDetails.desiredPropertyType)
			context += `Property Type: ${clientDetails.desiredPropertyType}\n`;

		// Budget information
		if (clientDetails.budgetMin || clientDetails.budgetMax) {
			const minBudget =
				typeof clientDetails.budgetMin === 'number'
					? clientDetails.budgetMin.toLocaleString('en-US', {
							style: 'currency',
							currency: 'USD',
							maximumFractionDigits: 0,
						})
					: clientDetails.budgetMin || 'undefined';

			const maxBudget =
				typeof clientDetails.budgetMax === 'number'
					? clientDetails.budgetMax.toLocaleString('en-US', {
							style: 'currency',
							currency: 'USD',
							maximumFractionDigits: 0,
						})
					: clientDetails.budgetMax || 'undefined';

			context += `Budget: ${minBudget} - ${maxBudget}\n`;
		}

		// Location preferences
		if (
			clientDetails.preferredLocations &&
			clientDetails.preferredLocations.length > 0
		) {
			context += `Locations: ${clientDetails.preferredLocations.join(', ')}\n`;
		}

		// Property features
		if (clientDetails.desiredBedrooms)
			context += `Bedrooms: ${clientDetails.desiredBedrooms}\n`;
		if (clientDetails.desiredBathrooms)
			context += `Bathrooms: ${clientDetails.desiredBathrooms}\n`;

		return context;
	}

	/**
	 * Truncate text for prompt inclusion
	 */
	private truncateForPrompt(text: string, maxLength: number): string {
		if (!text || text.length <= maxLength) return text;
		return text.substring(0, maxLength) + '... [truncated]';
	}

	/**
	 * Extract knowledge sources with improved citation tracking
	 */
	public extractKnowledgeSourcesWithCitations(
		knowledge: string,
		toolResults: any[],
		phaseName: string,
	): KnowledgeSource[] {
		const sources: KnowledgeSource[] = [];
		const citationRegex = /\[Source:\s*([^\]]+)\]/g;
		const now = new Date();

		try {
			// Extract sections with headings
			const headingRegex =
				/(?:^|\n)(#{1,3}\s+.+?|[A-Z][A-Z\s\-:]+:)(?:\n|$)/g;
			let match;
			let lastIndex = 0;
			const sections = [];

			while ((match = headingRegex.exec(knowledge)) !== null) {
				const startPos = match.index;
				if (startPos > lastIndex) {
					// Add text before this heading as a section
					sections.push({
						title: 'Unlabeled Section',
						content: knowledge
							.substring(lastIndex, startPos)
							.trim(),
					});
				}

				// Find the end of this section (next heading or end of text)
				const nextMatch = headingRegex.exec(knowledge);
				headingRegex.lastIndex = lastIndex; // Reset to continue from previous position

				const endPos = nextMatch ? nextMatch.index : knowledge.length;
				lastIndex = endPos; // Update lastIndex for next iteration

				// Add this section
				sections.push({
					title: match[1].trim(),
					content: knowledge
						.substring(startPos + match[0].length, endPos)
						.trim(),
				});
			}

			// Add any remaining text
			if (lastIndex < knowledge.length) {
				sections.push({
					title: 'Closing Section',
					content: knowledge.substring(lastIndex).trim(),
				});
			}

			// Process each section to extract citations
			sections.forEach((section, index) => {
				if (section.content.length < 10) return; // Skip empty sections

				// Look for citations in the content
				const citations: string[] = [];
				let citationMatch;
				while (
					(citationMatch = citationRegex.exec(section.content)) !==
					null
				) {
					if (citationMatch[1]) {
						citations.push(citationMatch[1].trim());
					}
				}

				sources.push({
					id: `${phaseName.toLowerCase().replace(/\s+/g, '-')}-section-${index}-${Date.now()}`,
					type: 'structured_knowledge',
					title: section.title,
					content: section.content,
					confidence: 0.85,
					timestamp: now,
					metadata: {
						phase: phaseName,
						citations: citations,
						extractionMethod: 'section_with_citations',
					},
				});
			});

			// Process tool results to add as sources
			if (toolResults && toolResults.length > 0) {
				toolResults.forEach((result, resultIndex) => {
					try {
						if (!result.output || result.output.trim() === '')
							return;

						const parsedOutput = JSON.parse(result.output);

						// Handle results array
						if (
							parsedOutput.results &&
							Array.isArray(parsedOutput.results)
						) {
							// Fix for the item and itemIndex type errors at line 1422
							parsedOutput.results.forEach(
								(item: any, itemIndex: number) => {
									if (
										item?.content &&
										item.content.length > 0
									) {
										sources.push({
											id: `tool-${result.tool_call_id || `call-${resultIndex}`}-${itemIndex}-${Date.now()}`,
											type: 'tool_result',
											title:
												item.metadata?.title ||
												item.title ||
												`Tool Result ${resultIndex + 1}-${itemIndex}`,
											content: item.content,
											confidence: 0.9,
											timestamp: now,
											metadata: {
												phase: phaseName,
												toolName:
													result.name ||
													result.tool_call_id ||
													'unknown_tool',
												toolCallId:
													result.tool_call_id ||
													`call-${resultIndex}`,
												source:
													item.metadata?.source ||
													'tool_call',
												citations: [
													item.metadata?.source ||
														'tool_call',
												],
											},
										});
									}
								},
							);
						}
					} catch (e) {
						// For parsing errors, extract what we can
						if (
							typeof result.output === 'string' &&
							result.output.length > 50
						) {
							sources.push({
								id: `raw-${result.tool_call_id || `call-${resultIndex}`}-${Date.now()}`,
								type: 'raw_tool_result',
								title: `Tool Result ${resultIndex + 1}`,
								content: result.output.substring(0, 10000),
								confidence: 0.6,
								timestamp: now,
								metadata: {
									phase: phaseName,
									toolName:
										result.name ||
										result.tool_call_id ||
										'unknown_tool',
									extractionMethod: 'raw_output_extraction',
								},
							});
						}
					}
				});
			}

			return sources;
		} catch (error) {
			logger.error(
				`Error extracting knowledge sources: ${error instanceof Error ? error.message : 'Unknown error'}`,
			);

			// Fallback for error case
			if (knowledge.length > 0) {
				return [
					{
						id: `fallback-${Date.now()}`,
						type: 'fallback',
						title: `${phaseName} Knowledge`,
						content: knowledge,
						confidence: 0.5,
						timestamp: now,
						metadata: {
							phase: phaseName,
							extractionMethod: 'fallback',
							error:
								error instanceof Error
									? error.message
									: 'Unknown error',
						},
					},
				];
			}

			return [];
		}
	}

	/**
	 * Structure knowledge with citations for final output
	 */
	private structureKnowledgeWithCitations(
		knowledge: string,
		sources: KnowledgeSource[],
	): string {
		// Extract main topics from knowledge
		const topics = new Set<string>();
		const topicRegex =
			/\b(?:property|market|investment|legal|financing|renovation|neighborhood|zoning|valuation|ROI|closing|contract|inspection|appraisal|listing|agent|broker|mortgage|loan|title|escrow|development|commercial|residential|industrial|lease)\b/gi;

		let match;
		while ((match = topicRegex.exec(knowledge)) !== null) {
			topics.add(match[0].toLowerCase());
		}

		// Build structured format
		let structured = `# Enhanced Knowledge Base\n\n`;

		// Add summary section
		structured += `## Executive Summary\n`;
		structured += `${knowledge.substring(0, 500)}...\n\n`;

		// Add topics section
		structured += `## Key Topics\n`;
		Array.from(topics)
			.slice(0, 10)
			.forEach((topic) => {
				structured += `- ${topic.charAt(0).toUpperCase() + topic.slice(1)}\n`;
			});
		structured += `\n`;

		// Add detailed knowledge with source citations
		structured += `## Detailed Knowledge\n\n`;

		// Process and add knowledge with citations
		sources.forEach((source, index) => {
			if (source.content && source.content.trim()) {
				structured += `### ${source.title || `Source ${index + 1}`}\n`;
				structured += `${source.content}\n`;
				structured += `[Source: ${source.metadata?.source || 'Knowledge Database'}, Confidence: ${source.confidence || 'N/A'}]\n\n`;
			}
		});

		return structured;
	}

	/**
	 * Process gathered knowledge with improved citation formatting
	 */
	public processGatheredKnowledgeWithCitations(
		knowledge: string,
		toolResults: any[],
		userQuery = '',
	): string {
		if (!knowledge || knowledge.trim().length === 0) {
			return '';
		}

		// Format with query and structured headings
		const formattedKnowledge = `# GATHERED KNOWLEDGE FOR QUERY: "${userQuery}"\n\n${knowledge}`;

		return formattedKnowledge;
	}
}

export default new knowledgeGatheringService();