// services/ai/threadManagerService.ts
import { Chat } from '../../models/chat.model';
import { Message as ChatMessage } from '../../models/message.model';
import clientContextService from '../client/clientContextService';
import logger from '../../lib/logger';
import { ChatCompletionMessageParam } from './types';
import { Op } from 'sequelize';

/**
 * Thread Manager Service for Claude API
 * Unlike OpenAI, Claude doesn't have a persistent thread/assistant model,
 * so we implement our own conversation history management
 */
class ThreadManagerService {
  /**
   * Create a new thread record for a chat
   * @param chatId ID of the chat to create a thread for
   * @returns The created thread ID (we use the chat ID as the thread ID)
   */
  async createThread(chatId: string): Promise<string> {
    try {
      logger.info(`Creating new conversation thread for chat ${chatId}`);

      // Update the chat with conversation tracking
      const chat = await Chat.findByPk(chatId);
      if (!chat) {
        throw new Error(`Chat with ID ${chatId} not found`);
      }

      // We use the chat ID as our thread ID for Claude - no external thread needed
      chat.claudeThreadId = chatId;
      await chat.save();

      // If this chat has a client, add the client context
      if (chat.clientId) {
        const clientContext = await clientContextService.generateClientContextForChat(chatId);

        if (clientContext) {
          logger.info(`Adding client context to thread for chat ${chatId}`);
          
          // Store that client context is enabled for this chat
          if (!chat.settings.clientContext) {
            chat.settings.clientContext = {
              enabled: true,
              clientId: chat.clientId,
              contextType: 'standard'
            };
            await chat.save();
          }
        }
      }

      logger.info(`Created thread for chat ${chatId}`);
      return chatId; // We use the chat ID as the thread ID
    } catch (error) {
      logger.error('Error creating thread:', error);
      throw error;
    }
  }

  /**
   * Get the thread ID for a chat, creating one if it doesn't exist
   * @param chatId ID of the chat
   * @returns The thread ID (which is the chat ID in our Claude implementation)
   */
  async getThreadId(chatId: string): Promise<string> {
    try {
      // Get the chat from the database
      const chat = await Chat.findByPk(chatId);
      if (!chat) {
        throw new Error(`Chat with ID ${chatId} not found`);
      }

      // If the chat already has a thread ID for Claude, return it
      if (chat.claudeThreadId) {
        return chat.claudeThreadId;
      }

      // If the chat doesn't have a thread ID, create a new one
      return await this.createThread(chatId);
    } catch (error) {
      logger.error('Error getting thread ID:', error);
      throw error;
    }
  }

  /**
   * Get conversation history for a thread
   * @param threadId ID of the thread (chat ID)
   * @param limit Maximum number of messages to retrieve
   * @returns Array of messages formatted for Claude
   */
  async getConversationHistory(threadId: string, limit = 20): Promise<ChatCompletionMessageParam[]> {
    try {
      // Get the chat messages from the database (most recent first)
      const messages = await ChatMessage.findAll({
        where: { chatId: threadId },
        order: [['createdAt', 'DESC']],
        limit
      });

      // Reverse the messages to get them in chronological order
      const chronologicalMessages = [...messages].reverse();
      
      // Format the messages for Claude
      return chronologicalMessages.map(msg => ({
        role: msg.isBot ? 'assistant' : 'user',
        content: msg.text
      }));
    } catch (error) {
      logger.error(`Error getting conversation history from thread ${threadId}:`, error);
      return [];
    }
  }

  /**
   * Ensure a thread has all the necessary messages from the chat history
   * @param chatId ID of the chat
   * @param limit Maximum number of messages to sync (default: 20)
   * @returns The thread ID that was synced
   */
  async syncThreadWithChatHistory(chatId: string, limit = 20): Promise<string> {
    try {
      // Get the thread ID for the chat
      const threadId = await this.getThreadId(chatId);

      // Get the chat to check for client context
      const chat = await Chat.findByPk(chatId, {
        attributes: ['id', 'clientId', 'settings']
      });

      if (!chat) {
        throw new Error(`Chat with ID ${chatId} not found`);
      }

      // Since Claude doesn't maintain threads like OpenAI,
      // we don't need to sync anything - we'll retrieve messages as needed
      logger.info(`Thread ${threadId} synced for chat ${chatId}`);
      
      return threadId;
    } catch (error) {
      logger.error('Error syncing thread with chat history:', error);
      throw error;
    }
  }

