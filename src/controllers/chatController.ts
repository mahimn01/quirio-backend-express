/**
 * @file chatController.ts
 * Enterprise-grade chat controller with streaming and tool support
 */

import { Request, Response } from 'express';
import { Chat } from '../models/chat.model';
import { Message } from '../models/message.model';
import { Server as SocketIOServer } from 'socket.io';
import { Op } from 'sequelize';
import { generateAIResponseForChat } from '../services/ai/assistantService';
import { MessageAttachment, StreamingOptions } from '../services/ai/types';
import { processAIMessage } from '../utils/aiMessageProcessor';
import threadManager from '../services/ai/threadManagerService';
import logger from '../lib/logger';
import { EventEmitter } from 'events';

const sseEmitter = new EventEmitter();

interface AuthenticatedRequest extends Request {
  user: { userId: string };
  io?: SocketIOServer;
}

interface StreamOptions {
  enabled: boolean;
  clientId?: string;
}

/**
 * Save completed message to database with proper error handling
 */
async function saveCompletedMessage(
  chatId: string,
  text: string,
  uiControls: any = null,
  status: 'sending' | 'sent' | 'error' = 'sent',
): Promise<Message> {
  try {
    let messageText = text;
    if (uiControls) {
      const uiControlsJson = JSON.stringify(uiControls, null, 2);
      messageText += `\n\n\`\`\`json\n${uiControlsJson}\n\`\`\``;
    }

    const botMessage = await Message.create({
      chatId,
      text: messageText,
      isBot: true,
      status,
    });

    const chat = await Chat.findByPk(chatId);
    if (chat) {
      chat.lastMessage = text.substring(0, 255);
      chat.messageCount = (chat.messageCount || 0) + 1;
      await chat.save();
    }

    return botMessage;
  } catch (error) {
    logger.error('Error saving completed message:', error);
    throw error;
  }
}

/**
 * Handle streaming response with SSE and proper tool call integration
 */
async function handleStreamingResponse(
  req: Request,
  res: Response,
  chatId: string,
  text: string,
  attachments: MessageAttachment[],
  userMessage: Message,
  streamOptions: StreamOptions,
): Promise<void> {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const sendEvent = (event: string, data: any) => {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
    if ((res as any).flush) (res as any).flush();
  };

  let finalMessageText = '';
  let finalUiControls: any = null;
  let messageStatus: 'sending' | 'sent' | 'error' = 'sending';
  let connectionClosed = false;

  req.on('close', () => {
    connectionClosed = true;
    logger.info(`SSE connection closed for chat ${chatId}`);
  });

  sendEvent('start', {
    chatId,
    messageId: userMessage.id,
    timestamp: Date.now(),
  });

  const streamingCallbacks: StreamingOptions = {
    onStart: () => {
      if (connectionClosed) return;
      sendEvent('thinking', { message: 'Assistant is processing...' });
    },
    onChunk: (chunk, fullText) => {
      if (connectionClosed) return;
      sendEvent('chunk', { text: chunk, fullText });
      finalMessageText = fullText;
    },
    onToolCall: (toolCall) => {
      if (connectionClosed) return;
      sendEvent('tool_call_start', {
        id: toolCall.id,
        name: toolCall.name,
        message: `Processing ${toolCall.name.replace(/_/g, ' ')}...`,
      });
    },
    onToolCallUpdate: (toolCall) => {
      if (connectionClosed) return;
      sendEvent('tool_call_update', {
        id: toolCall.id,
        name: toolCall.name,
        status: toolCall.status,
      });
    },
    onToolCallComplete: (toolCall) => {
      if (connectionClosed) return;
      sendEvent('tool_call_complete', {
        id: toolCall.id,
        name: toolCall.name,
        message: `Completed ${toolCall.name.replace(/_/g, ' ')}`,
      });
    },
    onFollowUpStart: () => {
      if (connectionClosed) return;
      sendEvent('followup_start', {
        message: 'Generating final response...',
      });
      finalMessageText = '';
    },
    onComplete: async (fullMessage) => {
      if (connectionClosed) return;
      const processedMessage = processAIMessage(finalMessageText);
      finalMessageText = processedMessage.text;
      finalUiControls = processedMessage.uiControls;
      messageStatus = 'sent';

      sendEvent('complete', {
        text: finalMessageText,
        uiControls: finalUiControls,
      });

      const botMessage = await saveCompletedMessage(
        chatId,
        finalMessageText,
        finalUiControls,
      );
      sendEvent('saved', { messageId: botMessage.id });
      sendEvent('end', { timestamp: Date.now() });
      res.end();
    },
    onFollowUpComplete: async (fullMessage) => {
      if (connectionClosed) return;
      const processedMessage = processAIMessage(finalMessageText);
      finalMessageText = processedMessage.text;
      finalUiControls = processedMessage.uiControls;
      messageStatus = 'sent';

      sendEvent('complete', {
        text: finalMessageText,
        uiControls: finalUiControls,
      });

      const botMessage = await saveCompletedMessage(
        chatId,
        finalMessageText,
        finalUiControls,
      );
      sendEvent('saved', { messageId: botMessage.id });
      sendEvent('end', { timestamp: Date.now() });
      res.end();
    },
    onError: async (error) => {
      if (connectionClosed) return;
      logger.error('Streaming error:', error);
      messageStatus = 'error';

      sendEvent('error', {
        message: 'Error occurred during processing',
        details: error instanceof Error ? error.message : 'Unknown error',
      });

      const fallbackText = 'I apologize, an error occurred. Please try again.';
      const botMessage = await saveCompletedMessage(
        chatId,
        fallbackText,
        null,
        'error',
      );
      sendEvent('saved', { messageId: botMessage.id });
      sendEvent('end', { timestamp: Date.now() });
      res.end();
    },
  };

  try {
    await generateAIResponseForChat(chatId, text, attachments, streamingCallbacks);
  } catch (error) {
    streamingCallbacks.onError?.(error);
  }
}

