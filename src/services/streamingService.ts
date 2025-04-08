/**
 * @file StreamingService.ts
 * Enhanced service for handling Claude API streaming with proper knowledge integration
 */

import { Message, MessageStatus, MessagePhase } from '../models/message.model';
import { Chat } from '../models/chat.model';
import logger from '../lib/logger';
import websocketService from '../services/websocketService';
import { ClaudeToolCall, ToolCallPosition, StreamingOptions } from './ai/types';
import { KnowledgeSource } from '../models/message.model';
import { claudeService } from './ai/claudeService';
import { processToolResults, processGatheredKnowledge, extractKnowledgeSources, extractKnowledgeSummary } from './ai/assistantService';

/**
 * Get relevant keywords for a tool based on its name and input
 */
function getToolKeywords(toolName: string, toolInput: any): string[] {
  const keywords = [];

  // Base keywords based on tool name
  switch (toolName) {
    case 'lookup_property_data':
      keywords.push(
        'property',
        'listing',
        'house',
        'home',
        'search',
        'find',
      );

      // Add more specific keywords based on the action
      if (toolInput?.action === 'get_active_listings') {
        keywords.push(
          'active listings',
          'available homes',
          'properties for sale',
        );
      } else if (toolInput?.propertyId) {
        keywords.push('property details', 'listing details');
      }
      break;

    case 'manage_client_information':
      keywords.push(
        'client',
        'update',
        'information',
        'details',
        'profile',
      );

      if (toolInput?.action === 'update_client_details') {
        keywords.push('update client', 'change client information');
      } else if (toolInput?.action === 'get_client_details') {
        keywords.push('client details', 'client information');
      }
      break;

    case 'retrieve_document_content':
      keywords.push('document', 'file', 'content', 'read');
      break;

    case 'generate_ui_controls':
      keywords.push('interface', 'controls', 'buttons', 'form');
      break;
  }

  // Add additional keywords from the tool input
  if (toolInput) {
    // Extract action keywords
    if (toolInput.action) {
      keywords.push(toolInput.action.replace(/_/g, ' '));
    }

    // For search-related tools, include search parameters
    if (toolName === 'lookup_property_data') {
      if (toolInput.city) keywords.push(toolInput.city);
      if (toolInput.state) keywords.push(toolInput.state);
      if (toolInput.minPrice || toolInput.maxPrice)
        keywords.push('price range');
      if (toolInput.minBedrooms) keywords.push('bedrooms');
      if (toolInput.minBathrooms) keywords.push('bathrooms');
    }
  }

  return [...new Set(keywords)]; // Remove duplicates
}

class StreamingService {
  /**
   * Cache for active streaming sessions to reduce DB load
   * Enhanced with consistent knowledge storage
   */
  public activeStreams = new Map<
    string,
    {
      messageId: string;
      sequence: number;
      text: string;
      toolCalls: ClaudeToolCall[];
      toolCallPositions: ToolCallPosition[];
      status: MessageStatus;
      phase: MessagePhase;
      knowledgeSources?: KnowledgeSource[];
      knowledgeProgress?: number;
      knowledgeSummary?: string;
      gatheredKnowledge?: string;
      knowledgeComplete?: boolean;
      lastDbUpdate: number;
    }
  >();

  /**
   * Track streaming phases by message ID
   */
  private streamingPhases = new Map<
    string,
    'thinking' | 'knowledge' | 'knowledge_deep' | 'synthesizing' | 'response'
  >();

  /**
   * Track knowledge gathering completion state to prevent race conditions
   */
  private knowledgeGatheringComplete = new Map<string, boolean>();

  /**
   * Manage promises for knowledge gathering completion
   */
  private knowledgeCompletionPromises = new Map<string, Promise<void>>();
  private knowledgeCompletionResolvers = new Map<string, () => void>();

  /**
   * Constants for optimization
   */ 
  private readonly DB_UPDATE_INTERVAL = 500; // ms between DB updates
  private readonly DB_UPDATE_THRESHOLD = 100; // character change threshold for DB update
  private readonly KNOWLEDGE_WAIT_TIMEOUT = 30000; // Max time to wait for knowledge (30 seconds)