  /**
   * Add a message to a thread - for Claude, messages are stored in our DB,
   * this method exists for compatibility with the previous OpenAI implementation
   * 
   * @param threadId ID of the thread
   * @param content Message content
   * @param role Role of the message sender (user or assistant)
   * @returns Success status
   */
  async addMessageToThread(threadId: string, content: string, role: 'user' | 'assistant' = 'user'): Promise<boolean> {
    try {
      // This function is no longer needed for Claude as we rely on our database
      // Messages are already stored in the database through the normal API flow
      // This is just here for backward compatibility
      logger.debug(`Message added to thread ${threadId} with role ${role}`);
      return true;
    } catch (error) {
      logger.error(`Error adding message to thread ${threadId}:`, error);
      throw error;
    }
  }

  /**
   * Delete a thread - for Claude, we don't have external threads to delete,
   * but we maintain this method for compatibility with the OpenAI implementation
   * 
   * @param threadId ID of the thread to delete
   * @returns Success status
   */
  async deleteThread(threadId: string): Promise<void> {
    try {
      // For Claude, we don't need to delete anything externally
      // Just update the chat record to remove the thread reference
      
      // Find chats that use this thread ID (either OpenAI or Claude)
      const chats = await Chat.findAll({
        where: {
          [Op.or]: [
            { openaiThreadId: threadId },
            { claudeThreadId: threadId }
          ]
        }
      });
      
      // Update each chat to remove the thread ID
      for (const chat of chats) {
        if (chat.openaiThreadId === threadId) {
          chat.openaiThreadId = undefined;
        }
        if (chat.claudeThreadId === threadId) {
          chat.claudeThreadId = undefined;
        }
        await chat.save();
      }
      
      logger.info(`Thread reference ${threadId} removed from associated chats`);
    } catch (error) {
      logger.error(`Error in deleteThread for ${threadId}:`, error);
      throw error;
    }
  }

  /**
   * Get client context for a chat formatted for Claude
   * @param chatId ID of the chat
   * @returns Client context message or null if not available
   */
  async getClientContextMessage(chatId: string): Promise<ChatCompletionMessageParam | null> {
    try {
      const chat = await Chat.findByPk(chatId);
      if (!chat || !chat.clientId || !chat.settings?.clientContext?.enabled) {
        return null;
      }

      const clientContext = await clientContextService.generateClientContextForChat(chatId);
      if (!clientContext) {
        return null;
      }

      // Return as a system message for Claude
      return {
        role: 'system',
        content: `Client Information:\n${clientContext}\n\nUse this information to personalize your responses and recommendations.`
      };
    } catch (error) {
      logger.error(`Error getting client context for chat ${chatId}:`, error);
      return null;
    }
  }

  /**
   * Update client context in a thread
   * @param chatId ID of the chat
   * @returns The thread ID with updated context
   */
  async updateClientContextInThread(chatId: string): Promise<string> {
    try {
      // Get the thread ID
      const threadId = await this.getThreadId(chatId);

      // Get the chat
      const chat = await Chat.findByPk(chatId);
      if (!chat || !chat.clientId) {
        return threadId;
      }

      // Generate client context
      const clientContext = await clientContextService.generateClientContextForChat(chatId);
      if (!clientContext) {
        return threadId;
      }

      // With Claude, we don't need to add this as a message
      // We'll include it as a system message in each request
      // Just make sure client context is enabled in settings
      if (!chat.settings.clientContext?.enabled) {
        chat.settings.clientContext = {
          enabled: true,
          clientId: chat.clientId,
          contextType: 'standard'
        };
        await chat.save();
      }

      return threadId;
    } catch (error) {
      logger.error(`Error updating client context in thread for chat ${chatId}:`, error);
      throw error;
    }
  }
}

export default new ThreadManagerService();