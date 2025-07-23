// tests/unit-tests/models/message.error-tracking.test.ts
import { Message, AIErrorType, AIErrorCode, MessageStatus, MessagePhase, AIErrorContext, initMessageModel } from '../../../src/models/message.model';
import { sequelize } from '../../../src/config/database';

describe('Message Error Tracking', () => {
  beforeAll(async () => {
    // Initialize Message model
    initMessageModel(sequelize);
    
    // Sync database - create tables without foreign key constraints for testing
    await sequelize.sync({ force: true });
  });

  afterAll(async () => {
    await sequelize.close();
  });

  beforeEach(async () => {
    await Message.destroy({ where: {}, truncate: true });
  });

  describe('Error Status Update Methods', () => {
    let message: Message;

    beforeEach(async () => {
      message = await Message.create({
        chatId: '123e4567-e89b-12d3-a456-426614174000',
        text: 'Test message',
        isBot: true,
        status: MessageStatus.PROCESSING,
        phase: MessagePhase.THINKING
      });
    });

    describe('setError', () => {
      it('should set error information correctly', async () => {
        const errorContext: AIErrorContext = {
          userId: 'user123',
          chatId: message.chatId,
          requestId: 'req123',
          attemptCount: 1
        };

        await message.setError(
          AIErrorType.RATE_LIMIT,
          AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
          'User has exceeded rate limit',
          errorContext,
          true
        );

        expect(message.errorType).toBe(AIErrorType.RATE_LIMIT);
        expect(message.errorCode).toBe(AIErrorCode.USER_RATE_LIMIT_EXCEEDED);
        expect(message.aiErrorMessage).toBe('User has exceeded rate limit');
        expect(message.errorContext).toEqual(errorContext);
        expect(message.isRetryable).toBe(true);
        expect(message.status).toBe(MessageStatus.ERROR);
        expect(message.phase).toBe(MessagePhase.ERROR);
        expect(message.errorOccurredAt).toBeInstanceOf(Date);
      });

      it('should set error without context', async () => {
        await message.setError(
          AIErrorType.NETWORK,
          AIErrorCode.CONNECTION_TIMEOUT,
          'Connection timeout occurred'
        );

        expect(message.errorType).toBe(AIErrorType.NETWORK);
        expect(message.errorCode).toBe(AIErrorCode.CONNECTION_TIMEOUT);
        expect(message.aiErrorMessage).toBe('Connection timeout occurred');
        expect(message.errorContext).toEqual({});
        expect(message.isRetryable).toBe(false);
      });
    });

    describe('incrementRetryCount', () => {
      it('should increment retry count from 0', async () => {
        await message.incrementRetryCount();

        expect(message.retryCount).toBe(1);
        expect(message.lastRetryAt).toBeInstanceOf(Date);
      });

      it('should increment existing retry count', async () => {
        message.retryCount = 2;
        await message.save();

        await message.incrementRetryCount();

        expect(message.retryCount).toBe(3);
        expect(message.lastRetryAt).toBeInstanceOf(Date);
      });
    });

    describe('markErrorResolved', () => {
      it('should mark error as resolved and update status', async () => {
        await message.setError(
          AIErrorType.SERVICE_OVERLOAD,
          AIErrorCode.SERVICE_OVERLOADED,
          'Service is overloaded'
        );

        await message.markErrorResolved();

        expect(message.errorResolvedAt).toBeInstanceOf(Date);
        expect(message.status).toBe(MessageStatus.COMPLETED);
        expect(message.phase).toBe(MessagePhase.COMPLETE);
      });

      it('should not change status if not in error state', async () => {
        message.status = MessageStatus.STREAMING;
        message.phase = MessagePhase.RESPONSE;
        await message.save();

        await message.markErrorResolved();

        expect(message.errorResolvedAt).toBeInstanceOf(Date);
        expect(message.status).toBe(MessageStatus.STREAMING);
        expect(message.phase).toBe(MessagePhase.RESPONSE);
      });
    });

    describe('updateErrorContext', () => {
      it('should update error context with additional information', async () => {
        const initialContext: AIErrorContext = {
          userId: 'user123',
          attemptCount: 1
        };

        await message.setError(
          AIErrorType.TOOL_ITERATIONS,
          AIErrorCode.MAX_TOOL_ITERATIONS,
          'Max tool iterations reached',
          initialContext
        );

        const additionalContext = {
          stackTrace: 'Error stack trace here',
          userAgent: 'Mozilla/5.0...'
        };

        await message.updateErrorContext(additionalContext);

        expect(message.errorContext).toMatchObject({
          ...initialContext,
          ...additionalContext
        });
        expect(message.errorContext?.timestamp).toBeInstanceOf(Date);
      });
    });
  });

  describe('Helper Methods', () => {
    let message: Message;

    beforeEach(async () => {
      message = await Message.create({
        chatId: '123e4567-e89b-12d3-a456-426614174000',
        text: 'Test message',
        isBot: true,
        status: MessageStatus.PROCESSING,
        phase: MessagePhase.THINKING
      });
    });

    describe('hasError', () => {
      it('should return false when no error is set', () => {
        expect(message.hasError()).toBe(false);
      });

      it('should return true when error is set', async () => {
        await message.setError(
          AIErrorType.CONTEXT_LIMIT,
          AIErrorCode.CONTEXT_TOO_LARGE,
          'Context too large'
        );

        expect(message.hasError()).toBe(true);
      });
    });

    describe('isErrorRetryable', () => {
      it('should return false when error is not retryable', async () => {
        await message.setError(
          AIErrorType.AUTHENTICATION,
          'AUTH_FAILED',
          'Authentication failed',
          {},
          false
        );

        expect(message.isErrorRetryable()).toBe(false);
      });

      it('should return true when error is retryable and under retry limit', async () => {
        await message.setError(
          AIErrorType.RATE_LIMIT,
          AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
          'Rate limit exceeded',
          {},
          true
        );

        expect(message.isErrorRetryable()).toBe(true);
      });

      it('should return false when retry count exceeds limit', async () => {
        await message.setError(
          AIErrorType.RATE_LIMIT,
          AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
          'Rate limit exceeded',
          {},
          true
        );

        message.retryCount = 3;
        await message.save();

        expect(message.isErrorRetryable()).toBe(false);
      });
    });

    describe('getErrorSummary', () => {
      it('should return error summary with all fields', async () => {
        const errorContext: AIErrorContext = {
          userId: 'user123',
          attemptCount: 1
        };

        await message.setError(
          AIErrorType.SERVICE_OVERLOAD,
          AIErrorCode.SERVICE_UNAVAILABLE,
          'Service unavailable',
          errorContext,
          true
        );

        await message.incrementRetryCount();
        await message.markErrorResolved();

        const summary = message.getErrorSummary();

        expect(summary).toMatchObject({
          type: AIErrorType.SERVICE_OVERLOAD,
          code: AIErrorCode.SERVICE_UNAVAILABLE,
          message: 'Service unavailable',
          retryCount: 1,
          isRetryable: true
        });
        expect(summary.occurredAt).toBeInstanceOf(Date);
        expect(summary.lastRetryAt).toBeInstanceOf(Date);
        expect(summary.resolvedAt).toBeInstanceOf(Date);
      });

      it('should return summary with default values for no error', () => {
        const summary = message.getErrorSummary();

        expect(summary).toMatchObject({
          type: null,
          code: null,
          message: null,
          occurredAt: null,
          retryCount: 0,
          isRetryable: false,
          lastRetryAt: null,
          resolvedAt: null
        });
      });
    });
  });

  describe('Static Methods', () => {
    beforeEach(async () => {
      // Create test messages with different error types
      const chatId1 = '123e4567-e89b-12d3-a456-426614174001';
      const chatId2 = '123e4567-e89b-12d3-a456-426614174002';

      const message1 = await Message.create({
        chatId: chatId1,
        text: 'Message 1',
        isBot: true,
        status: MessageStatus.ERROR,
        phase: MessagePhase.ERROR
      });

      const message2 = await Message.create({
        chatId: chatId1,
        text: 'Message 2',
        isBot: true,
        status: MessageStatus.ERROR,
        phase: MessagePhase.ERROR
      });

      const message3 = await Message.create({
        chatId: chatId2,
        text: 'Message 3',
        isBot: true,
        status: MessageStatus.COMPLETED,
        phase: MessagePhase.COMPLETE
      });

      await message1.setError(
        AIErrorType.RATE_LIMIT,
        AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
        'Rate limit exceeded',
        {},
        true
      );

      await message2.setError(
        AIErrorType.CONTEXT_LIMIT,
        AIErrorCode.CONTEXT_TOO_LARGE,
        'Context too large',
        {},
        false
      );

      await message2.incrementRetryCount();
      await message2.markErrorResolved();
    });

    describe('findMessagesWithErrors', () => {
      it('should find all messages with errors', async () => {
        const messages = await Message.findMessagesWithErrors();

        expect(messages).toHaveLength(2);
        expect(messages.every(m => m.hasError())).toBe(true);
      });

      it('should filter by chat ID', async () => {
        const chatId = '123e4567-e89b-12d3-a456-426614174001';
        const messages = await Message.findMessagesWithErrors(chatId);

        expect(messages).toHaveLength(2);
        expect(messages.every(m => m.chatId === chatId)).toBe(true);
      });

      it('should filter by error type', async () => {
        const messages = await Message.findMessagesWithErrors(
          undefined,
          AIErrorType.RATE_LIMIT
        );

        expect(messages).toHaveLength(1);
        expect(messages[0].errorType).toBe(AIErrorType.RATE_LIMIT);
      });

      it('should respect limit parameter', async () => {
        const messages = await Message.findMessagesWithErrors(
          undefined,
          undefined,
          1
        );

        expect(messages).toHaveLength(1);
      });
    });

    describe('getErrorStatistics', () => {
      it('should return comprehensive error statistics', async () => {
        const stats = await Message.getErrorStatistics();

        expect(stats.totalErrors).toBe(2);
        expect(stats.errorsByType).toEqual({
          [AIErrorType.RATE_LIMIT]: 1,
          [AIErrorType.CONTEXT_LIMIT]: 1
        });
        expect(stats.errorsByCode).toEqual({
          [AIErrorCode.USER_RATE_LIMIT_EXCEEDED]: 1,
          [AIErrorCode.CONTEXT_TOO_LARGE]: 1
        });
        expect(stats.averageRetryCount).toBe(0.5); // (0 + 1) / 2
        expect(stats.resolvedErrors).toBe(1);
      });

      it('should filter by date range', async () => {
        const startDate = new Date(Date.now() - 24 * 60 * 60 * 1000); // 24 hours ago
        const endDate = new Date();

        const stats = await Message.getErrorStatistics(startDate, endDate);

        expect(stats.totalErrors).toBe(2);
      });
    });
  });

  describe('JSON Serialization', () => {
    it('should properly serialize error context in toJSON', async () => {
      const message = await Message.create({
        chatId: '123e4567-e89b-12d3-a456-426614174000',
        text: 'Test message',
        isBot: true,
        status: MessageStatus.PROCESSING,
        phase: MessagePhase.THINKING
      });

      const errorContext: AIErrorContext = {
        userId: 'user123',
        additionalInfo: { key: 'value' }
      };

      await message.setError(
        AIErrorType.UNKNOWN,
        'UNKNOWN_ERROR',
        'Unknown error occurred',
        errorContext
      );

      const json = message.toJSON();

      expect(json.errorContext).toEqual(errorContext);
      expect(typeof json.errorContext).toBe('object');
    });
  });
});