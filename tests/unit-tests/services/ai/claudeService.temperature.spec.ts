import { jest } from '@jest/globals';

// Mock Anthropic SDK before importing the service
const createMockStream = (text: string): any => {
  async function* gen() {
    yield { type: 'message_start', message: { id: 'msg_1' } } as any;
    yield { type: 'content_block_start', index: 0, content_block: { id: 'cb_1', type: 'text' } } as any;
    yield { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } as any;
    yield { type: 'content_block_stop', index: 0 } as any;
    yield { type: 'message_delta', delta: { type: 'message_delta', usage: { output_tokens: 10 } } } as any;
    yield { type: 'message_stop' } as any;
  }
  return gen();
};

const messagesCreateMock = jest.fn();

jest.mock('@anthropic-ai/sdk', () => {
  return {
    __esModule: true,
    default: class AnthropicMock {
      messages = { create: messagesCreateMock } as any;
    }
  };
});

// Import after mocks are set up
import { claudeService } from '../../../../src/services/ai/claudeService';

describe('ClaudeService temperature sanitizer', () => {
  beforeAll(() => {
    process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'test-key';
  });

  beforeEach(() => {
    messagesCreateMock.mockReset();
  });

  it('omits temperature when extended thinking is disabled', async () => {
    messagesCreateMock.mockImplementationOnce(() => createMockStream('hello') as any);

    await claudeService.streamMessage(
      {
        model: 'claude-sonnet-4-20250514',
        max_tokens: 1024,
        system: 'test system',
        messages: [{ role: 'user', content: 'hi' }],
        temperature: 0.7, // should be stripped
      } as any,
      {
        enableExtendedThinking: false,
        requestId: 'test-no-thinking'
      }
    );

    expect(messagesCreateMock).toHaveBeenCalledTimes(1);
    const calledWith: any = messagesCreateMock.mock.calls[0][0];
    expect(calledWith.stream).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(calledWith, 'temperature')).toBe(false);
  });

  it('forces temperature=1 when extended thinking is enabled', async () => {
    messagesCreateMock.mockImplementationOnce(() => createMockStream('hello') as any);

    await claudeService.streamMessage(
      {
        model: 'claude-sonnet-4-20250514',
        max_tokens: 1024,
        system: 'test system',
        messages: [{ role: 'user', content: 'hi' }],
        temperature: 0.2, // should be overridden to 1
      } as any,
      {
        enableExtendedThinking: true,
        thinkingBudget: 2048,
        requestId: 'test-thinking'
      }
    );

    expect(messagesCreateMock).toHaveBeenCalledTimes(1);
    const calledWith: any = messagesCreateMock.mock.calls[0][0];
    expect(calledWith.stream).toBe(true);
    expect(calledWith.temperature).toBe(1);
    expect(calledWith.thinking?.type).toBe('enabled');
  });
});
