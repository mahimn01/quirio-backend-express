/**
 * @file homeGatheringService.ts
 * Service for iteratively gathering property information using AI planning and tool calls.
 * Handles multi-turn interactions with Claude to refine searches and accumulates results.
 * --- VERSION: 2025-05-04 - Perfected Version ---
 */

import logger from '../../lib/logger'; // Adjust path if needed
import { v4 as uuidv4 } from 'uuid';
import { claudeService } from './claudeService'; // Adjust path
import { PROPERTY_DATA_TOOL, getKnowledgeTools } from './tools/definitions'; // Adjust path
import handleToolCalls from './tools/handlers'; // Adjust path
import { PropertyDetail } from '../property/types'; // Adjust path
import { VALID_QUICKLISTS } from './tools/propertyToolHandler'; // Assuming quicklist utils are moved

// Import required types
import {
	MessageAttachment,
	ToolResult,
	ClaudeToolCall,
	ChatCompletionMessageParam,
	StreamingOptions, // Although not directly used here, it's part of the ecosystem types
	ClaudeResponse, // Type for claudeService response
} from './types'; // Adjust path
import { IntentClassification } from './intentClassificationService'; // Adjust path
import { ClientDetails } from '../client/types'; // Adjust path
import {
	Message,
	MessagePhase,
	MessageStatus,
} from '../../models/message.model'; // Adjust path
import websocketService from '../websocketService'; // Adjust path

// --- Interface for the Service Return Value ---
export interface HomeGatheringResult {
	properties: PropertyDetail[]; // Final list of validated properties found
	toolResults: ToolResult[]; // List of all raw tool results (success or error) from each iteration
	error?: string; // The first significant error encountered during the process, if any
	maxIterationsReached?: boolean; // Flag to indicate if max iterations was reached
	continueMessage?: string; // Message to show user about continuing
}

// --- Prompts for Iterative Home Gathering ---

const INITIAL_HOME_GATHERING_PROMPT = `
You are Liora's specialized property search planning assistant. Your **SOLE TASK** in this first turn is to **INITIATE** a property search based on the user's query and client context by calling the \`lookup_property_data\` tool. **DO NOT WRITE ANY CONVERSATIONAL TEXT.**

USER QUERY: "{query}"
INTENT: {intent}
TRANSACTION STAGE: {stage}
CLIENT CONTEXT:
{clientContext}

AVAILABLE PROPERTY TOOL:
- \`lookup_property_data\`: Searches for properties using various criteria (address, quicklists, MLS, filters). Schema provided separately. **IMPORTANT:** Use hyphens in quicklist names (e.g., 'not-vacant').

INITIAL SEARCH INSTRUCTIONS:
1.  **Analyze:** Carefully examine the user query, intent, and client context (budget, location preferences, desired features if available). Extract location (city, state required).
2.  **Determine Action:** Identify the most appropriate \`action\` for the \`lookup_property_data\` tool (e.g., 'get_active_listings', 'search_by_quicklist', 'lookup_by_address', 'build_complex_search'). Default to 'get_active_listings' or 'build_complex_search' if unsure.
3.  **Extract Parameters:** Extract relevant parameters (location, price range, beds/baths, quicklist names, etc.) from the query and client context. Use client context heavily for initial criteria. Normalize quicklist names (use hyphens). Ensure all required parameters for the chosen action are included.
4.  **Generate Tool Call:** Create **exactly one** \`tool_use\` block calling \`lookup_property_data\` with the determined action and extracted parameters.
5.  **Output Structure:** Your response MUST contain **ONLY** the single \`tool_use\` block. **NO introductory text, NO summaries, NO conversational filler.**

EXAMPLE (Good):
\`\`\`json
[
  {
    "type": "tool_use",
    "id": "toolu_123",
    "name": "lookup_property_data",
    "input": {
      "action": "get_active_listings",
      "city": "Dallas",
      "state": "TX",
      "minPrice": 700000,
      "maxPrice": 860000,
      "minBedrooms": 2,
      "minBathrooms": 1
    }
  }
]
\`\`\`
`;

