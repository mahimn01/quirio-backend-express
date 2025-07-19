/**
 * @file websocketService.stopMessage.spec.ts
 * Unit tests for WebSocket stop message functionality
 */

import { Server as HTTPServer } from 'http';
import { Server as WebSocketServer } from 'socket.io';
import { io as Client, Socket as ClientSocket } from 'socket.io-client';
import websocketService from '../../../src/services/websocketService';
import streamingService from '../../../src/services/streamingService';
import { Message } from '../../../src/models/message.model';

// Mock dependencies
const mockCancelStream = jest.fn();
const mockIsDuplicateStopRequest = jest.fn().mockReturnValue(false);

jest.mock('../../../src/services/streamingService', () => ({
	default: {
		cancelStream: mockCancelStream,
		isDuplicateStopRequest: mockIsDuplicateStopRequest,
	},
}));

jest.mock('../../../src/middleware/auth', () => ({
	verifyToken: jest.fn().mockResolvedValue({ userId: 'test-user-123' }),
}));

jest.mock('../../../src/lib/logger', () => ({
	info: jest.fn(),
	warn: jest.fn(),
	error: jest.fn(),
	debug: jest.fn(),
}));

jest.mock('../../../src/models/message.model', () => ({
	Message: {
		findByPk: jest.fn(),
	},
}));

