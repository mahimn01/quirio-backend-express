// src/services/memory/conversationMemoryService.ts
import { OpenAI } from 'openai';
import logger from '../../../lib/logger';
import { Message as MessageModel } from '../../../models/message.model';
import vectorDatabaseService, {
	DocumentMetadata,
	VectorRecord,
} from '../rag/vectorDatabaseService';
import documentProcessingService from '../rag/documentProcessingService';
import { v4 as uuidv4 } from 'uuid';

// Define a specific metadata type for conversation memories to distinguish them from RAG docs
export interface ConversationMemoryMetadata extends DocumentMetadata {
	memoryType: 'conversation_turn';
	chatId: string;
	messageId: string;
	turnTimestamp: string;
	userQuery: string;
	assistantResponseSummary: string;
	keyEntities: string[];
	outcome: string;
	toolCallsUsed: string[];
}

export interface RetrievalMemory {
	summary: string;
	score: number;
	turnTimestamp: string;
}

class ConversationMemoryService {
	private openai: OpenAI;

	constructor() {
		const apiKey = process.env.OPENAI_API_KEY;
		if (!apiKey) {
			throw new Error(
				'OPENAI_API_KEY is required for ConversationMemoryService',
			);
		}
		this.openai = new OpenAI({ apiKey });
		logger.info(
			'Conversation Memory Service (Long-Term Brain) initialized.',
		);
	}

	/**
	 * Creates a structured, factual summary of a completed conversational turn.
	 * This is the core of "memory creation". It's designed to be processed by an LLM.
	 *
	 * @param message - The completed MessageModel instance for the turn.
	 * @returns A JSON object containing the structured summary.
	 */
	private async createTurnSummary(
		message: MessageModel,
	): Promise<{ summary: string; keyEntities: string[]; outcome: string }> {
		const turnContext = `
<conversation_turn>
  <user_query>
    ${message.text || 'No user query text available.'}
  </user_query>
  <assistant_tool_activity>
    ${
		message.toolCalls && message.toolCalls.length > 0
			? message.toolCalls
					.map(
						(tc: any) =>
							`<tool_call name="${tc.name}" input="${JSON.stringify(tc.input).substring(0, 500)}"/>`,
					)
					.join('\n    ')
			: '<no_tools_used/>'
	}
  </assistant_tool_activity>
  <tool_results_summary>
     ${
			message.toolResults && message.toolResults.length > 0
				? message.toolResults
						.map(
							(tr: any) =>
								`<tool_result for="${tr.tool_call_id}" content="${JSON.stringify(tr.output).substring(0, 500)}"/>`,
						)
						.join('\n    ')
				: '<no_tool_results/>'
		}
  </tool_results_summary>
  <assistant_final_response>
    ${message.text || 'No final text response from assistant.'}
  </assistant_final_response>
</conversation_turn>`;

		const systemPrompt = `You are a meticulous archivist AI. Your task is to analyze a conversational turn between a real estate AI assistant and a user.
Create a concise, factual, third-person summary of the turn.
Focus on the key information discovered, decisions made, and the final outcome.
Do not be conversational. Your output must be a JSON object with the specified keys.`;

		const userPrompt = `Analyze the following turn and produce a JSON object with the keys "summary", "keyEntities", and "outcome".

- "summary": A dense, third-person summary of the event (e.g., "User asked for properties in Austin. Assistant found 3, highlighting 123 Main St. The user expressed interest in its price.").
- "keyEntities": An array of critical nouns/identifiers (e.g., ["123 Main St", "Austin, TX", "$500,000", "Northwood Elementary"]).
- "outcome": A very brief statement of the turn's resolution (e.g., "User favorited a property", "Market analysis provided", "Awaiting user clarification").

${turnContext}`;

		try {
			const response = await this.openai.chat.completions.create({
				model: process.env.CONVERSATION_SUMMARY_MODEL || process.env.FAST_LLM_MODEL || 'gpt-5-nano', // Fast structured extraction model
				messages: [
					{ role: 'system', content: systemPrompt },
					{ role: 'user', content: userPrompt },
				],
				temperature: 0.1,
				response_format: { type: 'json_object' },
			});

			const content = response.choices[0].message.content;
			if (!content) {
				throw new Error('LLM returned empty content for summary.');
			}
			return JSON.parse(content);
		} catch (error) {
			logger.error(
				`[MemoryService] Failed to create turn summary for message ${message.id}:`,
				error,
			);
			throw error;
		}
	}