  /**
   * Calculate appropriate positions for tool calls in text content
   * @param messageId The message ID
   * @param fullText The current full text of the message
   * @param toolCalls The array of tool calls to position
   * @returns An array of tool call positions
   */
  private calculateToolCallPositions(
    messageId: string,
    fullText: string,
    toolCalls: ClaudeToolCall[],
  ): ToolCallPosition[] {
    try {
      // Check if we already have position information
      const stream = this.activeStreams.get(messageId);
      if (!stream) return [];

      const existingPositions = stream.toolCallPositions || [];

      // If we already have positions for all tool calls, preserve them
      if (
        existingPositions.length === toolCalls.length &&
        toolCalls.every((tc) =>
          existingPositions.some(
            (pos) =>
              pos.id === tc.id &&
              typeof pos.position === 'number',
          ),
        )
      ) {
        logger.debug(
          `[STREAM] Using existing positions for ${toolCalls.length} tool calls in message ${messageId}`,
        );
        return existingPositions;
      }

      // Map to track assigned positions by tool call ID
      const positionMap = new Map<string, number>();
      existingPositions.forEach((pos) => {
        if (pos.id && typeof pos.position === 'number') {
          positionMap.set(pos.id, pos.position);
        }
      });

      // Get the current text content
      if (!fullText) {
        logger.warn(
          `[STREAM] No text content available for position calculation in message ${messageId}`,
        );
        return existingPositions;
      }

      logger.info(
        `[STREAM] Calculating positions for ${toolCalls.length} tool calls in message ${messageId}`,
      );

      // Analyze text to find logical break points (paragraphs, sections)
      const paragraphs = fullText
        .split('\n\n')
        .filter((p) => p.trim().length > 0);

      // Strategy 1: Look for explicit tool mentions or keywords in paragraphs
      toolCalls.forEach((tool) => {
        // Skip if we already have a position for this tool
        if (positionMap.has(tool.id)) return;

        // Tool-specific keywords to look for
        const toolKeywords = getToolKeywords(tool.name, tool.input);

        // Check each paragraph for keyword matches
        for (const paragraph of paragraphs) {
          // Calculate the absolute position of this paragraph in the full text
          const paragraphStart = fullText.indexOf(paragraph);
          if (paragraphStart === -1) continue;

          // Check if this paragraph mentions the tool or has relevant keywords
          const keywordMatch = toolKeywords.some((keyword) =>
            paragraph.toLowerCase().includes(keyword.toLowerCase()),
          );

          if (keywordMatch) {
            // Position the tool at the end of this paragraph
            const position = paragraphStart + paragraph.length;
            positionMap.set(tool.id, position);
            logger.debug(
              `[STREAM] Positioned tool ${tool.name} (${tool.id}) at position ${position} based on keyword match`,
            );
            break;
          }
        }
      });

      // Strategy 2: Use tool sequence for remaining unpositioned tools
      let remainingTools = toolCalls.filter(
        (tool) => !positionMap.has(tool.id),
      );

      if (remainingTools.length > 0) {
        logger.debug(
          `[STREAM] Positioning ${remainingTools.length} remaining tools based on sequence`,
        );

        // Sort tools by their sequence if available
        remainingTools = remainingTools.sort((a, b) => {
          const seqA =
            a.sequence !== undefined
              ? a.sequence
              : Number.MAX_SAFE_INTEGER;
          const seqB =
            b.sequence !== undefined
              ? b.sequence
              : Number.MAX_SAFE_INTEGER;
          return seqA - seqB;
        });

        // Distribute remaining tools evenly throughout the content
        if (paragraphs.length >= remainingTools.length) {
          // If we have enough paragraphs, place tools after appropriate paragraphs
          remainingTools.forEach((tool, index) => {
            // Calculate which paragraph should get this tool
            const paragraphIndex = Math.floor(
              ((paragraphs.length - 1) * (index + 1)) /
                (remainingTools.length + 1),
            );
            const paragraph = paragraphs[paragraphIndex];

            // Find the position after this paragraph
            const paragraphStart = fullText.indexOf(paragraph);
            if (paragraphStart !== -1) {
              const position = paragraphStart + paragraph.length;
              positionMap.set(tool.id, position);
              logger.debug(
                `[STREAM] Positioned tool ${tool.name} (${tool.id}) at position ${position} after paragraph ${paragraphIndex + 1}`,
              );
            }
          });
        } else {
          // For messages with few paragraphs, distribute tools throughout the text
          remainingTools.forEach((tool, index) => {
            const position = Math.floor(
              (fullText.length * (index + 1)) /
                (remainingTools.length + 1),
            );
            positionMap.set(tool.id, position);
            logger.debug(
              `[STREAM] Positioned tool ${tool.name} (${tool.id}) at position ${position} based on text distribution`,
            );
          });
        }
      }

      // Convert the position map back to an array of ToolCallPosition objects
      const updatedPositions: ToolCallPosition[] = toolCalls.map(
        (tool) => {
          // Use existing position if available, otherwise use calculated position
          const existingPos = existingPositions.find(
            (pos) => pos.id === tool.id,
          );
          const position = positionMap.get(tool.id);

          return {
            id: tool.id,
            name: tool.name,
            position:
              position !== undefined
                ? position
                : existingPos?.position || 0,
            placeholder: `[TOOL_CALL:${tool.id}]`,
          };
        },
      );

      logger.info(
        `[STREAM] Calculated positions for ${updatedPositions.length} tool calls in message ${messageId}`,
      );
      return updatedPositions;
    } catch (error) {
      logger.error(
        `[STREAM] Error calculating tool call positions: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return [];
    }
  }

  /**
   * Initialize a new streaming session with enhanced knowledge tracking
   */
  async initializeStream(
    chatId: string,
    initialPhase:
      | 'thinking'
      | 'knowledge'
      | 'knowledge_deep'
      | 'response' = 'thinking',
  ): Promise<Message> {
    logger.info(
      `[STREAM] Initializing new streaming session for chat ${chatId} in ${initialPhase} phase`,
    );

    try {
      // Map the initial phase to MessagePhase enum
      let messagePhase: MessagePhase;
      let initialStatus: MessageStatus;

      switch (initialPhase) {
        case 'knowledge':
          messagePhase = MessagePhase.KNOWLEDGE;
          initialStatus = MessageStatus.GATHERING;
          break;
        case 'knowledge_deep':
          messagePhase = MessagePhase.KNOWLEDGE_DEEP;
          initialStatus = MessageStatus.GATHERING_DEEP;
          break;
        case 'response':
          messagePhase = MessagePhase.RESPONSE;
          initialStatus = MessageStatus.STREAMING;
          break;
        case 'thinking':
        default:
          messagePhase = MessagePhase.THINKING;
          initialStatus = MessageStatus.THINKING;
          break;
      }

      // Create the bot message with appropriate initial state
      const message = await Message.create({
        chatId,
        text: '',
        isBot: true,
        status: initialStatus,
        phase: messagePhase,
        streamSequence: 0,
        streamComplete: false,
        processingComplete: false,
        toolCalls: [],
        toolCallPositions: [],
        toolResults: [],
        knowledgeSources: [],
        knowledgeProgress: 0,
        knowledgeSummary:
          initialPhase === 'knowledge'
            ? 'Starting knowledge gathering...'
            : undefined,
      });

      // Update the chat's active streaming ID
      await Chat.update(
        {
          activeStreamingId: message.id,
          lastActivity: new Date(),
        },
        { where: { id: chatId } },
      );

      // Initialize stream cache
      this.activeStreams.set(message.id, {
        messageId: message.id,
        sequence: 0,
        text: '',
        toolCalls: [],
        toolCallPositions: [],
        status: initialStatus,
        phase: messagePhase,
        knowledgeProgress: 0,
        knowledgeComplete: false,
        lastDbUpdate: Date.now(),
      });

      // Set up promise for knowledge completion
      if (initialPhase === 'knowledge' || initialPhase === 'knowledge_deep') {
        // Initialize knowledge completion tracking for this message
        this.knowledgeGatheringComplete.set(message.id, false);
        
        // Set up a promise to coordinate knowledge completion
        const completionPromise = new Promise<void>(resolve => {
          this.knowledgeCompletionResolvers.set(message.id, resolve);
        });
        
        // Store the promise for later awaiting
        this.knowledgeCompletionPromises.set(message.id, completionPromise);
      }

      // Track phase
      this.streamingPhases.set(message.id, initialPhase);

      // Emit initial state via WebSocket with enhanced phase information
      websocketService.emitMessageUpdate(chatId, message.id, {
        status: initialStatus,
        phase: messagePhase,
        text: '',
        sequence: 0,
        knowledgePhase:
          initialPhase === 'knowledge' ||
          initialPhase === 'knowledge_deep',
        knowledgeProgress: 0,
        knowledgeSummary:
          initialPhase === 'knowledge'
            ? 'Starting knowledge gathering...'
            : undefined,
      });

      logger.info(
        `[STREAM] Initialized message ${message.id} for chat ${chatId} in ${initialPhase} phase (${messagePhase})`,
      );
      return message;
    } catch (error) {
      logger.error(
        `[STREAM] Error initializing stream for chat ${chatId}:`,
        error,
      );
      throw error;
    }
  }

  /**
   * Wait for knowledge gathering to complete for a message
   * This is critical to prevent race conditions between knowledge gathering and response generation
   */
  async waitForKnowledgeCompletion(messageId: string): Promise<boolean> {
    try {
      // Check if knowledge gathering is needed for this message
      const knowledgePromise = this.knowledgeCompletionPromises.get(messageId);
      if (!knowledgePromise) {
        logger.info(`[STREAM] No knowledge gathering in progress for message ${messageId}`);
        return true; // No knowledge gathering needed, continue immediately
      }

      logger.info(`[STREAM] Waiting for knowledge gathering to complete for message ${messageId}`);
      
      // Wait for knowledge completion with timeout
      const timeoutPromise = new Promise<boolean>((resolve) => {
        setTimeout(() => {
          logger.warn(`[STREAM] Knowledge gathering timed out for message ${messageId}`);
          resolve(false);
        }, this.KNOWLEDGE_WAIT_TIMEOUT);
      });

      // Wait for either completion or timeout
      const result = await Promise.race([
        knowledgePromise.then(() => true),
        timeoutPromise
      ]);

      // Get knowledge completion status from map (should be true if promise resolved)
      const isComplete = this.knowledgeGatheringComplete.get(messageId) || result;
      
      if (isComplete) {
        logger.info(`[STREAM] Knowledge gathering successfully completed for message ${messageId}`);
      } else {
        logger.warn(`[STREAM] Knowledge gathering did not complete properly for message ${messageId}`);
      }
      
      return isComplete;
    } catch (error) {
      logger.error(`[STREAM] Error waiting for knowledge completion: ${error}`);
      return false;
    }
  }

  /**
   * Transition between knowledge phases for more granular updates
   */
  async transitionKnowledgePhase(
    messageId: string,
    chatId: string,
    toPhase: 'knowledge' | 'knowledge_deep' | 'synthesizing',
    progressPercentage: number,
    phaseLabel?: string,
  ): Promise<void> {
    try {
      logger.info(
        `[STREAM] Transitioning message ${messageId} to knowledge phase: ${toPhase} (${progressPercentage}%)`,
      );

      // Update phase tracking
      const stream = this.activeStreams.get(messageId);
      if (stream) {
        // Map the phase string to MessageStatus and MessagePhase
        let newStatus: MessageStatus;
        let newPhase: MessagePhase;

        switch (toPhase) {
          case 'knowledge':
            newStatus = MessageStatus.GATHERING;
            newPhase = MessagePhase.KNOWLEDGE;
            break;
          case 'knowledge_deep':
            newStatus = MessageStatus.GATHERING_DEEP;
            newPhase = MessagePhase.KNOWLEDGE_DEEP;
            break;
          case 'synthesizing':
            newStatus = MessageStatus.SYNTHESIZING;
            newPhase = MessagePhase.KNOWLEDGE;
            break;
          default:
            newStatus = MessageStatus.GATHERING;
            newPhase = MessagePhase.KNOWLEDGE;
        }

        // Update the stream cache
        stream.status = newStatus;
        stream.phase = newPhase;
        stream.knowledgeProgress = progressPercentage;
        this.activeStreams.set(messageId, stream);
      }

      // Update stream phase
      this.streamingPhases.set(messageId, toPhase);

      // Update the message in the database
      await Message.update(
        {
          status:
            toPhase === 'synthesizing'
              ? MessageStatus.SYNTHESIZING
              : toPhase === 'knowledge_deep'
                ? MessageStatus.GATHERING_DEEP
                : MessageStatus.GATHERING,
          phase:
            toPhase === 'knowledge_deep'
              ? MessagePhase.KNOWLEDGE_DEEP
              : MessagePhase.KNOWLEDGE,
          knowledgeProgress: progressPercentage,
          knowledgeSummary: phaseLabel
            ? `${phaseLabel}: ${progressPercentage}% complete`
            : undefined,
        },
        { where: { id: messageId } },
      );

      // Emit phase transition to frontend
      websocketService.emitMessageUpdate(chatId, messageId, {
        status:
          toPhase === 'synthesizing'
            ? MessageStatus.SYNTHESIZING
            : toPhase === 'knowledge_deep'
              ? MessageStatus.GATHERING_DEEP
              : MessageStatus.GATHERING,
        phase:
          toPhase === 'knowledge_deep'
            ? MessagePhase.KNOWLEDGE_DEEP
            : MessagePhase.KNOWLEDGE,
        knowledgePhase: true,
        knowledgeProgress: progressPercentage,
        knowledgeSummary: phaseLabel
          ? `${phaseLabel}: ${progressPercentage}% complete`
          : undefined,
      });

      logger.info(
        `[STREAM] Transition complete for message ${messageId}, now in ${toPhase} phase at ${progressPercentage}%`,
      );
    } catch (error) {
      logger.error(
        `[STREAM] Error transitioning knowledge phase for message ${messageId}:`,
        error,
      );
    }
  }

  /**
   * Update knowledge sources during gathering phase
   */
  async updateKnowledgeSources(
    messageId: string,
    chatId: string,
    knowledgeSources: KnowledgeSource[],
    progressPercentage?: number,
  ): Promise<void> {
    try {
      logger.info(
        `[STREAM] Updating knowledge sources for message ${messageId} (${knowledgeSources.length} sources)`,
      );

      // Get current message to merge knowledge sources
      const message = await Message.findByPk(messageId);
      if (!message) {
        logger.error(
          `[STREAM] Message ${messageId} not found for knowledge source update`,
        );
        return;
      }

      // Merge existing sources with new ones
      const currentSources = message.knowledgeSources || [];
      const updatedSources = [...currentSources];

      // Add only new sources that don't already exist by ID
      const existingIds = new Set(currentSources.map((s: any) => s.id));
      for (const source of knowledgeSources) {
        if (!existingIds.has(source.id)) {
          updatedSources.push(source);
          existingIds.add(source.id);
        }
      }

      // Update message with new sources
      const updateData: any = {
        knowledgeSources: updatedSources,
      };

      // Also update progress if provided
      if (progressPercentage !== undefined) {
        updateData.knowledgeProgress = progressPercentage;
      }

      await Message.update(updateData, { where: { id: messageId } });

      // Update stream cache if it exists
      const stream = this.activeStreams.get(messageId);
      if (stream) {
        stream.knowledgeSources = updatedSources;
        if (progressPercentage !== undefined) {
          stream.knowledgeProgress = progressPercentage;
        }
        this.activeStreams.set(messageId, stream);
      }

      // Emit update to frontend with source count
      websocketService.emitMessageUpdate(chatId, messageId, {
        knowledgeSourceCount: updatedSources.length,
        knowledgeProgress:
          progressPercentage !== undefined
            ? progressPercentage
            : message.knowledgeProgress,
        knowledgePhase: true,
        // Send the new sources only, not all sources (to reduce payload size)
        newKnowledgeSources: knowledgeSources,
      });

      logger.info(
        `[STREAM] Updated knowledge sources for message ${messageId}, now has ${updatedSources.length} total sources`,
      );
    } catch (error) {
      logger.error(
        `[STREAM] Error updating knowledge sources for message ${messageId}:`,
        error,
      );
    }
  }

  /**
   * Transition from knowledge to response phase with enhanced data handling
   * Ensures all knowledge is properly preserved during the transition
   * And signals knowledge completion for waiting processes
   *
   * @param messageId - ID of the message being transitioned
   * @param chatId - ID of the chat containing the message
   * @param knowledgeSummary - Optional summary of the gathered knowledge
   */
  async transitionToResponsePhase(
    messageId: string,
    chatId: string,
    knowledgeSummary?: string,
  ): Promise<void> {
    try {
      logger.info(
        `[STREAM] Transitioning message ${messageId} from knowledge to response phase`,
      );

      // Get existing message to preserve ALL knowledge data
      const existingMessage = await Message.findByPk(messageId);
      if (!existingMessage) {
        logger.warn(
          `[STREAM] Message ${messageId} not found for transition`,
        );
        return;
      }

      // Preserve existing knowledge data
      const existingKnowledge = existingMessage.gatheredKnowledge || '';
      const existingSources = existingMessage.knowledgeSources || [];
      const existingSummary = existingMessage.knowledgeSummary || '';
      const existingToolResults =
        existingMessage.knowledgeToolResults || [];

      // Use provided summary or existing one
      const finalSummary =
        knowledgeSummary ||
        existingSummary ||
        'Knowledge gathering complete';

      // Ensure we log the current knowledge state
      logger.info(
        `[STREAM] Message ${messageId} has gathered ${existingKnowledge.length} chars of knowledge, ${existingSources.length} sources, and ${existingToolResults.length} tool results`,
      );

      // Update stream status if it exists
      const stream = this.activeStreams.get(messageId);
      if (stream) {
        stream.status = MessageStatus.FORMING;
        stream.phase = MessagePhase.RESPONSE;
        stream.knowledgeSummary = finalSummary;
        stream.knowledgeSources = existingSources;
        stream.gatheredKnowledge = existingKnowledge;
        stream.knowledgeComplete = true;
        this.activeStreams.set(messageId, stream);

        logger.info(
          `[STREAM] Updated stream cache with knowledge: ${existingKnowledge.substring(0, 100)}...`,
        );
      }

      // Update phase 
      this.streamingPhases.set(messageId, 'response');
      
      // Mark knowledge gathering as complete
      this.knowledgeGatheringComplete.set(messageId, true);
      
      // Signal knowledge completion to any waiting processes
      const resolver = this.knowledgeCompletionResolvers.get(messageId);
      if (resolver) {
        logger.info(`[STREAM] Signaling knowledge completion for message ${messageId}`);
        resolver();
        // Clean up
        this.knowledgeCompletionResolvers.delete(messageId);
      }

      // Update message in database with comprehensive knowledge data
      await Message.update(
        {
          knowledgeSummary: finalSummary,
          gatheredKnowledge: existingKnowledge,
          knowledgeSources: existingSources,
          knowledgeToolResults: existingToolResults,
          knowledgeProgress: 100, // Knowledge gathering complete
          status: MessageStatus.FORMING,
          phase: MessagePhase.RESPONSE,
        },
        { where: { id: messageId } },
      );

      // Enhanced: Emit comprehensive update with all knowledge data for frontend display
      // Include explicit flags to ensure it's shown in dropdown
      websocketService.emitMessageUpdate(chatId, messageId, {
        status: MessageStatus.FORMING,
        phase: MessagePhase.RESPONSE,
        knowledgeProgress: 100,
        knowledgeSummary: finalSummary,
        gatheredKnowledge: existingKnowledge,
        knowledgeSources: existingSources,
        knowledgeToolResults: existingToolResults,
        knowledgePhase: true, // Flag that this contains knowledge data
        isComplete: true, // Flag that knowledge gathering is complete
        visibleInDropdown: true, // Flag to ensure it's displayed in dropdown
        hasKnowledge: existingKnowledge.length > 0, // Explicit flag for frontend
      });

      // Emit a dedicated knowledge data event to ensure frontend displays it
      websocketService.emitToChat(chatId, 'message:knowledge_complete', {
        messageId,
        chatId,
        phase: 'knowledge',
        summary: finalSummary,
        sources: existingSources.length,
        hasKnowledge: true,
        timestamp: Date.now(),
      });

      // Small delay for UI transition
      await new Promise((resolve) => setTimeout(resolve, 500));

      // Update to streaming status
      await Message.update(
        {
          status: MessageStatus.STREAMING,
          phase: MessagePhase.RESPONSE,
        },
        { where: { id: messageId } },
      );

      // Update the message status for response phase
      websocketService.emitMessageUpdate(chatId, messageId, {
        status: MessageStatus.STREAMING,
        phase: MessagePhase.RESPONSE,
        // Knowledge data still included
        knowledgeProgress: 100,
        knowledgeSummary: finalSummary,
        gatheredKnowledge: existingKnowledge,
        knowledgeSources: existingSources,
        knowledgeToolResults: existingToolResults,
        knowledgePhase: false, // Changed to false since we're no longer in knowledge phase
        hasKnowledgeData: true, // Separate flag for presence of knowledge data
        visibleInDropdown: true,
        hasKnowledge: true,
      });

      logger.info(
        `[STREAM] Transition complete for message ${messageId}, now in response phase with ${existingSources.length} knowledge sources and ${existingKnowledge.length} chars of knowledge`,
      );
    } catch (error) {
      logger.error(
        `[STREAM] Error transitioning phases for message ${messageId}:`,
        error instanceof Error ? error.message : 'Unknown error',
      );
      logger.error(
        `[STREAM] Stack trace:`,
        error instanceof Error && error.stack
          ? error.stack
          : 'No stack trace available',
      );

      // Try to handle the error gracefully
      try {
        // Still try to update the message status even if an error occurred
        await Message.update(
          {
            status: MessageStatus.STREAMING, // Move to streaming anyway
            phase: MessagePhase.RESPONSE, // Move to response phase
            knowledgeProgress: 100, // Mark as complete
          },
          { where: { id: messageId } },
        );

        // Emit basic status update
        websocketService.emitMessageUpdate(chatId, messageId, {
          status: MessageStatus.STREAMING,
          phase: MessagePhase.RESPONSE,
          knowledgePhase: false,
          hasKnowledgeData: true,
        });

        logger.info(
          `[STREAM] Completed basic transition for message ${messageId} despite error`,
        );

        // Signal knowledge completion even on error to avoid deadlocks
        const resolver = this.knowledgeCompletionResolvers.get(messageId);
        if (resolver) {
          logger.info(`[STREAM] Signaling knowledge completion after error for message ${messageId}`);
          resolver();
          this.knowledgeCompletionResolvers.delete(messageId);
        }
      } catch (fallbackError) {
        logger.error(
          `[STREAM] Error in fallback transition handling: ${fallbackError}`,
        );
      }
    }
  }

  /**
   * Get gathered knowledge for a message with robust error handling
   * Used to provide knowledge to the response generation phase
   */
  async getGatheredKnowledge(messageId: string): Promise<{
    gatheredKnowledge: string;
    knowledgeSummary: string;
    knowledgeSources: KnowledgeSource[];
  }> {
    try {
      logger.info(`[STREAM] Getting gathered knowledge for message ${messageId}`);
      
      // First check in active streams cache for freshest data
      const stream = this.activeStreams.get(messageId);
      if (stream && stream.gatheredKnowledge) {
        logger.info(`[STREAM] Found knowledge in stream cache: ${stream.gatheredKnowledge.substring(0, 100)}...`);
        return {
          gatheredKnowledge: stream.gatheredKnowledge,
          knowledgeSummary: stream.knowledgeSummary || '',
          knowledgeSources: stream.knowledgeSources || [],
        };
      }
      
      // If not in cache or incomplete, get from database
      const message = await Message.findByPk(messageId);
      if (message && message.gatheredKnowledge) {
        logger.info(`[STREAM] Found knowledge in database: ${message.gatheredKnowledge.substring(0, 100)}...`);
        return {
          gatheredKnowledge: message.gatheredKnowledge,
          knowledgeSummary: message.knowledgeSummary || '',
          knowledgeSources: message.knowledgeSources || [],
        };
      }
      
      // No knowledge found
      logger.warn(`[STREAM] No knowledge found for message ${messageId}`);
      return {
        gatheredKnowledge: '',
        knowledgeSummary: '',
        knowledgeSources: [],
      };
    } catch (error) {
      logger.error(`[STREAM] Error getting gathered knowledge: ${error}`);
      return {
        gatheredKnowledge: '',
        knowledgeSummary: '',
        knowledgeSources: [],
      };
    }
  }

  /**
   * Handle text chunks from Claude API with position information
   */
  handleTextChunk(
    messageId: string,
    chatId: string,
    chunk: string,
    fullText: string,
    position?: number,
  ): void {
    try {
      // Get or initialize stream data
      const stream = this.activeStreams.get(messageId) || {
        messageId,
        sequence: 0,
        text: '',
        toolCalls: [],
        toolCallPositions: [],
        status: MessageStatus.STREAMING,
        phase: MessagePhase.RESPONSE, // Adding the required phase property
        lastDbUpdate: 0,
      };

      // Update sequence and text
      stream.sequence++;
      stream.text = fullText;

      // If we have tool calls and new text has arrived, recalculate positions
      if (stream.toolCalls.length > 0 && fullText.length > 0) {
        // This is the new method call
        stream.toolCallPositions = this.calculateToolCallPositions(
          messageId,
          fullText,
          stream.toolCalls,
        );

        // If positions were calculated, emit them to the client
        if (stream.toolCallPositions.length > 0) {
          websocketService.emitMessageUpdate(chatId, messageId, {
            status: stream.status,
            text: fullText,
            toolCallPositions: stream.toolCallPositions,
          });
        }
      }

      // If first chunk, transition from thinking to streaming
      if (
        stream.sequence === 1 &&
        stream.status === MessageStatus.THINKING
      ) {
        stream.status = MessageStatus.STREAMING;
        this._updateMessageStatus(
          messageId,
          chatId,
          MessageStatus.STREAMING,
        );
      }

      // Always emit via WebSocket for real-time updates
      websocketService.emitStreamChunk(
        chatId,
        messageId,
        chunk,
        fullText,
        stream.sequence,
        position, // Include position information in WebSocket event
      );

      // Decide if DB update is needed based on time and content change
      const now = Date.now();
      const timeSinceLastUpdate = now - stream.lastDbUpdate;
      const contentChangeSize =
        fullText.length -
        (this.activeStreams.get(messageId)?.text.length || 0);

      const shouldUpdateDb =
        timeSinceLastUpdate > this.DB_UPDATE_INTERVAL ||
        contentChangeSize > this.DB_UPDATE_THRESHOLD ||
        stream.sequence <= 2; // Always update for first few chunks

      if (shouldUpdateDb) {
        this._updateMessageContent(
          messageId,
          chatId,
          fullText,
          stream.sequence,
          position,
        );
        stream.lastDbUpdate = now;
      }

      // Update cache
      this.activeStreams.set(messageId, stream);
    } catch (error) {
      logger.error(
        `[STREAM] Error handling text chunk for message ${messageId}:`,
        error,
      );
    }
  }

  /**
   * Handle tool call events from Claude API with position tracking
   */
  handleToolCall(
    messageId: string,
    chatId: string,
    toolCall: ClaudeToolCall & { position?: number },
    eventType: 'starting' | 'update' | 'complete',
  ): void {
    try {
      // Get current phase
      const currentPhase =
        this.streamingPhases.get(messageId) || 'response';

      // Determine if this is a knowledge tool
      const isKnowledgeTool =
        toolCall.name === 'retrieve_real_estate_knowledge' ||
        toolCall.name === 'lookup_property_data' ||
        toolCall.name === 'retrieve_document_content';

      // In knowledge phase, silence knowledge tool events to frontend
      const shouldSilenceEvent =
        currentPhase === 'knowledge' && isKnowledgeTool;

      // Get or initialize stream data
      const stream = this.activeStreams.get(messageId);
      if (!stream) {
        logger.error(
          `[STREAM] No active stream found for message ${messageId}`,
        );
        return;
      }

      // Update tool calls in cache (always track internally regardless of phase)
      const existingToolCallIndex = stream.toolCalls.findIndex(
        (tc) => tc.id === toolCall.id,
      );

      if (existingToolCallIndex >= 0) {
        // Update existing tool call and preserve position if available
        const existingToolCall =
          stream.toolCalls[existingToolCallIndex];
        stream.toolCalls[existingToolCallIndex] = {
          ...existingToolCall,
          ...toolCall,
          position:
            toolCall.position !== undefined
              ? toolCall.position
              : existingToolCall.position,
          status: eventType === 'complete' ? 'ready' : 'in_progress',
        };
      } else {
        // Add new tool call
        stream.toolCalls.push({
          ...toolCall,
          status: eventType === 'complete' ? 'ready' : 'in_progress',
        });
      }

      // Update tool call positions if position is provided
      if (toolCall.position !== undefined) {
        // Check if position already exists
        const positionIndex = stream.toolCallPositions.findIndex(
          (pos) => pos.id === toolCall.id,
        );

        if (positionIndex >= 0) {
          // Update existing position
          stream.toolCallPositions[positionIndex] = {
            ...stream.toolCallPositions[positionIndex],
            position: toolCall.position,
          };
        } else {
          // Add new position
          stream.toolCallPositions.push({
            id: toolCall.id,
            name: toolCall.name,
            position: toolCall.position,
            placeholder: `[TOOL_CALL:${toolCall.id}]`,
          });
        }

        logger.debug(
          `[STREAM] Updated tool call position for ${toolCall.id}: position ${toolCall.position}`,
        );
      }

      // Update message status based on tool call event
      let newStatus: MessageStatus;
      switch (eventType) {
        case 'starting':
          newStatus = MessageStatus.TOOL_STARTING;
          break;
        case 'update':
          newStatus = MessageStatus.TOOL_RUNNING;
          break;
        case 'complete':
          newStatus = MessageStatus.TOOL_COMPLETE;
          break;
      }

      // Update stream status
      stream.status = newStatus;

      // Update database - tool calls need immediate persistence
      this._updateMessageWithToolCall(
        messageId,
        chatId,
        stream.toolCalls,
        stream.toolCallPositions,
        toolCall,
        newStatus,
      );

      // Update cache
      this.activeStreams.set(messageId, stream);

      // Emit events to frontend only if not silencing this tool
      if (!shouldSilenceEvent) {
        // Emit tool event via WebSocket
        websocketService.emitToolCallUpdate(chatId, messageId, {
          toolCall: {
            ...toolCall,
            position: toolCall.position,
            phase: currentPhase, // Include phase information
          },
          status: eventType,
          toolCalls: stream.toolCalls,
          toolCallPositions: stream.toolCallPositions,
          phase: currentPhase, // Include phase in the update
        });

        // Also emit message status update
        websocketService.emitMessageUpdate(chatId, messageId, {
          status: newStatus,
          toolName: toolCall.name,
          toolAction: this._getToolAction(toolCall),
          toolCallPositions: stream.toolCallPositions,
          phase: currentPhase, // Include phase in the update
        });
      } else {
        logger.debug(
          `[STREAM] Silenced ${toolCall.name} ${eventType} event (knowledge tool in knowledge phase)`,
        );
      }
    } catch (error) {
      logger.error(
        `[STREAM] Error handling tool call for message ${messageId}:`,
        error,
      );
    }
  }

  /**
   * Complete a streaming session with enhanced knowledge preservation
   *
   * @param messageId - ID of the message to complete
   * @param chatId - ID of the chat containing the message
   * @param finalText - Final text content for the message
   * @param toolResults - Results from any tool calls
   * @param uiControls - UI control commands to include
   * @param gatheredKnowledge - Optional gathered knowledge to preserve
   * @param knowledgeSummary - Optional knowledge summary to preserve
   */
  async completeStream(
    messageId: string,
    chatId: string,
    finalText: string,
    toolResults: any[] = [],
    uiControls: any = null,
    gatheredKnowledge?: string,
    knowledgeSummary?: string,
  ): Promise<void> {
    try {
      logger.info(
        `[STREAM] Completing stream for message ${messageId} with ${finalText.length} chars of text`,
      );

      // Get stream data
      const stream = this.activeStreams.get(messageId);
      if (!stream) {
        logger.error(
          `[STREAM] No active stream found for message ${messageId}`,
        );
        return;
      }

      // First signal finishing state
      stream.status = MessageStatus.FINISHING;
      stream.phase = MessagePhase.COMPLETE;
      await this._updateMessageStatus(
        messageId,
        chatId,
        MessageStatus.FINISHING,
        MessagePhase.COMPLETE,
      );

      // Add a small delay for UI transition
      await new Promise((resolve) => setTimeout(resolve, 300));

      // Ensure we have a valid final text
      // Check if we have valid knowledge content to use instead of placeholder
      if (!finalText || finalText === 'Processing request...') {
        logger.warn(
          `[STREAM] Empty or placeholder text detected for message ${messageId}, checking for knowledge content`,
        );

        // First try stream cache for knowledge
        if (stream.gatheredKnowledge && stream.gatheredKnowledge.length > 50) {
          finalText = `${
            stream.knowledgeSummary ||
            stream.gatheredKnowledge
              .split('\n')
              .slice(0, 5)
              .join('\n')
          }`;
          logger.info(
            `[STREAM] Using knowledge content from cache for response: ${finalText.substring(0, 100)}...`,
          );
        } else {
          // Retrieve existing message to check for knowledge content
          const existingMessage = await Message.findByPk(messageId);
          if (
            existingMessage &&
            existingMessage.gatheredKnowledge &&
            existingMessage.gatheredKnowledge.length > 50
          ) {
            // Use a clean version of gathered knowledge as response if it's substantial
            finalText = `${
              existingMessage.knowledgeSummary ||
              existingMessage.gatheredKnowledge
                .split('\n')
                .slice(0, 5)
                .join('\n')
            }`;

            logger.info(
              `[STREAM] Using knowledge content from database as response: ${finalText.substring(0, 100)}...`,
            );
          } else {
            finalText =
              "I apologize, but I couldn't generate a complete response. Please try your question again.";
            logger.warn(
              `[STREAM] No knowledge content available, using fallback message for ${messageId}`,
            );
          }
        }
      }

      // Ensure we have valid knowledge data
      // If gatheredKnowledge wasn't provided directly, try to use from stream or database
      let finalKnowledge = gatheredKnowledge || '';
      let finalSummary = knowledgeSummary || '';
      let finalSources: KnowledgeSource[] = [];
      let finalToolResults: any[] = [];
      
      if (!finalKnowledge || finalKnowledge.length === 0) {
        // Try to use from stream cache first
        if (stream.gatheredKnowledge && stream.gatheredKnowledge.length > 0) {
          finalKnowledge = stream.gatheredKnowledge;
          finalSummary = stream.knowledgeSummary || '';
          finalSources = stream.knowledgeSources || [];
          logger.info(`[STREAM] Using knowledge from stream cache: ${finalKnowledge.substring(0, 100)}...`);
        } else {
          // Try to get from database
          const existingMessage = await Message.findByPk(messageId);
          if (existingMessage) {
            finalKnowledge = existingMessage.gatheredKnowledge || '';
            finalSummary = existingMessage.knowledgeSummary || '';
            finalSources = existingMessage.knowledgeSources || [];
            finalToolResults = existingMessage.knowledgeToolResults || [];
            logger.info(`[STREAM] Using knowledge from database: ${finalKnowledge.substring(0, 100)}...`);
          }
        }
      }

      // Prepare final data for persistence
      const existingToolCalls = stream.toolCalls || [];
      const existingToolCallPositions = stream.toolCallPositions || [];

      // Use a transaction to ensure atomicity
      const updatedMessage = await Message.sequelize?.transaction(
        async (transaction) => {
          // Prepare the update object with all necessary data
          const updateObject: any = {
            text: finalText,
            status: MessageStatus.SENT,
            phase: MessagePhase.COMPLETE,
            streamComplete: true,
            processingComplete: true,
            uiControls: uiControls,
            toolResults: toolResults || [],
            toolCalls: existingToolCalls,
            toolCallPositions: existingToolCallPositions,
            knowledgeProgress: 100,
            // Preserve knowledge data in the final message
            gatheredKnowledge: finalKnowledge,
            knowledgeSources: finalSources,
            knowledgeSummary: finalSummary,
            knowledgeToolResults: finalToolResults,
          };

          logger.info(
            `[STREAM] Completing message with knowledge: ${finalKnowledge.substring(0, 100)}...`,
          );

          // Update the message with all data
          const [count, messages] = await Message.update(
            updateObject,
            {
              where: { id: messageId },
              returning: true,
              transaction,
            },
          );

          // Clear active streaming ID from chat
          await Chat.update(
            {
              activeStreamingId: undefined,
              lastMessage: finalText.substring(0, 255),
              lastActivity: new Date(),
            },
            {
              where: { id: chatId },
              transaction,
            },
          );

          return messages[0];
        },
      );

      // Remove from cache
      this.activeStreams.delete(messageId);
      this.streamingPhases.delete(messageId);
      this.knowledgeGatheringComplete.delete(messageId);
      this.knowledgeCompletionPromises.delete(messageId);
      this.knowledgeCompletionResolvers.delete(messageId);

      // IMPROVED: Emit final update via WebSocket with explicit knowledge data
      websocketService.emitMessageUpdate(chatId, messageId, {
        status: MessageStatus.SENT,
        phase: MessagePhase.COMPLETE,
        text: finalText,
        uiControls,
        toolResults,
        toolCalls: existingToolCalls,
        toolCallPositions: existingToolCallPositions,
        // Knowledge data still included
        knowledgeSummary: finalSummary,
        gatheredKnowledge: finalKnowledge,
        knowledgeSources: finalSources,
        knowledgeToolResults: finalToolResults,
        knowledgePhase: false, // Changed to false since we're definitely not in knowledge phase
        hasKnowledgeData: finalKnowledge ? true : false, // Separate flag for presence of knowledge data
        visibleInDropdown: true,
        complete: true,
        hasKnowledge: finalKnowledge && finalKnowledge.length > 0,
      });

      // Also emit a specific knowledge saved event to ensure frontend shows it
      if (finalKnowledge && finalKnowledge.length > 0) {
        websocketService.emitToChat(chatId, 'message:knowledge_saved', {
          messageId,
          chatId,
          hasKnowledge: true,
          knowledgeSummary: finalSummary,
          sources: finalSources?.length || 0,
          timestamp: Date.now(),
          knowledgePhase: false, // Explicitly set to false
          hasKnowledgeData: true, // Explicitly set to true
        });
      }

      logger.info(
        `[STREAM] Successfully completed stream for message ${messageId} with ${finalText.length} chars and ${finalSources.length} knowledge sources`,
      );
    } catch (error) {
      logger.error(
        `[STREAM] Error completing stream for message ${messageId}:`,
        error instanceof Error ? error.message : 'Unknown error',
      );
      logger.error(
        `[STREAM] Stack trace:`,
        error instanceof Error && error.stack
          ? error.stack
          : 'No stack trace available',
      );

      // Handle error gracefully
      await this._handleStreamError(messageId, chatId, error);
    }
  }

  /**
   * Handle errors in streaming
   */
  async handleStreamError(
    messageId: string,
    chatId: string,
    error: Error,
  ): Promise<void> {
    await this._handleStreamError(messageId, chatId, error);
  }

  /**
   * Create StreamingOptions object for Claude API with phase awareness
   * Includes improved handling for knowledge extraction from tool results
   *
   * @param messageId - ID of the message being streamed
   * @param chatId - ID of the chat containing the message
   * @param phase - Current phase ('knowledge' or 'response')
   * @returns StreamingOptions with callbacks for handling streaming events
   */
  createStreamingCallbacks(
    messageId: string,
    chatId: string,
    phase: 'knowledge' | 'response' = 'response',
  ): StreamingOptions {
    // Track the phase for this message
    this.streamingPhases.set(messageId, phase);

    const isKnowledgePhase = phase === 'knowledge';
    logger.info(
      `[STREAM] Creating streaming callbacks for ${messageId} in ${phase} phase`,
    );

    return {
      onStart: () => {
        logger.info(
          `[STREAM] Stream started for message ${messageId} in ${phase} phase`,
        );
      },

      onChunk: (
        chunk: string,
        fullText: string,
        isFollowUp?: boolean,
        position?: number,
      ) => {
        // In knowledge phase, don't display streaming text
        if (!isKnowledgePhase) {
          this.handleTextChunk(
            messageId,
            chatId,
            chunk,
            fullText,
            position,
          );
        } else {
          // Still track the text internally but don't emit
          const stream = this.activeStreams.get(messageId);
          if (stream) {
            stream.sequence++;
            stream.text = fullText;
            this.activeStreams.set(messageId, stream);
          }
          logger.debug(
            `[STREAM] Silent text chunk in knowledge phase: ${chunk.length} chars`,
          );
        }
      },

      onToolCall: (toolCall) => {
        // Always track the tool call internally, but may silence based on phase
        this.handleToolCall(messageId, chatId, toolCall, 'starting');
      },

      onToolCallUpdate: (toolCall) => {
        this.handleToolCall(messageId, chatId, toolCall, 'update');
      },

      onToolCallComplete: (toolCall) => {
        this.handleToolCall(messageId, chatId, toolCall, 'complete');
      },

      onComplete: async (fullMessage) => {
        // In knowledge phase, don't complete the message (wait for response phase)
        if (isKnowledgePhase) {
          logger.info(
            `[STREAM] Knowledge phase complete for message ${messageId}, processing extracted knowledge`,
          );

          // Extract tool calls from the message if content is an array
          const toolCalls =
            fullMessage &&
            fullMessage.content &&
            Array.isArray(fullMessage.content)
              ? claudeService.extractToolCalls(
                  fullMessage.content,
                )
              : [];

          logger.info(
            `[STREAM] Extracted ${toolCalls.length} tool calls for knowledge processing`,
          );

          // Process tool calls to extract knowledge
          if (toolCalls.length > 0) {
            try {
              // Process the tool calls without displaying to user
              const processResult = await processToolResults(
                toolCalls,
                [], // No attachments needed for knowledge processing
                '', // No text needed for knowledge processing
                {}, // No streaming callbacks to avoid UI updates
              );

              // Extract the knowledge from the tool results
              if (
                processResult.toolResults &&
                processResult.toolResults.length > 0
              ) {
                logger.info(
                  `[STREAM] Processing ${processResult.toolResults.length} knowledge tool results`,
                );

                // Get the current message to update with knowledge
                const message =
                  await Message.findByPk(messageId);
                if (message) {
                  // Get existing knowledge data to merge with new data
                  const existingKnowledge =
                    message.gatheredKnowledge || '';
                  const existingToolResults =
                    message.knowledgeToolResults || [];

                  // Extract knowledge from the tool results
                  let newKnowledge = '';
                  const allToolResults = [
                    ...existingToolResults,
                    ...processResult.toolResults,
                  ];

                  // 1. Try to use processGatheredKnowledge to extract from tool results
                  try {
                    logger.info(
                      `[STREAM] Extracting knowledge from tool results via processGatheredKnowledge`,
                    );
                    newKnowledge = processGatheredKnowledge(
                      '',
                      processResult.toolResults,
                    );
                    logger.info(
                      `[STREAM] Extracted ${newKnowledge.length} chars of knowledge`,
                    );
                  } catch (extractError) {
                    logger.error(
                      `[STREAM] Error extracting knowledge: ${extractError}`,
                    );
                  }

                  // 2. If that fails, try direct extraction
                  if (
                    !newKnowledge ||
                    newKnowledge.length < 50
                  ) {
                    logger.info(
                      `[STREAM] Attempting direct extraction from tool results`,
                    );
                    try {
                      const directExtracts =
                        processResult.toolResults
                          .map((result) => {
                            try {
                              const parsed =
                                JSON.parse(
                                  result.output,
                                );

                              // Handle array format
                              if (
                                Array.isArray(
                                  parsed,
                                )
                              ) {
                                return parsed
                                  .map(
                                    (
                                      item,
                                    ) =>
                                      item.content ||
                                      '',
                                  )
                                  .filter(
                                    Boolean,
                                  )
                                  .join(
                                    '\n\n',
                                  );
                              }
                              // Handle other formats
                              else if (
                                parsed.content
                              ) {
                                return parsed.content;
                              }
                              return '';
                            } catch {
                              return '';
                            }
                          })
                          .filter(Boolean)
                          .join('\n\n');

                      if (directExtracts.length > 0) {
                        newKnowledge = `# GATHERED KNOWLEDGE\n\n${directExtracts}`;
                        logger.info(
                          `[STREAM] Directly extracted ${directExtracts.length} chars of knowledge`,
                        );
                      }
                    } catch (directError) {
                      logger.error(
                        `[STREAM] Error in direct extraction: ${directError}`,
                      );
                    }
                  }

