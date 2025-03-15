/**
 * @file StreamingService.ts
 * Optimized service for handling Claude API streaming with reliable persistence
 */

import { Message, MessageStatus } from '../models/message.model';
import { Chat } from '../models/chat.model';
import logger from '../lib/logger';
import websocketService from '../services/websocketService';
import { ClaudeToolCall, StreamingOptions } from './ai/types';

class StreamingService {
  // Cache for active streaming sessions to reduce DB load
  private activeStreams = new Map<string, {
    messageId: string,
    sequence: number,
    text: string,
    toolCalls: ClaudeToolCall[],
    status: MessageStatus,
    lastDbUpdate: number
  }>();

  // Constants for optimization
  private readonly DB_UPDATE_INTERVAL = 500; // ms between DB updates
  private readonly DB_UPDATE_THRESHOLD = 100; // character change threshold for DB update
  
  /**
   * Initialize a new streaming session
   */
  async initializeStream(chatId: string): Promise<Message> {
    logger.info(`[STREAM] Initializing new streaming session for chat ${chatId}`);
    
    try {
      // Create the bot message in "thinking" state
      const message = await Message.create({
        chatId,
        text: '',
        isBot: true,
        status: MessageStatus.THINKING,
        streamSequence: 0,
        streamComplete: false,
        processingComplete: false,
        toolCalls: [],
        toolResults: []
      });
      
      // Update the chat's active streaming ID
      await Chat.update(
        { 
          activeStreamingId: message.id,
          lastActivity: new Date()
        },
        { where: { id: chatId } }
      );
      
      // Initialize stream cache
      this.activeStreams.set(message.id, {
        messageId: message.id,
        sequence: 0,
        text: '',
        toolCalls: [],
        status: MessageStatus.THINKING,
        lastDbUpdate: Date.now()
      });
      
      // Emit initial state via WebSocket
      websocketService.emitMessageUpdate(chatId, message.id, {
        status: MessageStatus.THINKING,
        text: '',
        sequence: 0
      });
      
      logger.info(`[STREAM] Initialized message ${message.id} for chat ${chatId}`);
      return message;
    } catch (error) {
      logger.error(`[STREAM] Error initializing stream for chat ${chatId}:`, error);
      throw error;
    }
  }
  
  /**
   * Handle text chunks from Claude API
   */
  handleTextChunk(messageId: string, chatId: string, chunk: string, fullText: string): void {
    try {
      // Get or initialize stream data
      const stream = this.activeStreams.get(messageId) || {
        messageId,
        sequence: 0,
        text: '',
        toolCalls: [],
        status: MessageStatus.STREAMING,
        lastDbUpdate: 0
      };
      
      // Update sequence and text
      stream.sequence++;
      stream.text = fullText;
      
      // If first chunk, transition from thinking to streaming
      if (stream.sequence === 1 && stream.status === MessageStatus.THINKING) {
        stream.status = MessageStatus.STREAMING;
        this._updateMessageStatus(messageId, chatId, MessageStatus.STREAMING);
      }
      
      // Always emit via WebSocket for real-time updates
      websocketService.emitStreamChunk(
        chatId,
        messageId,
        chunk,
        fullText,
        stream.sequence
      );
      
      // Decide if DB update is needed based on time and content change
      const now = Date.now();
      const timeSinceLastUpdate = now - stream.lastDbUpdate;
      const contentChangeSize = fullText.length - (this.activeStreams.get(messageId)?.text.length || 0);
      
      const shouldUpdateDb = 
        timeSinceLastUpdate > this.DB_UPDATE_INTERVAL || 
        contentChangeSize > this.DB_UPDATE_THRESHOLD ||
        stream.sequence <= 2; // Always update for first few chunks
      
      if (shouldUpdateDb) {
        this._updateMessageContent(messageId, chatId, fullText, stream.sequence);
        stream.lastDbUpdate = now;
      }
      
      // Update cache
      this.activeStreams.set(messageId, stream);
    } catch (error) {
      logger.error(`[STREAM] Error handling text chunk for message ${messageId}:`, error);
    }
  }
  
