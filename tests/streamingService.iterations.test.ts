import streamingService from '../src/services/streamingService';

// Patch websocketService emitters to no-ops to avoid needing an initialized socket server
// eslint-disable-next-line @typescript-eslint/no-var-requires
const websocketSvc = require('../src/services/websocketService').default;
if (websocketSvc) {
  websocketSvc.emitStreamChunk = jest.fn();
  websocketSvc.emitMessageUpdate = jest.fn();
  if (!websocketSvc.messageSnapshots) websocketSvc.messageSnapshots = new Map();
}

describe('StreamingService iteration detection', () => {
  const chatId = 'chat-test-1';
  const messageId = 'msg-test-1';

  beforeEach(() => {
    // Reset internal activeStreams for a clean slate
    (streamingService as any).activeStreams?.clear?.();
  });

  test('detects new iteration when provider requestId changes and accumulates text across iterations', () => {
    // Iteration #1 (provider stream id: reqA)
    streamingService.handleTextChunk(messageId, chatId, 'Hello ', 0, 'reqA');
    streamingService.handleTextChunk(messageId, chatId, 'world', 0, 'reqA');

    let stream = (streamingService as any).activeStreams.get(messageId);
    expect(stream).toBeTruthy();
    expect(stream.currentRequestId).toBe('reqA');
    expect(stream.currentIteration).toBe(1);
    expect(stream.text).toBe('Hello world');
    expect(stream.iterationHistory).toEqual([]);

    // Iteration #2 (provider stream id: reqB)
    streamingService.handleTextChunk(messageId, chatId, ' Next', 1, 'reqB');

    stream = (streamingService as any).activeStreams.get(messageId);
    expect(stream.currentRequestId).toBe('reqB');
    expect(stream.currentIteration).toBe(2);
    // Previous iteration text moved to history and current text holds latest iteration chunk(s)
    expect(stream.iterationHistory).toEqual(['Hello world']);
    expect(stream.text).toBe(' Next');
    // Accumulated text should include both iterations in order
    expect(stream.accumulatedText).toContain('Hello world');
    expect(stream.accumulatedText).toContain(' Next');
    expect(stream.accumulatedText).toBe('Hello world Next');
  });

  test('does not create new iteration when requestId stays the same', () => {
    streamingService.handleTextChunk(messageId, chatId, 'A', 0, 'same');
    streamingService.handleTextChunk(messageId, chatId, 'B', 0, 'same');

    const stream = (streamingService as any).activeStreams.get(messageId);
    expect(stream.currentRequestId).toBe('same');
    expect(stream.currentIteration).toBe(1);
    expect(stream.iterationHistory).toEqual([]);
    expect(stream.text).toBe('AB');
    expect(stream.accumulatedText).toBe('AB');
  });
});