/**
 * Handle standard non-streaming response
 */
async function handleStandardResponse(
  res: Response,
  req: Request,
  chatId: string,
  text: string,
  attachments: MessageAttachment[],
  userMessage: Message,
  chat: Chat,
): Promise<void> {
  const startTime = Date.now();

  try {
    const { responseText, uiControlJSON } = await generateAIResponseForChat(
      chatId,
      text,
      attachments,
    );
    const processedMessage = processAIMessage(responseText);
    let botMessageText = processedMessage.text;

    if (uiControlJSON && Object.keys(uiControlJSON).length > 0) {
      const jsonString =
        typeof uiControlJSON === 'string'
          ? uiControlJSON
          : JSON.stringify(uiControlJSON, null, 2);
      botMessageText += `\n\n\`\`\`json\n${jsonString}\n\`\`\``;
    }

    const botMessage = await Message.create({
      chatId,
      text: botMessageText,
      isBot: true,
      status: 'sent',
    });

    chat.lastMessage = botMessageText.substring(0, 255);
    chat.messageCount = (chat.messageCount || 0) + 2;
    await chat.save();

    const authenticatedReq = req as AuthenticatedRequest;
    if (authenticatedReq.io) {
      authenticatedReq.io.to(chatId).emit('newMessage', userMessage.toJSON());
      authenticatedReq.io.to(chatId).emit('newMessage', botMessage.toJSON());
    }

    logger.info(`AI response generated in ${Date.now() - startTime}ms`);
    res.status(201).json({
      userMessage: userMessage.toJSON(),
      botMessage: botMessage.toJSON(),
    });
  } catch (error) {
    logger.error('Error generating AI response:', error);
    const fallbackMessage = await Message.create({
      chatId,
      text: 'I apologize, an error occurred. Please try again.',
      isBot: true,
      status: 'error',
    });

    chat.messageCount = (chat.messageCount || 0) + 2;
    await chat.save();

    res.status(201).json({
      userMessage: userMessage.toJSON(),
      botMessage: fallbackMessage.toJSON(),
      error: 'AI processing error',
    });
  }
}