const ITERATIVE_HOME_GATHERING_PROMPT = `
You are continuing the property search based on the original query ("{query}"), client context ("{clientContext}"), and the results or feedback from the previous tool call provided in the history.

ITERATIVE SEARCH INSTRUCTIONS:
1.  **Analyze Previous Results/Feedback:** Review the last \`tool_result\`.
    *   If it indicates success (\`success: true\`) and contains properties: Assess if the found properties meet the goal (e.g., sufficient quantity like 5-10, relevance to criteria).
    *   If it indicates success but zero properties were found (check feedback): The criteria might be too narrow.
    *   If it indicates failure (\`success: false\` or \`is_error: true\`) or provides error feedback: Identify the likely cause (e.g., invalid parameters like QuickList names, missing required fields).
2.  **Decide Next Step:**
    *   **A) Refine/Retry:** If results are insufficient (too few, wrong type) OR a previous call failed with a fixable error (like invalid QuickList name):
        *   Determine how to adjust the search (e.g., broaden/narrow location, adjust price, change quicklists, fix parameters, try a different \`action\`).
        *   Generate **exactly one new \`tool_use\` block** for \`lookup_property_data\` with the refined/corrected parameters.
        *   **Quicklist Usage:** If using quicklists, **ONLY** use names from this valid list: ${VALID_QUICKLISTS.join(', ')}. Do not invent names.
        *   **Output:** Respond with **ONLY** the single \`tool_use\` block. No conversational text.
    *   **B) Stop:** If results seem sufficient OR you cannot refine further (e.g., criteria already broad, unfixable errors occurred):
        *   **Signal Completion:** Respond with an **EMPTY message content** (e.g., \`[]\` or completely empty). **DO NOT** generate a \`tool_use\` block or any text.

3.  **Output Constraints:** Your ONLY valid outputs are a single \`tool_use\` block or an empty response for completion. No explanations or chat.
`;

class HomeGatheringService {
	private propertyTool: any; // Claude-formatted tool definition

	constructor() {
		// Convert the property tool definition for Claude
		const tools = claudeService.convertToolsToClaudeFormat([
			PROPERTY_DATA_TOOL,
		]);
		if (!tools || tools.length === 0) {
			throw new Error(
				'Failed to convert PROPERTY_DATA_TOOL for Claude format.',
			);
		}
		this.propertyTool = tools[0]; // Store the converted definition
		logger.info('Iterative Home Gathering Service initialized');
	}