	/**
	 * "Fire-and-forget" method to add a new memory to the vector DB.
	 * This is called after a response is sent to the user, so it doesn't block the UI.
	 *
	 * @param messageId - The ID of the message that concluded the turn.
	 */
	public async addMemoryFromTurn(messageId: string): Promise<void> {
		logger.info(
			`[MemoryService] Creating long-term memory for message: ${messageId}`,
		);
		try {
			const message = await MessageModel.findByPk(messageId);
			if (!message || !message.chatId) {
				logger.warn(
					`[MemoryService] Could not find message or chatId for ID: ${messageId}`,
				);
				return;
			}

			// 1. Summarize the turn using an LLM
			const { summary, keyEntities, outcome } =
				await this.createTurnSummary(message);

			// 2. Embed the factual summary
			const vector =
				await documentProcessingService.generateQueryEmbeddings(
					summary,
				);

			// 3. Construct the vector record with rich, memory-specific metadata
			const metadata: ConversationMemoryMetadata = {
				memoryType: 'conversation_turn',
				chatId: message.chatId,
				messageId: message.id,
				turnTimestamp: message.createdAt.toISOString(),
				userQuery: message.text || '',
				assistantResponseSummary: message.text?.substring(0, 200) || '',
				keyEntities,
				outcome,
				toolCallsUsed: (message.toolCalls || []).map(
					(tc: any) => tc.name,
				),
				// Inherit required fields from DocumentMetadata interface
				source: `conversation:chat:${message.chatId}`,
				documentId: `mem-${message.id}`,
				documentType: 'conversation_memory',
			};

			const record: VectorRecord = {
				id: uuidv4(), // Generate a single, new, valid UUID for the point ID.
				vector,
				payload: {
					content: summary, 
					metadata: metadata, // All context like messageId is stored here
				},
			};
			
			// 4. Insert into the vector database
			await vectorDatabaseService.insertVectors([record]);
			logger.info(
				`[MemoryService] Successfully stored long-term memory for message: ${messageId}`,
			);
		} catch (error) {
			// We log the error but don't re-throw, as this is a background process.
			logger.error(
				`[MemoryService] Failed to store long-term memory for message ${messageId}:`,
				error,
			);
		}
	}

	/**
	 * Retrieves the most relevant memories for a given query and chat session.
	 *
	 * @param chatId - The current chat ID to scope the search.
	 * @param currentQuery - The user's latest query to find relevant memories.
	 * @param limit - The maximum number of memories to retrieve.
	 * @returns An array of formatted memory summary strings.
	 */
	public async retrieveRelevantMemories(
		chatId: string,
		currentQuery: string,
		limit: number = 3,
	): Promise<RetrievalMemory[]> {
		logger.info(
			`[MemoryService] Retrieving relevant memories for chat ${chatId}`,
		);
		try {
			const queryVector =
				await documentProcessingService.generateQueryEmbeddings(
					currentQuery,
				);

			// **CRITICAL**: This filter ensures we ONLY search memories for THIS chat.
			const filter = {
				must: [
					{
						key: 'metadata.chatId',
						match: { value: chatId },
					},
					{
						key: 'metadata.memoryType',
						match: { value: 'conversation_turn' },
					},
				],
			};

			const results = await vectorDatabaseService.search(
				queryVector,
				filter,
				limit,
			);

			if (results.length === 0) {
				logger.info(
					`[MemoryService] No relevant long-term memories found for this query.`,
				);
				return [];
			}

			logger.info(
				`[MemoryService] Retrieved ${results.length} relevant memories.`,
			);
			return results.map((result) => ({
				summary: result.content,
				score: result.score,
				turnTimestamp: result.metadata?.lastUpdated || new Date().toISOString(),
			}));
		} catch (error) {
			logger.error(
				`[MemoryService] Error retrieving long-term memories for chat ${chatId}:`,
				error,
			);
			return []; // Return empty on error to not disrupt the main flow
		}
	}
}

export default new ConversationMemoryService();
