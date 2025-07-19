/**
 * @file websocketService.cancellation.spec.ts
 * Unit tests for WebSocket cancellation event emissions
 */

import websocketService from '../../../src/services/websocketService';
import logger from '../../../src/lib/logger';

// Mock logger to avoid console output during tests
jest.mock('../../../src/lib/logger', () => ({
	info: jest.fn(),
	debug: jest.fn(),
	warn: jest.fn(),
	error: jest.fn(),
}));

// Mock the WebSocket server
const mockEmit = jest.fn();
const mockTo = jest.fn().mockReturnValue({ emit: mockEmit });

// Mock the io property
const mockIo = {
	to: mockTo,
};

describe('WebSocketService Cancellation Events', () => {
	beforeEach(() => {
		// Reset mocks
		jest.clearAllMocks();
		
		// Mock the io property
		(websocketService as any).io = mockIo;
		(websocketService as any).chatRooms = new Map([
			['test-chat-123', new Set(['socket1', 'socket2'])],
		]);
	});

	describe('emitCancellationStart', () => {
		it('should emit message:cancelling event with proper payload structure', () => {
			const testChatId = 'test-chat-123';
			const testMessageId = 'test-message-456';
			const testUserId = 'test-user-789';

			// Emit cancellation start
			websocketService.emitCancellationStart(testChatId, testMessageId, testUserId);

			// Verify the correct room was targeted
			expect(mockTo).toHaveBeenCalledWith(`chat:${testChatId}`);
			
			// Verify the correct event and payload were emitted
			expect(mockEmit).toHaveBeenCalledWith('message:cancelling', {
				messageId: testMessageId,
				chatId: testChatId,
				userId: testUserId,
				timestamp: expect.any(Number),
				status: 'cancelling',
			});

			// Verify timestamp is recent
			const emittedData = mockEmit.mock.calls[0][1];
			expect(Date.now() - emittedData.timestamp).toBeLessThan(1000);
		});

		it('should work without userId parameter', () => {
			const testChatId = 'test-chat-no-user';
			const testMessageId = 'test-message-no-user';

			// Emit cancellation start without userId
			websocketService.emitCancellationStart(testChatId, testMessageId);

			// Verify the event was emitted with undefined userId
			expect(mockEmit).toHaveBeenCalledWith('message:cancelling', {
				messageId: testMessageId,
				chatId: testChatId,
				userId: undefined,
				timestamp: expect.any(Number),
				status: 'cancelling',
			});
		});
	});

	describe('emitCancellationComplete', () => {
		it('should emit message:cancelled event with proper payload structure', () => {
			const testChatId = 'test-chat-complete';
			const testMessageId = 'test-message-complete';
			const testMethod = 'claude_api';
			const testClaudeSuccess = true;

			// Emit cancellation complete
			websocketService.emitCancellationComplete(
				testChatId, 
				testMessageId, 
				testMethod, 
				testClaudeSuccess
			);

			// Verify the correct room was targeted
			expect(mockTo).toHaveBeenCalledWith(`chat:${testChatId}`);
			
			// Verify the correct event and payload were emitted
			expect(mockEmit).toHaveBeenCalledWith('message:cancelled', {
				messageId: testMessageId,
				chatId: testChatId,
				timestamp: expect.any(Number),
				status: 'cancelled',
				method: testMethod,
				claudeStopSuccess: testClaudeSuccess,
			});

			// Verify timestamp is recent
			const emittedData = mockEmit.mock.calls[0][1];
			expect(Date.now() - emittedData.timestamp).toBeLessThan(1000);
		});

		it('should include additional data when provided', () => {
			const testChatId = 'test-chat-additional';
			const testMessageId = 'test-message-additional';
			const additionalData = {
				cancellationReason: 'User requested stop',
				cancelledAt: new Date(),
			};

			// Emit cancellation complete with additional data
			websocketService.emitCancellationComplete(
				testChatId, 
				testMessageId, 
				'test_method', 
				false,
				additionalData
			);

			// Verify the event was emitted with additional data
			expect(mockEmit).toHaveBeenCalledWith('message:cancelled', {
				messageId: testMessageId,
				chatId: testChatId,
				timestamp: expect.any(Number),
				status: 'cancelled',
				method: 'test_method',
				claudeStopSuccess: false,
				...additionalData,
			});
		});

		it('should use default values when optional parameters are not provided', () => {
			const testChatId = 'test-chat-defaults';
			const testMessageId = 'test-message-defaults';

			// Emit cancellation complete with minimal parameters
			websocketService.emitCancellationComplete(testChatId, testMessageId);

			// Verify default values were used
			expect(mockEmit).toHaveBeenCalledWith('message:cancelled', {
				messageId: testMessageId,
				chatId: testChatId,
				timestamp: expect.any(Number),
				status: 'cancelled',
				method: 'unknown',
				claudeStopSuccess: false,
			});
		});
	});

	describe('emitCancellationError', () => {
		it('should emit message:error event with proper payload structure', () => {
			const testChatId = 'test-chat-error';
			const testMessageId = 'test-message-error';
			const testError = 'Failed to cancel message';

			// Emit cancellation error
			websocketService.emitCancellationError(testChatId, testMessageId, testError);

			// Verify the correct room was targeted
			expect(mockTo).toHaveBeenCalledWith(`chat:${testChatId}`);
			
			// Verify the correct event and payload were emitted
			expect(mockEmit).toHaveBeenCalledWith('message:error', {
				messageId: testMessageId,
				chatId: testChatId,
				timestamp: expect.any(Number),
				error: testError,
				type: 'cancellation_error',
			});

			// Verify timestamp is recent
			const emittedData = mockEmit.mock.calls[0][1];
			expect(Date.now() - emittedData.timestamp).toBeLessThan(1000);
		});

		it('should include additional data when provided', () => {
			const testChatId = 'test-chat-error-additional';
			const testMessageId = 'test-message-error-additional';
			const testError = 'API timeout';
			const additionalData = {
				userId: 'test-user-123',
				originalError: 'Connection timeout after 5000ms',
			};

			// Emit cancellation error with additional data
			websocketService.emitCancellationError(
				testChatId, 
				testMessageId, 
				testError,
				additionalData
			);

			// Verify the event was emitted with additional data
			expect(mockEmit).toHaveBeenCalledWith('message:error', {
				messageId: testMessageId,
				chatId: testChatId,
				timestamp: expect.any(Number),
				error: testError,
				type: 'cancellation_error',
				...additionalData,
			});
		});
	});

	describe('Error handling', () => {
		it('should handle WebSocket server not initialized gracefully', () => {
			// Create a new instance without initialization
			const uninitializedService = Object.create(Object.getPrototypeOf(websocketService));
			uninitializedService.io = null;
			uninitializedService.chatRooms = new Map();

			// These should not throw errors
			expect(() => {
				uninitializedService.emitCancellationStart('chat', 'message');
			}).not.toThrow();

			expect(() => {
				uninitializedService.emitCancellationComplete('chat', 'message');
			}).not.toThrow();

			expect(() => {
				uninitializedService.emitCancellationError('chat', 'message', 'error');
			}).not.toThrow();

			// Verify warning logs were called
			expect(logger.warn).toHaveBeenCalledWith(
				expect.stringContaining('Cannot emit cancellation start')
			);
		});
	});

	describe('Logging behavior', () => {
		it('should log appropriate messages for cancellation events', () => {
			const testChatId = 'test-chat-logging';
			const testMessageId = 'test-message-logging';

			// Test cancellation start logging
			websocketService.emitCancellationStart(testChatId, testMessageId, 'user123');
			expect(logger.info).toHaveBeenCalledWith(
				expect.stringContaining(`Emitting message:cancelling for message ${testMessageId}`)
			);

			// Test cancellation complete logging
			websocketService.emitCancellationComplete(testChatId, testMessageId, 'claude_api', true);
			expect(logger.info).toHaveBeenCalledWith(
				expect.stringContaining(`Emitting message:cancelled for message ${testMessageId}`)
			);

			// Test cancellation error logging
			websocketService.emitCancellationError(testChatId, testMessageId, 'Test error');
			expect(logger.error).toHaveBeenCalledWith(
				expect.stringContaining(`Emitting message:error for cancellation failure`)
			);
		});
	});
});