                  // Combine existing knowledge with new knowledge
                  let combinedKnowledge = existingKnowledge;
                  if (
                    newKnowledge &&
                    newKnowledge.length > 0
                  ) {
                    combinedKnowledge = existingKnowledge
                      ? `${existingKnowledge}\n\n${newKnowledge}`
                      : newKnowledge;
                  }

                  // Extract knowledge sources
                  const knowledgeSources =
                    extractKnowledgeSources(
                      combinedKnowledge,
                      allToolResults,
                      'Knowledge Extraction',
                    );

                  // Create a knowledge summary
                  const knowledgeSummary =
                    extractKnowledgeSummary(
                      combinedKnowledge,
                    );

                  // Update the message with the knowledge data
                  await Message.update(
                    {
                      gatheredKnowledge:
                        combinedKnowledge,
                      knowledgeSources: knowledgeSources,
                      knowledgeToolResults:
                        allToolResults,
                      knowledgeSummary: knowledgeSummary,
                      knowledgeProgress: 100, // Mark as complete
                    },
                    { where: { id: messageId } },
                  );

                  logger.info(
                    `[STREAM] Updated message ${messageId} with ${combinedKnowledge.length} chars of knowledge, ${knowledgeSources.length} sources`,
                  );

                  // Update the activeStreams cache
                  const stream =
                    this.activeStreams.get(messageId);
                  if (stream) {
                    stream.gatheredKnowledge =
                      combinedKnowledge;
                    stream.knowledgeSources =
                      knowledgeSources;
                    stream.knowledgeSummary =
                      knowledgeSummary;
                    stream.knowledgeComplete = true;
                    this.activeStreams.set(
                      messageId,
                      stream,
                    );
                    logger.info(
                      `[STREAM] Updated stream cache with knowledge data`,
                    );
                  }
                  