  /**
   * Handle tool call events from Claude API
   */
  handleToolCall(
    messageId: string, 
    chatId: string, 
    toolCall: ClaudeToolCall, 
    eventType: 'starting' | 'update' | 'complete'
  ): void {
    try {
      // Get stream data
      const stream = this.activeStreams.get(messageId);
      if (!stream) {
        logger.error(`[STREAM] No active stream found for message ${messageId}`);
        return;
      }
      
      // Update tool calls in cache
      const existingToolCallIndex = stream.toolCalls.findIndex(tc => tc.id === toolCall.id);
      
      if (existingToolCallIndex >= 0) {
        // Update existing tool call
        stream.toolCalls[existingToolCallIndex] = {
          ...stream.toolCalls[existingToolCallIndex],
          ...toolCall,
          status: eventType === 'complete' ? 'ready' : 'in_progress'
        };
      } else {
        // Add new tool call
        stream.toolCalls.push({
          ...toolCall,
          status: eventType === 'complete' ? 'ready' : 'in_progress'
        });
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
      this._updateMessageWithToolCall(messageId, chatId, stream.toolCalls, toolCall, newStatus);
      
      // Update cache
      this.activeStreams.set(messageId, stream);
      
      // Emit tool event via WebSocket
      websocketService.emitToolCallUpdate(chatId, messageId, {
        toolCall,
        status: eventType,
        toolCalls: stream.toolCalls
      });
      
      // Also emit message status update
      websocketService.emitMessageUpdate(chatId, messageId, {
        status: newStatus,
        toolName: toolCall.name,
        toolAction: this._getToolAction(toolCall)
      });
    } catch (error) {
      logger.error(`[STREAM] Error handling tool call for message ${messageId}:`, error);
    }
  }
  
  /**
   * Complete a streaming session
   */
  async completeStream(
    messageId: string, 
    chatId: string, 
    finalText: string, 
    toolResults: any[] = [], 
    uiControls: any = null
  ): Promise<void> {
    try {
      logger.info(`[STREAM] Completing stream for message ${messageId}`);
      
      // Get stream data
      const stream = this.activeStreams.get(messageId);
      if (!stream) {
        logger.error(`[STREAM] No active stream found for message ${messageId}`);
        return;
      }
      
      // First signal finishing state
      stream.status = MessageStatus.FINISHING;
      await this._updateMessageStatus(messageId, chatId, MessageStatus.FINISHING);
      
      // Add a small delay for UI transition
      await new Promise(resolve => setTimeout(resolve, 300));
      
      // Prepare final data for persistence
      const existingToolCalls = stream.toolCalls || [];
      
      // Use a transaction to ensure atomicity
      const updatedMessage = await Message.sequelize!.transaction(async (transaction) => {
        // Update message with all necessary data - CRUCIAL FOR PERSISTENCE
        const [count, messages] = await Message.update(
          {
            text: finalText,
            status: MessageStatus.SENT,
            streamComplete: true,
            processingComplete: true,
            uiControls: uiControls,
            toolResults: toolResults || [],
            toolCalls: existingToolCalls // This is the critical field that needs to persist
          },
          {
            where: { id: messageId },
            returning: true,
            transaction
          }
        );
        
        // Clear active streaming ID from chat
        await Chat.update(
          {
            activeStreamingId: undefined,
            lastMessage: finalText.substring(0, 255),
            lastActivity: new Date()
          },
          { 
            where: { id: chatId },
            transaction 
          }
        );
        
        return messages[0];
      });
      
      // Remove from cache
      this.activeStreams.delete(messageId);
      
      // Emit final update via WebSocket
      websocketService.emitMessageUpdate(chatId, messageId, {
        status: MessageStatus.SENT,
        text: finalText,
        uiControls,
        toolResults,
        toolCalls: existingToolCalls
      });
      
      // Send final complete signal after a short delay
      setTimeout(() => {
        websocketService.emitMessageUpdate(chatId, messageId, {
          status: MessageStatus.SENT,
          complete: true
        });
      }, 500);
      
      logger.info(`[STREAM] Successfully completed stream for message ${messageId}`);
    } catch (error) {
      logger.error(`[STREAM] Error completing stream for message ${messageId}:`, error);
      
      // Handle error gracefully
      await this._handleStreamError(messageId, chatId, error);
    }
  }
  
  /**
   * Handle errors in streaming
   */
  async handleStreamError(messageId: string, chatId: string, error: Error): Promise<void> {
    await this._handleStreamError(messageId, chatId, error);
  }
  
  /**
   * Create StreamingOptions object for Claude API
   */
  createStreamingCallbacks(messageId: string, chatId: string): StreamingOptions {
    return {
      onStart: () => {
        logger.info(`[STREAM] Stream started for message ${messageId}`);
      },
      
      onChunk: (chunk, fullText) => {
        this.handleTextChunk(messageId, chatId, chunk, fullText);
      },
      
      onToolCall: (toolCall) => {
        this.handleToolCall(messageId, chatId, toolCall, 'starting');
      },
      
      onToolCallUpdate: (toolCall) => {
        this.handleToolCall(messageId, chatId, toolCall, 'update');
      },
      
      onToolCallComplete: (toolCall) => {
        this.handleToolCall(messageId, chatId, toolCall, 'complete');
      },
      
      onComplete: async (fullMessage) => {
        // Don't complete here - we'll do it after toolResults are received
        logger.info(`[STREAM] Received onComplete for message ${messageId}, waiting for tool results`);
      },
      
      onFollowUpComplete: async (fullMessage) => {
        // If no active stream, don't try to update
        if (!this.activeStreams.has(messageId)) {
          logger.info(`[STREAM] No active stream for message ${messageId} in onFollowUpComplete`);
          return;
        }
        
        const stream = this.activeStreams.get(messageId)!;
        await this.completeStream(messageId, chatId, stream.text, [], null);
      },
      
      onError: async (error) => {
        await this._handleStreamError(messageId, chatId, error);
      }
    };
  }
  
  /**
   * Private helper to update message content
   */
  private async _updateMessageContent(
    messageId: string, 
    chatId: string, 
    text: string, 
    sequence: number
  ): Promise<void> {
    try {
      await Message.update(
        {
          text,
          streamSequence: sequence
        },
        { where: { id: messageId } }
      );
      
      logger.debug(`[STREAM] Updated content for message ${messageId}, sequence ${sequence}`);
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
    status: MessageStatus
  ): Promise<void> {
    try {
      await Message.update(
        { status },
        { where: { id: messageId } }
      );
      
      websocketService.emitMessageUpdate(chatId, messageId, { status });
      logger.debug(`[STREAM] Updated status for message ${messageId} to ${status}`);
    } catch (error) {
      logger.error(`[STREAM] Error updating message status:`, error);
    }
  }
  
  /**
   * Private helper to update message with tool call
   */
  private async _updateMessageWithToolCall(
    messageId: string,
    chatId: string,
    allToolCalls: ClaudeToolCall[],
    currentToolCall: ClaudeToolCall,
    status: MessageStatus
  ): Promise<void> {
    try {
      // Tool calls must be persisted immediately
      await Message.update(
        {
          status,
          toolCalls: allToolCalls
        },
        { where: { id: messageId } }
      );
      
      logger.debug(`[STREAM] Updated tool calls for message ${messageId}, status ${status}`);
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
    error: any
  ): Promise<void> {
    try {
      logger.error(`[STREAM] Error in stream for message ${messageId}:`, error);
      
      // Get existing data if available
      const stream = this.activeStreams.get(messageId);
      const fallbackText = stream?.text || 'I apologize, an error occurred. Please try again.';
      
      // Update message with error status
      await Message.update(
        {
          status: MessageStatus.ERROR,
          errorMessage: error.message || 'Unknown error',
          text: fallbackText,
          streamComplete: true,
          processingComplete: true
        },
        { where: { id: messageId } }
      );
      
      // Clear activeStreamingId from chat
      await Chat.update(
        { activeStreamingId: undefined },
        { where: { id: chatId } }
      );
      
      // Emit error via WebSocket
      websocketService.emitMessageUpdate(chatId, messageId, {
        status: MessageStatus.ERROR,
        errorMessage: error.message || 'Unknown error',
        text: fallbackText
      });
      
      // Remove from cache
      this.activeStreams.delete(messageId);
    } catch (catchError) {
      logger.error(`[STREAM] Error handling stream error:`, catchError);
    }
  }
  
  /**
   * Helper to extract tool action
   */
  private _getToolAction(toolCall: ClaudeToolCall): string {
    if (!toolCall?.input) return '';
    return (toolCall.input.action as string) || Object.keys(toolCall.input)[0] || '';
  }
}

export default new StreamingService();