describe('WebSocketService - Stop Message Handler', () => {
	let httpServer: HTTPServer;
	let clientSocket: ClientSocket;
	let serverPort: number;

	beforeAll((done) => {
		// Create HTTP server
		httpServer = new HTTPServer();
		
		// Initialize WebSocket service
		websocketService.initialize(httpServer);
		
		// Start server on random port
		httpServer.listen(() => {
			const address = httpServer.address();
			serverPort = typeof address === 'object' && address ? address.port : 3000;
			done();
		});
	});

	afterAll((done) => {
		httpServer.close(done);
	});

	beforeEach((done) => {
		// Create client connection
		clientSocket = Client(`http://localhost:${serverPort}`, {
			auth: {
				token: 'valid-test-token'
			}
		});
		
		clientSocket.on('connect', () => {
			done();
		});
	});

	afterEach(() => {
		if (clientSocket.connected) {
			clientSocket.disconnect();
		}
		jest.clearAllMocks();
	});

	describe('stop:message event handler', () => {
		it('should handle valid stop message request', (done) => {
			const testData = {
				messageId: 'test-message-123',
				chatId: 'test-chat-456'
			};

			// Mock message exists and is not completed
			(Message.findByPk as jest.Mock).mockResolvedValue({
				id: testData.messageId,
				status: 'STREAMING',
			});

			// Mock successful cancellation
			mockCancelStream.mockResolvedValue(undefined);

			// Listen for cancelling event
			clientSocket.on('message:cancelling', (data: any) => {
				expect(data).toMatchObject({
					messageId: testData.messageId,
					chatId: testData.chatId,
					userId: 'test-user-123',
					timestamp: expect.any(Number)
				});
				done();
			});

			// Emit stop message request
			clientSocket.emit('stop:message', testData);
		});

		it('should validate messageId is required', (done) => {
			const testData = {
				chatId: 'test-chat-456'
				// messageId missing
			};

			// Listen for error event
			clientSocket.on('message:error', (data: any) => {
				expect(data).toMatchObject({
					chatId: testData.chatId,
					error: 'Invalid messageId format',
					timestamp: expect.any(Number),
					requestId: expect.any(String)
				});
				done();
			});

			// Emit invalid stop message request
			clientSocket.emit('stop:message', testData);
		});

		it('should validate chatId is required', (done) => {
			const testData = {
				messageId: 'test-message-123'
				// chatId missing
			};

			// Listen for error event
			clientSocket.on('message:error', (data: any) => {
				expect(data).toMatchObject({
					messageId: testData.messageId,
					error: 'Invalid chatId format',
					timestamp: expect.any(Number),
					requestId: expect.any(String)
				});
				done();
			});

			// Emit invalid stop message request
			clientSocket.emit('stop:message', testData);
		});

		it('should validate messageId format', (done) => {
			const testData = {
				messageId: '', // empty string
				chatId: 'test-chat-456'
			};

			// Listen for error event
			clientSocket.on('message:error', (data: any) => {
				expect(data).toMatchObject({
					messageId: testData.messageId,
					chatId: testData.chatId,
					error: 'Invalid request: messageId and chatId are required',
					timestamp: expect.any(Number),
					requestId: expect.any(String)
				});
				done();
			});

			// Emit invalid stop message request
			clientSocket.emit('stop:message', testData);
		});

		it('should validate chatId format', (done) => {
			const testData = {
				messageId: 'test-message-123',
				chatId: '' // empty string
			};

			// Listen for error event
			clientSocket.on('message:error', (data: any) => {
				expect(data).toMatchObject({
					messageId: testData.messageId,
					chatId: testData.chatId,
					error: 'Invalid request: messageId and chatId are required',
					timestamp: expect.any(Number),
					requestId: expect.any(String)
				});
				done();
			});

			// Emit invalid stop message request
			clientSocket.emit('stop:message', testData);
		});

		it('should handle StreamingService errors gracefully', (done) => {
			const testData = {
				messageId: 'test-message-123',
				chatId: 'test-chat-456'
			};

			// Mock message exists and is not completed
			(Message.findByPk as jest.Mock).mockResolvedValue({
				id: testData.messageId,
				status: 'STREAMING',
			});

			// Mock StreamingService error
			mockCancelStream.mockRejectedValue(
				new Error('StreamingService error')
			);

			// Listen for error event
			clientSocket.on('message:error', (data: any) => {
				expect(data).toMatchObject({
					messageId: testData.messageId,
					chatId: testData.chatId,
					error: 'StreamingService error',
					timestamp: expect.any(Number),
					requestId: expect.any(String)
				});
				done();
			});

			// Emit stop message request
			clientSocket.emit('stop:message', testData);
		});

		it('should call StreamingService.cancelStream with correct parameters', (done) => {
			const testData = {
				messageId: 'test-message-123',
				chatId: 'test-chat-456'
			};

			// Mock message exists and is not completed
			(Message.findByPk as jest.Mock).mockResolvedValue({
				id: testData.messageId,
				status: 'STREAMING',
			});

			// Mock successful cancellation
			mockCancelStream.mockResolvedValue(undefined);

			// Listen for cancelling event to know the handler was called
			clientSocket.on('message:cancelling', () => {
				// Verify StreamingService was called with correct parameters including context
				expect(mockCancelStream).toHaveBeenCalledWith(
					testData.messageId,
					testData.chatId,
					expect.objectContaining({
						requestId: expect.any(String),
						userId: 'test-user-123',
						requestStartTime: expect.any(Number),
						source: 'websocket',
					})
				);
				done();
			});

			// Emit stop message request
			clientSocket.emit('stop:message', testData);
		});

		it('should handle non-existent message gracefully', (done) => {
			const testData = {
				messageId: 'non-existent-message',
				chatId: 'test-chat-456'
			};

			// Mock message not found
			(Message.findByPk as jest.Mock).mockResolvedValue(null);

			// Listen for error event
			clientSocket.on('message:error', (data: any) => {
				expect(data).toMatchObject({
					messageId: testData.messageId,
					chatId: testData.chatId,
					error: 'Message not found',
					type: 'message_not_found',
					timestamp: expect.any(Number),
					requestId: expect.any(String)
				});
				done();
			});

			// Emit stop message request
			clientSocket.emit('stop:message', testData);
		});

		it('should handle already completed message as no-op', (done) => {
			const testData = {
				messageId: 'completed-message',
				chatId: 'test-chat-456'
			};

			// Mock message already completed
			(Message.findByPk as jest.Mock).mockResolvedValue({
				id: testData.messageId,
				status: 'SENT',
			});

			// Listen for cancellation complete event (no-op)
			clientSocket.on('message:cancelled', (data: any) => {
				expect(data).toMatchObject({
					messageId: testData.messageId,
					chatId: testData.chatId,
					method: 'no_op_already_complete',
					claudeStopSuccess: false,
					originalStatus: 'SENT',
					reason: 'Message already in SENT status',
					requestId: expect.any(String),
					timestamp: expect.any(Number)
				});
				done();
			});

			// Emit stop message request
			clientSocket.emit('stop:message', testData);
		});

		it('should handle duplicate stop request', (done) => {
			const testData = {
				messageId: 'test-message-123',
				chatId: 'test-chat-456'
			};

			// Mock duplicate request detection
			mockIsDuplicateStopRequest.mockReturnValue(true);

			// Listen for error event
			clientSocket.on('message:error', (data: any) => {
				expect(data).toMatchObject({
					messageId: testData.messageId,
					chatId: testData.chatId,
					error: 'Stop request already in progress',
					type: 'duplicate_request',
					timestamp: expect.any(Number),
					requestId: expect.any(String)
				});
				done();
			});

			// Emit stop message request
			clientSocket.emit('stop:message', testData);
		});
	});
});