                  // Resolve the knowledge completion promise
                  const resolver = this.knowledgeCompletionResolvers.get(messageId);
                  if (resolver) {
                    logger.info(`[STREAM] Signaling knowledge completion from onComplete handler for ${messageId}`);
                    resolver();
                    this.knowledgeCompletionResolvers.delete(messageId);
                  }
                  
                  // Mark knowledge as complete
                  this.knowledgeGatheringComplete.set(messageId, true);
                } else {
                  logger.warn(
                    `[STREAM] Message ${messageId} not found for knowledge update`,
                  );
                }
              }
            } catch (toolError) {
              logger.error(
                `[STREAM] Error processing knowledge tool results: ${toolError instanceof Error ? toolError.message : 'Unknown error'}`,
                toolError,
              );
              
              // Signal knowledge completion even on error to avoid deadlocks
              const resolver = this.knowledgeCompletionResolvers.get(messageId);
              if (resolver) {
                logger.info(`[STREAM] Signaling knowledge completion after error for message ${messageId}`);
                resolver();
                this.knowledgeCompletionResolvers.delete(messageId);
              }
              
              // Mark knowledge as complete
              this.knowledgeGatheringComplete.set(messageId, true);
            }
          }

          // Extract any text content for backup knowledge
          if (fullMessage && fullMessage.content) {
            const textContent = claudeService.extractTextContent(
              fullMessage.content,
            );

            if (
              textContent &&
              textContent.length > 0 &&
              textContent !== 'Processing request...'
            ) {
              // Store the text content as knowledge if more substantial than what we have
              try {
                // Get the current message
                const message =
                  await Message.findByPk(messageId);
                if (message) {
                  // Only overwrite if current gatheredKnowledge is empty or small
                  if (
                    !message.gatheredKnowledge ||
                    message.gatheredKnowledge.length <
                      textContent.length
                  ) {
                    await Message.update(
                      {
                        gatheredKnowledge: textContent,
                        knowledgeSummary:
                          textContent.substring(
                            0,
                            200,
                          ) + '...',
                      },
                      { where: { id: messageId } },
                    );
                    logger.info(
                      `[STREAM] Stored ${textContent.length} chars of text content as knowledge`,
                    );
                    
                    // Update the activeStreams cache
                    const stream = this.activeStreams.get(messageId);
                    if (stream) {
                      stream.gatheredKnowledge = textContent;
                      stream.knowledgeSummary = textContent.substring(0, 200) + '...';
                      stream.knowledgeComplete = true;
                      this.activeStreams.set(messageId, stream);
                    }
                    
                    // Signal knowledge completion if not already done
                    const resolver = this.knowledgeCompletionResolvers.get(messageId);
                    if (resolver) {
                      logger.info(`[STREAM] Signaling knowledge completion from text extraction for ${messageId}`);
                      resolver();
                      this.knowledgeCompletionResolvers.delete(messageId);
                    }
                    
                    // Mark knowledge as complete
                    this.knowledgeGatheringComplete.set(messageId, true);
                  }
                }
              } catch (dbError) {
                logger.error(
                  `[STREAM] Error storing text content as knowledge: ${dbError}`,
                );
                
                // Signal knowledge completion even on error to avoid deadlocks
                const resolver = this.knowledgeCompletionResolvers.get(messageId);
                if (resolver) {
                  logger.info(`[STREAM] Signaling knowledge completion after text error for ${messageId}`);
                  resolver();
                  this.knowledgeCompletionResolvers.delete(messageId);
                }
                
                // Mark knowledge as complete
                this.knowledgeGatheringComplete.set(messageId, true);
              }
            }
          }
        } else {
          logger.info(
            `[STREAM] Response phase complete for message ${messageId}`,
          );

          // Process the message completion properly
          try {
            // Get the current text from our stream tracking
            const stream = this.activeStreams.get(messageId);
            let finalText = stream?.text || '';

            // If we have a real response from Claude, use it (fallback to stream text if needed)
            if (fullMessage && fullMessage.content) {
              if (typeof fullMessage.content === 'string') {
                // If string content, use directly
                finalText = fullMessage.content;
                logger.info(
                  `[STREAM] Using direct string content from Claude: ${finalText.substring(0, 50)}...`,
                );
              } else if (Array.isArray(fullMessage.content)) {
                // If array content (Claude's content blocks), extract text properly
                const extractedText = claudeService.extractTextContent(
                  fullMessage.content,
                );
                
                // Only use extracted text if it's not a placeholder
                if (
                  extractedText &&
                  extractedText.length > 0 &&
                  extractedText !== 'Processing request...'
                ) {
                  finalText = extractedText;
                  logger.info(
                    `[STREAM] Extracted text from ${fullMessage.content.length} content blocks: ${finalText.substring(0, 50)}...`,
                  );
                } else {
                  logger.warn(
                    `[STREAM] Extracted text was empty or placeholder: "${extractedText}"`,
                  );
                }
              }
            }

            // If we still have "Processing request..." as the only content, try to use knowledge
            if (
              finalText === 'Processing request...' ||
              !finalText.trim()
            ) {
              // Get knowledge from stream or database
              const knowledge = await this.getGatheredKnowledge(messageId);
              
              if (knowledge.gatheredKnowledge && knowledge.gatheredKnowledge.length > 0) {
                finalText = knowledge.knowledgeSummary || 
                  `Based on the gathered information: ${knowledge.gatheredKnowledge.substring(0, 300)}...`;
                logger.info(
                  `[STREAM] Using knowledge for empty response: ${finalText.substring(0, 100)}...`,
                );
              } else {
                finalText =
                  "I apologize, but I wasn't able to complete your request. Please try again.";
                logger.warn(
                  `[STREAM] No response or knowledge available for message ${messageId}`,
                );
              }
            }

            // Extract any tool calls from the message if content is an array
            const toolCalls =
              fullMessage &&
              fullMessage.content &&
              Array.isArray(fullMessage.content)
                ? claudeService.extractToolCalls(
                    fullMessage.content,
                  )
                : [];

            // Process any tool results if needed
            let toolResults = [];
            let uiControls = null;

            if (toolCalls && toolCalls.length > 0) {
              try {
                logger.info(
                  `[STREAM] Processing ${toolCalls.length} tool calls during completion`,
                );
                const processResult = await processToolResults(
                  toolCalls,
                  [], // Attachments not needed for completion
                  '', // Text not needed for completion
                  {}, // No streaming callbacks needed for completion
                );

                toolResults = processResult.toolResults || [];
                uiControls =
                  processResult.uiControlCommands || null;
                logger.info(
                  `[STREAM] Successfully processed tool calls, got ${toolResults.length} results`,
                );
              } catch (toolError) {
                logger.error(
                  `[STREAM] Error processing tool results during completion: ${toolError}`,
                  toolError,
                );
              }
            }

            // Get knowledge data for completion
            const knowledge = await this.getGatheredKnowledge(messageId);

            // Complete the streaming session
            await this.completeStream(
              messageId,
              chatId,
              finalText,
              toolResults,
              uiControls,
              knowledge.gatheredKnowledge,
              knowledge.knowledgeSummary,
            );

            logger.info(
              `[STREAM] Successfully completed message ${messageId} in response phase with ${finalText.length} characters`,
            );
          } catch (error) {
            logger.error(
              `[STREAM] Error completing message ${messageId} in response phase: ${error}`,
              error,
            );
            await this._handleStreamError(messageId, chatId, error);
          }
        }
      },

      onError: (error) => {
        logger.error(
          `[STREAM] Error in ${phase} phase for message ${messageId}:`,
          error,
        );
        this._handleStreamError(messageId, chatId, error);
        
        // Signal knowledge completion on error to avoid deadlocks
        if (isKnowledgePhase) {
          const resolver = this.knowledgeCompletionResolvers.get(messageId);
          if (resolver) {
            logger.info(`[STREAM] Signaling knowledge completion after streaming error for ${messageId}`);
            resolver();
            this.knowledgeCompletionResolvers.delete(messageId);
          }
          
          // Mark knowledge as complete with error
          this.knowledgeGatheringComplete.set(messageId, true);
        }
      },
    };
  }

  /**
   * Private helper to update message content
   */
  private async _updateMessageContent(
    messageId: string,
    chatId: string,
    text: string,
    sequence: number,
    position?: number,
  ): Promise<void> {
    try {
      await Message.update(
        {
          text,
          streamSequence: sequence,
          position, // Store position information if available
        },
        { where: { id: messageId } },
      );

      logger.debug(
        `[STREAM] Updated content for message ${messageId}, sequence ${sequence}, position ${position || 'N/A'}`,
      );
    } catch (error) {
      logger.error(`[STREAM] Error updating message content:`, error);
    }
  }

  /**
   * Private helper to update message status
   */
  private async _updateMessageStatus(
    messageId: string,
    chatId: string,
    status: MessageStatus,
    phase?: MessagePhase,
  ): Promise<void> {
    try {
      // Prepare update object
      const updateObj: any = { status };
      if (phase) {
        updateObj.phase = phase;
      }

      await Message.update(updateObj, { where: { id: messageId } });

      // Prepare emit object
      const emitObj: any = { status };
      if (phase) {
        emitObj.phase = phase;
      }

      websocketService.emitMessageUpdate(chatId, messageId, emitObj);

      logger.debug(
        `[STREAM] Updated status for message ${messageId} to ${status}${phase ? ` and phase to ${phase}` : ''}`,
      );
    } catch (error) {
      logger.error(`[STREAM] Error updating message status:`, error);
    }
  }

  /**
   * Private helper to update message with tool call and positions
   */
  private async _updateMessageWithToolCall(
    messageId: string,
    chatId: string,
    allToolCalls: ClaudeToolCall[],
    toolCallPositions: ToolCallPosition[],
    currentToolCall: ClaudeToolCall,
    status: MessageStatus,
  ): Promise<void> {
    try {
      // Tool calls must be persisted immediately
      await Message.update(
        {
          status,
          toolCalls: allToolCalls,
          toolCallPositions, // Store position information
        },
        { where: { id: messageId } },
      );

      logger.debug(
        `[STREAM] Updated tool calls for message ${messageId}, status ${status}, with ${toolCallPositions.length} positions`,
      );
    } catch (error) {
      logger.error(`[STREAM] Error updating message tool calls:`, error);
    }
  }

  /**
   * Private helper to handle stream errors
   */
  private async _handleStreamError(
    messageId: string,
    chatId: string,
    error: any,
  ): Promise<void> {
    try {
      logger.error(
        `[STREAM] Error in stream for message ${messageId}:`,
        error,
      );

      // Get existing data if available
      const stream = this.activeStreams.get(messageId);
      const fallbackText =
        stream?.text ||
        'I apologize, an error occurred. Please try again.';

      // Update message with error status
      await Message.update(
        {
          status: MessageStatus.ERROR,
          errorMessage: (error.message || 'Unknown error').substring(
            0,
            255,
          ),
          text: fallbackText,
          streamComplete: true,
          processingComplete: true,
        },
        { where: { id: messageId } },
      );

      // Clear activeStreamingId from chat
      await Chat.update(
        { activeStreamingId: undefined },
        { where: { id: chatId } },
      );

      // Emit error via WebSocket
      websocketService.emitMessageUpdate(chatId, messageId, {
        status: MessageStatus.ERROR,
        errorMessage: error.message || 'Unknown error',
        text: fallbackText,
      });

      // Remove from cache
      this.activeStreams.delete(messageId);
      this.streamingPhases.delete(messageId);
      this.knowledgeGatheringComplete.delete(messageId);
      
      // Signal knowledge completion on error to avoid deadlocks
      const resolver = this.knowledgeCompletionResolvers.get(messageId);
      if (resolver) {
        logger.info(`[STREAM] Signaling knowledge completion after stream error for ${messageId}`);
        resolver();
        this.knowledgeCompletionResolvers.delete(messageId);
      }
    } catch (catchError) {
      logger.error(`[STREAM] Error handling stream error:`, catchError);
    }
  }

  /**
   * Helper to extract tool action
   */
  private _getToolAction(toolCall: ClaudeToolCall): string {
    if (!toolCall?.input) return '';
    return (
      (toolCall.input.action as string) ||
      Object.keys(toolCall.input)[0] ||
      ''
    );
  }
}

export default new StreamingService();