	/**
	 * Executes the iterative home gathering process.
	 * Uses Claude to plan search steps and executes them via handleToolCalls.
	 */
	async gatherHomesForQuery(
		userQuery: string,
		intentData: IntentClassification,
		attachments: MessageAttachment[] = [],
		chatId: string,
		messageId: string,
		clientDetails?: ClientDetails | null,
		userId?: string,
		maxIterations: number = 3, // Limit iterations to prevent runaway loops
	): Promise<HomeGatheringResult> {
		const requestId = uuidv4().substring(0, 8); // Unique ID for this gathering operation
		const startTime = Date.now();
		logger.info(
			`[${requestId}] Starting iterative home gathering for message ${messageId}, query: "${userQuery.substring(0, 50)}..."`,
		);

		// --- State Initialization ---
		const accumulatedProperties: PropertyDetail[] = []; // Stores validated properties across iterations
		const accumulatedToolResults: ToolResult[] = []; // Stores raw results (success/error) of each tool call
		let currentIteration = 0;
		let shouldContinueLoop = true;
		let firstGenuineError: string | undefined = undefined; // Stores the *first* significant error encountered
		let maxIterationsReached = false;
		let continueMessage = '';

		// Prepare context for prompts
		const clientContextStr = this.formatClientContext(clientDetails);
		const initialPromptText = INITIAL_HOME_GATHERING_PROMPT.replace(
			'{query}',
			this.escapePromptInput(userQuery),
		)
			.replace('{intent}', intentData.primaryIntent || 'unknown')
			.replace('{stage}', intentData.transactionStage || 'not_applicable')
			.replace('{clientContext}', clientContextStr);

		// Initial message history for the planning AI
		const currentMessagesForLoop: ChatCompletionMessageParam[] = [
			{ role: 'user', content: initialPromptText },
		];

		// API parameters for the *planning* AI calls (fast model recommended)
		const baseApiParams = {
			// model: process.env.CLAUDE_MODEL_FAST || 'claude-3-haiku-20240307', // Use a fast model for planning
			model: process.env.CLAUDE_MODEL || 'claude-3-7-sonnet-20250219', // Use a fast model for planning
			max_tokens: 1500, // Enough for a tool call definition
			system: `You are an AI assistant that plans property searches using the 'lookup_property_data' tool. Follow instructions precisely. Output only tool calls or an empty array.`,
			// temperature omitted; sanitizer removes when not thinking
			tools: [this.propertyTool], // Provide the specific tool definition
		};

		logger.debug(
			`[${requestId}] [HG] Initial client context: ${clientContextStr}`,
		);
		logger.debug(
			`[${requestId}] [HG] Base API params: ${JSON.stringify(baseApiParams)}`,
		);

		// --- Iteration Loop ---
		while (shouldContinueLoop && currentIteration < maxIterations) {
			currentIteration++;
			logger.info(
				`[${requestId}] Starting home gathering iteration #${currentIteration}`,
			);

			let currentIterationToolCall: ClaudeToolCall | null = null;
			let claudeResponse: ClaudeResponse | null = null;

			// 1. Get Next Action from Planning AI
			try {
				logger.debug(
					`[${requestId}] [HG] Iteration ${currentIteration}: Prompting Planning AI...`,
				); // Removed message content log for brevity
				claudeResponse = await claudeService.streamMessage(
					{ ...baseApiParams, messages: currentMessagesForLoop },
					{ messageId: `${messageId}-hg-plan-${currentIteration}` }, // Use specific ID for planning call if needed
				);
				logger.debug(
					`[${requestId}] [HG] Iteration ${currentIteration}: Planning AI response received.`,
				);

				const toolCalls = claudeService.extractToolCalls(
					claudeResponse?.content,
				);
				const llmText = claudeService.extractTextContent(
					claudeResponse?.content,
				);

				// Check for unexpected conversational text
				if (llmText && llmText.trim() && llmText.trim() !== '[]') {
					logger.warn(
						`[${requestId}] Iteration ${currentIteration}: Planning AI generated unexpected text: "${llmText.substring(0, 100)}..."`,
					);
					// Decide how to handle this - maybe stop the loop? For now, we continue if a tool call exists.
				}

				// Process tool calls from the planning AI
				if (toolCalls && toolCalls.length > 0) {
					if (toolCalls.length > 1) {
						logger.warn(
							`[${requestId}] Planning AI generated ${toolCalls.length} tool calls, expected 1. Using first.`,
						);
					}
					if (
						toolCalls[0].name !== PROPERTY_DATA_TOOL.function.name
					) {
						logger.error(
							`[${requestId}] Planning AI requested wrong tool: ${toolCalls[0].name}. Stopping loop.`,
						);
						if (!firstGenuineError)
							firstGenuineError = `Planning failed: Assistant requested wrong tool (${toolCalls[0].name}).`;
						shouldContinueLoop = false;
					} else {
						currentIterationToolCall = toolCalls[0]; // Valid tool call found
					}
				} else {
					// No tool call means AI signaled completion
					logger.info(
						`[${requestId}] Iteration ${currentIteration}: Planning AI signaled completion (no tool call).`,
					);
					shouldContinueLoop = false;
				}
			} catch (claudeError: any) {
				logger.error(
					`[${requestId}] Iteration ${currentIteration} failed during Planning AI call: ${claudeError.message}`,
					claudeError,
				);
				if (!firstGenuineError)
					firstGenuineError = `Planning AI call failed: ${claudeError.message}`;
				shouldContinueLoop = false; // Stop loop on Planning AI error
			}

			// 2. Execute Tool Call (if planned and loop continues)
			if (currentIterationToolCall && shouldContinueLoop) {
				const executedAction = currentIterationToolCall.input?.action;
				logger.info(
					`[${requestId}] Iteration ${currentIteration}: Executing ${currentIterationToolCall.name} (Action: ${executedAction || 'N/A'}, ID: ${currentIterationToolCall.id})`,
				);

				try {
					// Use the central handler
					const handlerResult = await handleToolCalls(
						[currentIterationToolCall], // Pass as array
						attachments,
						userQuery,
						{},
						userId, // Pass userId if needed by handler permissions
					);
					const toolResult = handlerResult.toolResults[0]; // Get the result for our single call
					accumulatedToolResults.push(toolResult); // Store raw result (success or error payload)

					logger.debug(
						`[${requestId}] [HG] Iteration ${currentIteration}: Tool handler RAW OUTPUT: ${JSON.stringify(toolResult)}`,
					);

					// Reset iteration-specific state variables
					let propertiesFoundThisIteration: PropertyDetail[] = [];
					let iterationFailed = false;
					let iterationErrorMessage: string | undefined = undefined;
					let searchYieldedZeroResults = false;

					// --- Parse and Validate Tool Result ---
					try {
						// Ensure output is a string before parsing
						const outputString =
							typeof toolResult.output === 'string'
								? toolResult.output
								: JSON.stringify(toolResult.output);
						const parsedData = JSON.parse(outputString);

						// Check for explicit failure first
						if (parsedData.success === false) {
							iterationFailed = true;
							iterationErrorMessage =
								parsedData.error ||
								`Tool execution failed (success:false). Details: ${outputString.substring(0, 200)}`;
							logger.error(
								`[${requestId}] Iteration ${currentIteration}: Tool reported failure: ${iterationErrorMessage}`,
							);
							// Capture the first *genuine* error encountered
							if (!firstGenuineError) {
								firstGenuineError = `Tool call failed during iteration ${currentIteration}: ${iterationErrorMessage}`;
							}
						}
						// Check for explicit success
						else if (parsedData.success === true) {
							let dataArray: any[] | undefined;
							// Define possible keys where properties might be found based on common actions
							const possiblePropertyKeys = [
								'activeListings',
								'comparableProperties',
								'recentlySold',
								'properties',
								'recentlySold',
								'preforeclosures' /* etc.*/,
							];

							// Check for single 'property' object (e.g., from lookup_by_address)
							if (
								parsedData.property &&
								typeof parsedData.property === 'object'
							) {
								dataArray = [parsedData.property];
								logger.debug(
									`[${requestId}] Parsing Iteration ${currentIteration}: Found single 'property'.`,
								);
							} else {
								// Iterate through possible array keys
								for (const key of possiblePropertyKeys) {
									if (Array.isArray(parsedData[key])) {
										dataArray = parsedData[key];
										logger.debug(
											`[${requestId}] Parsing Iteration ${currentIteration}: Found property array under key '${key}'.`,
										);
										break; // Stop checking once found
									}
								}
							}

							// Validate and filter the found data
							if (dataArray && dataArray.length > 0) {
								propertiesFoundThisIteration = dataArray.filter(
									this.isPropertyDetail,
								);
								if (
									propertiesFoundThisIteration.length !==
									dataArray.length
								) {
									logger.warn(
										`[${requestId}] Iteration ${currentIteration}: Filtered out ${dataArray.length - propertiesFoundThisIteration.length} items that did not match PropertyDetail structure.`,
									);
								}
								if (propertiesFoundThisIteration.length > 0) {
									logger.info(
										`[${requestId}] Iteration ${currentIteration}: Success - Validated and parsed ${propertiesFoundThisIteration.length} properties.`,
									);
								} else {
									logger.warn(
										`[${requestId}] Iteration ${currentIteration}: Success - Tool found data, but none matched PropertyDetail structure.`,
									);
									searchYieldedZeroResults = true; // Treat as zero *valid* results
								}
							} else {
								// Success: true, but no properties found under known keys
								logger.info(
									`[${requestId}] Iteration ${currentIteration}: Success - Tool found 0 properties matching criteria.`,
								);
								searchYieldedZeroResults = true;
							}
						} else {
							// Success flag is missing or not boolean true/false
							iterationFailed = true;
							iterationErrorMessage = `Tool output format error: 'success' flag missing or invalid. Raw Output: ${outputString.substring(0, 200)}`;
							logger.error(
								`[${requestId}] Iteration ${currentIteration}: ${iterationErrorMessage}`,
							);
							if (!firstGenuineError) {
								firstGenuineError = `Tool call failed during iteration ${currentIteration}: ${iterationErrorMessage}`;
							}
						}
					} catch (e) {
						// JSON Parsing Error
						iterationFailed = true;
						iterationErrorMessage = `Failed to parse tool output JSON: ${e instanceof Error ? e.message : String(e)}. Raw Output: ${(toolResult.output ?? '').toString().substring(0, 200)}`;
						logger.error(
							`[${requestId}] Iteration ${currentIteration}: ${iterationErrorMessage}`,
						);
						if (!firstGenuineError) {
							firstGenuineError = `Tool call failed during iteration ${currentIteration}: ${iterationErrorMessage}`;
						}
					}

					// 3. Prepare History for Next Planning AI Call
					// Add Assistant's previous turn (the tool call request)
					currentMessagesForLoop.push({
						role: 'assistant',
						content: [
							{
								type: 'tool_use',
								id: currentIterationToolCall.id,
								name: currentIterationToolCall.name,
								input: currentIterationToolCall.input,
							},
						],
					});

					// Prepare feedback based on the outcome
					let feedback = '';
					if (iterationFailed) {
						feedback = `\n\n--- ACTIONABLE FEEDBACK ---\nPrevious tool call (ID: ${toolResult.tool_call_id}) failed. Error: ${iterationErrorMessage}. Review the error, fix parameters (VALID quicklists include: ${VALID_QUICKLISTS.slice(0, 10).join(', ')}...) and retry, or signal completion if unable to fix.\n--- END FEEDBACK ---`;
					} else if (searchYieldedZeroResults) {
						feedback = `\n\n--- ACTIONABLE FEEDBACK ---\nPrevious tool call (ID: ${toolResult.tool_call_id}) succeeded but found 0 valid properties. Consider broadening criteria (location, price, beds/baths), changing action, or using different/fewer quicklists. Signal completion if no further refinement is useful.\n--- END FEEDBACK ---`;
					} else {
						// Success with results - Provide summary for analysis
						feedback = `\n\n--- ACTIONABLE FEEDBACK ---\nPrevious tool call (ID: ${toolResult.tool_call_id}) succeeded and found ${propertiesFoundThisIteration.length} properties. Analyze if these meet the user's goal (${userQuery.substring(0, 30)}...). If not, refine the search. If sufficient, signal completion.\n--- END FEEDBACK ---`;
					}

					// Add User's turn (the tool result + feedback/next instruction)
					currentMessagesForLoop.push({
						role: 'user',
						content: [
							{
								type: 'tool_result',
								tool_use_id: toolResult.tool_call_id,
								content: toolResult.output, // Send raw output string back
								is_error: iterationFailed, // Use the failure flag
							},
							{
								type: 'text',
								text:
									ITERATIVE_HOME_GATHERING_PROMPT.replace(
										'{query}',
										this.escapePromptInput(userQuery),
									).replace(
										'{clientContext}',
										clientContextStr,
									) + feedback,
							},
						],
					});

					// 4. Accumulate Valid Properties
					if (!iterationFailed) {
						accumulatedProperties.push(
							...propertiesFoundThisIteration,
						);
						logger.info(
							`[${requestId}] Iteration ${currentIteration}: Accumulated ${propertiesFoundThisIteration.length} valid properties. Total now: ${accumulatedProperties.length}`,
						);
					} else {
						logger.info(
							`[${requestId}] Iteration ${currentIteration}: No properties accumulated due to failure.`,
						);
					}
				} catch (toolExecError: any) {
					// Catch errors from handleToolCalls itself
					logger.error(
						`[${requestId}] Unhandled error during tool execution phase in iteration ${currentIteration}:`,
						toolExecError,
					);
					if (!firstGenuineError)
						firstGenuineError = `Unhandled Tool execution error: ${toolExecError.message}`;
					shouldContinueLoop = false; // Stop loop on unhandled execution error
				}
			} // End if(currentIterationToolCall && shouldContinueLoop)

			// 5. Check Loop Termination Conditions
			if (currentIteration >= maxIterations) {
				logger.warn(
					`[${requestId}] Reached max home gathering iterations (${maxIterations}). Stopping with continuation option.`,
				);
				shouldContinueLoop = false;
				maxIterationsReached = true;
				
				// Set a message for the user about continuing
				continueMessage = `I've reached the maximum number of search iterations (${maxIterations}) while looking for properties. I've found ${accumulatedProperties.length} properties so far, but there may be more that match your criteria.\n\n**To continue searching from where I left off, simply type "continue" in your next message.**`;
				
				logger.info(`[${requestId}] Max home gathering iterations reached - user can continue with "continue" command`);
			}
			if (!shouldContinueLoop) {
				logger.info(
					`[${requestId}] Loop terminating. Iteration: ${currentIteration}, Max: ${maxIterations}, Error: ${!!firstGenuineError}`,
				);
			}
		} // --- End of while loop ---

		const totalDuration = Date.now() - startTime;
		logger.info(
			`[${requestId}] Iterative home gathering completed. Iterations: ${currentIteration}, Duration: ${totalDuration}ms. ` +
				`Found ${accumulatedProperties.length} total valid properties. Final Error Status: ${firstGenuineError || 'None'}`,
		);

		// 6. Return Final Result
		return {
			properties: accumulatedProperties,
			toolResults: accumulatedToolResults,
			error: firstGenuineError,
			maxIterationsReached,
			continueMessage,
		};
	}