const chatController = {
  createChat: async (req: Request, res: Response): Promise<void> => {
    const authenticatedReq = req as AuthenticatedRequest;
    try {
      const { title, initialMessage, initialAttachments, clientId, settings } = authenticatedReq.body;
      const userId = authenticatedReq.user.userId;

      if (!title) {
        res.status(400).json({ error: 'Title is required' });
        return;
      }

      const chat = await Chat.create({
        title,
        userId,
        lastMessage: initialMessage?.substring(0, 255) || '',
        messageCount: initialMessage ? 2 : 0,
        settings: settings || { tools: { enabled: true, selectedTools: [] } },
        clientId: clientId || null,
      });

      await threadManager.createThread(chat.id);

      let userMessage: Message | null = null;
      let botMessage: Message | null = null;

      if (initialMessage) {
        userMessage = await Message.create({
          chatId: chat.id,
          text: initialMessage,
          isBot: false,
          attachments: initialAttachments || [],
          status: 'sent',
        });

        try {
          const { responseText, uiControlJSON } = await generateAIResponseForChat(
            chat.id,
            initialMessage,
            initialAttachments || [],
          );
          const botMessageText = uiControlJSON
            ? `${responseText}\n\n\`\`\`json\n${JSON.stringify(uiControlJSON, null, 2)}\n\`\`\``
            : responseText;

          botMessage = await Message.create({
            chatId: chat.id,
            text: botMessageText,
            isBot: true,
            status: 'sent',
          });

          chat.lastMessage = botMessageText.substring(0, 255);
          await chat.save();
        } catch (error) {
          logger.error('Error generating initial response:', error);
          botMessage = await Message.create({
            chatId: chat.id,
            text: 'Hello! How can I assist you today?',
            isBot: true,
            status: 'sent',
          });
          chat.lastMessage = botMessage.text.substring(0, 255);
          await chat.save();
        }

        if (authenticatedReq.io) {
          authenticatedReq.io.to(chat.id).emit('newMessage', userMessage.toJSON());
          authenticatedReq.io.to(chat.id).emit('newMessage', botMessage.toJSON());
        }
      }

      res.status(201).json({ chatId: chat.id, userMessage, botMessage });
    } catch (error) {
      logger.error('Error creating chat:', error);
      res.status(500).json({ error: 'Failed to create chat' });
    }
  },

  getChats: async (req: Request, res: Response): Promise<void> => {
    const authenticatedReq = req as AuthenticatedRequest;
    try {
      const userId = authenticatedReq.user.userId;
      const chats = await Chat.findAll({
        where: { userId },
        order: [['updatedAt', 'DESC']],
      });
      res.json(chats);
    } catch (error) {
      logger.error('Error fetching chats:', error);
      res.status(500).json({ error: 'Failed to fetch chats' });
    }
  },

  getChat: async (req: Request, res: Response): Promise<void> => {
    const authenticatedReq = req as AuthenticatedRequest;
    try {
      const { chatId } = authenticatedReq.params;
      const userId = authenticatedReq.user.userId;
      const chat = await Chat.findOne({ where: { id: chatId, userId } });
      if (!chat) {
        res.status(404).json({ error: 'Chat not found' });
        return;
      }
      res.json(chat);
    } catch (error) {
      logger.error('Error fetching chat:', error);
      res.status(500).json({ error: 'Failed to fetch chat' });
    }
  },

  updateChat: async (req: Request, res: Response): Promise<void> => {
    const authenticatedReq = req as AuthenticatedRequest;
    try {
      const { chatId } = authenticatedReq.params;
      const { title, settings } = authenticatedReq.body;
      const userId = authenticatedReq.user.userId;
      const chat = await Chat.findOne({ where: { id: chatId, userId } });
      if (!chat) {
        res.status(404).json({ error: 'Chat not found' });
        return;
      }
      if (title) chat.title = title;
      if (settings) chat.settings = { ...chat.settings, ...settings };
      await chat.save();
      res.json(chat);
    } catch (error) {
      logger.error('Error updating chat:', error);
      res.status(500).json({ error: 'Failed to update chat' });
    }
  },

  updateChatSettings: async (req: Request, res: Response): Promise<void> => {
    const authenticatedReq = req as AuthenticatedRequest;
    try {
      const { chatId } = authenticatedReq.params;
      const { settings } = authenticatedReq.body;
      const userId = authenticatedReq.user.userId;
      const chat = await Chat.findOne({ where: { id: chatId, userId } });
      if (!chat) {
        res.status(404).json({ error: 'Chat not found' });
        return;
      }
      chat.settings = { ...chat.settings, ...settings };
      await chat.save();
      res.json(chat);
    } catch (error) {
      logger.error('Error updating chat settings:', error);
      res.status(500).json({ error: 'Failed to update chat settings' });
    }
  },

  updateChatTools: async (req: Request, res: Response): Promise<void> => {
    const authenticatedReq = req as AuthenticatedRequest;
    try {
      const { chatId } = authenticatedReq.params;
      const { tools } = authenticatedReq.body;
      const userId = authenticatedReq.user.userId;
      const chat = await Chat.findOne({ where: { id: chatId, userId } });
      if (!chat) {
        res.status(404).json({ error: 'Chat not found' });
        return;
      }
      chat.settings = {
        ...chat.settings,
        tools: { ...chat.settings.tools, ...tools, enabled: true },
      };
      await chat.save();
      res.json(chat);
    } catch (error) {
      logger.error('Error updating chat tools:', error);
      res.status(500).json({ error: 'Failed to update chat tools' });
    }
  },

  deleteChat: async (req: Request, res: Response): Promise<void> => {
    const authenticatedReq = req as AuthenticatedRequest;
    try {
      const { chatId } = authenticatedReq.params;
      const userId = authenticatedReq.user.userId;
      const chat = await Chat.findOne({ where: { id: chatId, userId } });
      if (!chat) {
        res.status(404).json({ error: 'Chat not found' });
        return;
      }

      if (chat.openaiThreadId || chat.claudeThreadId) {
        try {
          const threadIdToDelete = chat.openaiThreadId || chat.claudeThreadId || '';
          await threadManager.deleteThread(threadIdToDelete);
        } catch (threadError) {
          logger.error('Error deleting thread:', threadError);
        }
      }

      await chat.destroy();
      res.json({ message: 'Chat deleted successfully' });
    } catch (error) {
      logger.error('Error deleting chat:', error);
      res.status(500).json({ error: 'Failed to delete chat' });
    }
  },

  addMessage: async (req: Request, res: Response): Promise<void> => {
    const authenticatedReq = req as AuthenticatedRequest;
    try {
      const { chatId } = authenticatedReq.params;
      const { text, attachments = [], stream = false } = authenticatedReq.body;
      const userId = authenticatedReq.user.userId;

      if (!text || typeof text !== 'string') {
        res.status(400).json({ error: 'Message text is required' });
        return;
      }

      const chat = await Chat.findOne({ where: { id: chatId, userId } });
      if (!chat) {
        res.status(404).json({ error: 'Chat not found' });
        return;
      }

      const userMessage = await Message.create({
        chatId,
        text,
        isBot: false,
        attachments,
        status: 'sent',
      });

      const streamOptions: StreamOptions = {
        enabled: stream,
        clientId: `${chatId}-${Date.now()}`,
      };
      if (streamOptions.enabled) {
        await handleStreamingResponse(
          authenticatedReq,
          res,
          chatId,
          text,
          attachments,
          userMessage,
          streamOptions,
        );
      } else {
        await handleStandardResponse(
          res,
          authenticatedReq,
          chatId,
          text,
          attachments,
          userMessage,
          chat,
        );
      }
    } catch (error) {
      logger.error('Error adding message:', error);
      res.status(500).json({ error: 'Failed to add message' });
    }
  },

  updateChatClient: async (req: Request, res: Response): Promise<void> => {
    const authenticatedReq = req as AuthenticatedRequest;
    try {
      const { chatId } = authenticatedReq.params;
      const { clientId } = authenticatedReq.body;
      const userId = authenticatedReq.user.userId;

      const chat = await Chat.findOne({ where: { id: chatId, userId } });
      if (!chat) {
        res.status(404).json({ error: 'Chat not found' });
        return;
      }

      const isClientChanging = chat.clientId !== clientId;
      chat.clientId = clientId || null;
      chat.settings = {
        ...chat.settings,
        clientContext: clientId
          ? { enabled: true, clientId, contextType: 'general' }
          : { enabled: false, contextType: 'general' },
      };
      await chat.save();

      if (isClientChanging) {
        await threadManager.updateClientContextInThread(chatId);
      }

      res.json(chat);
    } catch (error) {
      logger.error('Error updating chat client:', error);
      res.status(500).json({ error: 'Failed to update chat client' });
    }
  },

  refreshClientContext: async (req: Request, res: Response): Promise<void> => {
    const authenticatedReq = req as AuthenticatedRequest;
    try {
      const { chatId } = authenticatedReq.params;
      const userId = authenticatedReq.user.userId;

      const chat = await Chat.findOne({ where: { id: chatId, userId } });
      if (!chat) {
        res.status(404).json({ error: 'Chat not found' });
        return;
      }
      if (!chat.clientId) {
        res.status(400).json({ error: 'No client associated with chat' });
        return;
      }

      await threadManager.updateClientContextInThread(chatId);
      res.json({ message: 'Client context refreshed', chatId, clientId: chat.clientId });
    } catch (error) {
      logger.error('Error refreshing client context:', error);
      res.status(500).json({ error: 'Failed to refresh client context' });
    }
  },

  getMessages: async (req: Request, res: Response): Promise<void> => {
    const authenticatedReq = req as AuthenticatedRequest;
    try {
      const { chatId } = authenticatedReq.params;
      const userId = authenticatedReq.user.userId;

      const chat = await Chat.findOne({ where: { id: chatId, userId } });
      if (!chat) {
        res.status(404).json({ error: 'Chat not found' });
        return;
      }

      const messages = await Message.findAll({
        where: { chatId },
        order: [['createdAt', 'ASC']],
      });

      const processedMessages = messages.map((message) => {
        const messageJson = message.toJSON();
        if (message.isBot && message.text) {
          const { text, uiControls } = processAIMessage(message.text);
          return uiControls ? { ...messageJson, text, uiControls } : messageJson;
        }
        return messageJson;
      });

      res.json(processedMessages);
    } catch (error) {
      logger.error('Error fetching messages:', error);
      res.status(500).json({ error: 'Failed to fetch messages' });
    }
  },

  searchChats: async (req: Request, res: Response): Promise<void> => {
    const authenticatedReq = req as AuthenticatedRequest;
    try {
      const { query } = authenticatedReq.query;
      const userId = authenticatedReq.user.userId;

      if (!query || typeof query !== 'string') {
        res.status(400).json({ error: 'Search query is required' });
        return;
      }

      const chats = await Chat.findAll({
        where: {
          userId,
          [Op.or]: [
            { title: { [Op.iLike]: `%${query}%` } },
            { lastMessage: { [Op.iLike]: `%${query}%` } },
          ],
        },
      });

      res.json(chats);
    } catch (error) {
      logger.error('Error searching chats:', error);
      res.status(500).json({ error: 'Failed to search chats' });
    }
  },

  setupSSEConnection: async (req: Request, res: Response): Promise<void> => {
    const authenticatedReq = req as AuthenticatedRequest;
    try {
      const { chatId } = authenticatedReq.params;

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');

      const connectionId = `${chatId}-${Date.now()}`;
      res.write(
        `data: ${JSON.stringify({ connected: true, chatId, connectionId, timestamp: Date.now() })}\n\n`,
      );

      const eventHandler = (data: any) => {
        if (data.chatId === chatId) {
          res.write(`data: ${JSON.stringify(data)}\n\n`);
        }
      };

      sseEmitter.on('chat_update', eventHandler);
      authenticatedReq.on('close', () => {
        sseEmitter.removeListener('chat_update', eventHandler);
        logger.info(`SSE connection closed for chat ${chatId}`);
      });
    } catch (error) {
      logger.error('Error setting up SSE connection:', error);
      res.status(500).json({ error: 'Failed to setup SSE connection' });
    }
  },

  syncChatThread: async (req: Request, res: Response): Promise<void> => {
    const authenticatedReq = req as AuthenticatedRequest;
    try {
      const { chatId } = authenticatedReq.params;
      const userId = authenticatedReq.user.userId;

      const chat = await Chat.findOne({ where: { id: chatId, userId } });
      if (!chat) {
        res.status(404).json({ error: 'Chat not found' });
        return;
      }

      const threadId = await threadManager.syncThreadWithChatHistory(chatId);
      res.json({ message: 'Chat thread synchronized', threadId });
    } catch (error) {
      logger.error('Error syncing chat thread:', error);
      res.status(500).json({ error: 'Failed to sync chat thread' });
    }
  },
};

export default chatController;