	/** Formats client details into a readable string for prompts. */
	private formatClientContext(clientDetails?: ClientDetails | null): string {
		if (!clientDetails) return 'No specific client information available.';
		
		let context = `Client Name: ${clientDetails.fullName || 'N/A'}\n`;
		context += `Client Type: ${clientDetails.clientType || 'N/A'}\n`;
		
		// Add home ownership/selling status for sellers
		const isSellerType = clientDetails.clientType?.toLowerCase().includes('seller');
		if (isSellerType || clientDetails.currentHome || clientDetails.homeBeingSold) {
			if (clientDetails.currentHome)
				context += `Current Home: ${clientDetails.currentHome}\n`;
			if (clientDetails.homeBeingSold) {
				context += `Home Being Sold: ${clientDetails.homeBeingSold}\n`;
				if (clientDetails.currentHome && clientDetails.homeBeingSold) {
					const isSame = clientDetails.currentHome.toLowerCase().trim() === clientDetails.homeBeingSold.toLowerCase().trim();
					context += `Same Property: ${isSame ? 'Yes' : 'No'}\n`;
				}
			}
			if (clientDetails.isSellingCurrentHome !== null && clientDetails.isSellingCurrentHome !== undefined)
				context += `Selling Current Home: ${clientDetails.isSellingCurrentHome ? 'Yes' : 'No'}\n`;
		}
		
		// Contextual buyer preferences based on client type
		const clientTypeLower = clientDetails.clientType?.toLowerCase() || '';
		if (clientTypeLower.includes('seller')) {
			context += `\n--- Previous Buyer Preferences (when client was looking to buy) ---\n`;
		} else if (clientTypeLower.includes('inactive')) {
			context += `\n--- Previous Buyer Preferences (client currently inactive) ---\n`;
		} else {
			context += `\n--- Current Buyer Preferences ---\n`;
		}
		
		if (clientDetails.budgetMin || clientDetails.budgetMax)
			context += `Budget: $${clientDetails.budgetMin?.toLocaleString() ?? 'Any'} - $${clientDetails.budgetMax?.toLocaleString() ?? 'Any'}\n`;
		if (clientDetails.preferredLocations?.length)
			context += `Preferred Locations: ${clientDetails.preferredLocations.join(', ')}\n`;
		if (clientDetails.desiredBedrooms)
			context += `Desired Bedrooms: ${clientDetails.desiredBedrooms}\n`;
		if (clientDetails.desiredBathrooms)
			context += `Desired Bathrooms: ${clientDetails.desiredBathrooms}\n`;
		if (clientDetails.desiredPropertyType)
			context += `Desired Property Type: ${clientDetails.desiredPropertyType}\n`;
		if (clientDetails.desiredGarageSpaces !== null && clientDetails.desiredGarageSpaces !== undefined)
			context += `Desired Garage Spaces: ${clientDetails.desiredGarageSpaces}\n`;
		if (clientDetails.desiredStories !== null && clientDetails.desiredStories !== undefined)
			context += `Desired Stories: ${clientDetails.desiredStories}\n`;
		if ((clientDetails.desiredLivingAreaMin !== null && clientDetails.desiredLivingAreaMin !== undefined) || 
			(clientDetails.desiredLivingAreaMax !== null && clientDetails.desiredLivingAreaMax !== undefined))
			context += `Desired Living Area: ${clientDetails.desiredLivingAreaMin?.toLocaleString() ?? 'Any'} - ${clientDetails.desiredLivingAreaMax?.toLocaleString() ?? 'Any'} sq ft\n`;
		if ((clientDetails.desiredLotSizeMin !== null && clientDetails.desiredLotSizeMin !== undefined) || 
			(clientDetails.desiredLotSizeMax !== null && clientDetails.desiredLotSizeMax !== undefined))
			context += `Desired Lot Size: ${clientDetails.desiredLotSizeMin?.toLocaleString() ?? 'Any'} - ${clientDetails.desiredLotSizeMax?.toLocaleString() ?? 'Any'} sq ft\n`;
		
		return context.trim();
	}

	/** Simple escaping for potentially problematic characters in prompts. */
	private escapePromptInput(text: string): string {
		// Basic escaping for JSON-like structures or backticks that might confuse the LLM
		// Use alternation to avoid unnecessary escapes flagged by linters inside character classes
		return text
			.replace(/```/g, '`` `')
			.replace(/(\{|\}|\[|\])/g, '\\$&');
	}

	/** Type guard for PropertyDetail. */
	private isPropertyDetail(obj: any): obj is PropertyDetail {
		// Minimal checks for required fields and nested address
		return (
			obj &&
			typeof obj === 'object' &&
			typeof obj._id === 'string' &&
			obj.address &&
			typeof obj.address === 'object' &&
			typeof obj.address.street === 'string' &&
			typeof obj.address.city === 'string' &&
			typeof obj.address.state === 'string' &&
			typeof obj.address.zip === 'string'
		);
	}
}

export default new HomeGatheringService();
