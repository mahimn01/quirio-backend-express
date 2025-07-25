/**
 * @file Attachment Context Manager Tests
 * Tests for attachment context maintenance across conversation turns
 * Requirements: 10.4, 10.5
 */

import { AttachmentContextManager, AttachmentReference, AttachmentRelevanceScore } from '../../../../../src/services/ai/attachments/attachmentContextManager';
import { ThreadAttachmentContextManager } from '../../../../../src/services/ai/memory/threadAttachmentContext';
import { CachedAttachment } from '../../../../../src/services/ai/attachments/attachmentMemoryManager';
import { AttachmentSummary } from '../../../../../src/services/ai/attachments/enhancedAttachmentHandler';

// Mock the ThreadAttachmentContextManager
jest.mock('../../../../../src/services/ai/memory/threadAttachmentContext');

describe('AttachmentContextManager', () => {
  let attachmentContextManager: AttachmentContextManager;
  let mockThreadContextManager: jest.Mocked<ThreadAttachmentContextManager>;

  const mockAttachment: CachedAttachment = {
    id: 'attachment-1',
    threadId: 'thread-1',
    messageId: 'message-1',
    originalAttachment: {
      id: 'attachment-1',
      name: 'test-document.pdf',
      type: 'pdf',
      size: 1024,
      path: '/path/to/file'
    } as any,
    claudeContentBlocks: [],
    summary: {
      id: 'attachment-1',
      name: 'test-document.pdf',
      type: 'pdf',
      size: 1024,
      contentPreview: 'This is a test document with important information about project requirements.',
      keyTopics: ['project', 'requirements', 'testing'],
      processingStatus: 'success',
      messageContext: 'User uploaded document for analysis'
    },
    metadata: {
      originalFileName: 'test-document.pdf',
      fileSize: 1024,
      mimeType: 'application/pdf',
      processingTime: 500,
      contentHash: 'hash123'
    },
    accessCount: 1,
    lastAccessed: new Date(),
    createdAt: new Date(),
    memorySize: 2048,
    priority: 2
  };

  beforeEach(() => {
    // Create mock thread context manager
    mockThreadContextManager = {
      getThreadContext: jest.fn(),
      recordAccess: jest.fn(),
      addAttachmentToContext: jest.fn(),
      removeAttachmentFromContext: jest.fn(),
      updateThreadContext: jest.fn(),
      serializeContext: jest.fn(),
      deserializeContext: jest.fn(),
      persistAllContexts: jest.fn(),
      loadContext: jest.fn(),
      recoverContextsOnStartup: jest.fn(),
      clearThreadContext: jest.fn(),
      getThreadIds: jest.fn(),
      getContextStatistics: jest.fn(),
      stopPersistenceTimer: jest.fn(),
      shutdown: jest.fn()
    } as any;

    // Mock the thread context
    mockThreadContextManager.getThreadContext.mockReturnValue({
      threadId: 'thread-1',
      attachments: new Map([['attachment-1', mockAttachment]]),
      attachmentSummaries: [mockAttachment.summary],
      totalMemoryUsage: 2048,
      lastPruned: new Date(),
      accessPatterns: [],
      createdAt: new Date(),
      updatedAt: new Date()
    });

    attachmentContextManager = new AttachmentContextManager(mockThreadContextManager);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('trackAttachmentReference', () => {
    it('should track direct attachment reference', async () => {
      const threadId = 'thread-1';
      const messageId = 'message-2';
      const attachmentId = 'attachment-1';

      await attachmentContextManager.trackAttachmentReference(
        threadId,
        messageId,
        attachmentId,
        'direct',
        0.9,
        'test-document.pdf',
        10
      );

      const context = attachmentContextManager.getConversationContext(threadId);
      
      expect(context.referencedAttachments).toHaveLength(1);
      expect(context.referencedAttachments[0]).toMatchObject({
        attachmentId,
        threadId,
        messageId,
        referenceType: 'direct',
        confidence: 0.9,
        extractedText: 'test-document.pdf',
        position: 10
      });

      expect(mockThreadContextManager.recordAccess).toHaveBeenCalledWith(
        threadId,
        attachmentId,
        `message-${messageId}`
      );
    });

    it('should update relevance score when tracking reference', async () => {
      const threadId = 'thread-1';
      const messageId = 'message-2';
      const attachmentId = 'attachment-1';

      await attachmentContextManager.trackAttachmentReference(
        threadId,
        messageId,
        attachmentId,
        'direct',
        0.8
      );

      const context = attachmentContextManager.getConversationContext(threadId);
      const relevanceScore = context.relevanceScores.get(attachmentId);

      expect(relevanceScore).toBeDefined();
      expect(relevanceScore!.relevanceScore).toBeGreaterThan(0);
      expect(relevanceScore!.factors.explicit).toBeGreaterThan(0);
      expect(relevanceScore!.factors.recency).toBeGreaterThan(0);
    });

    it('should handle contextual references differently than direct references', async () => {
      const threadId = 'thread-1';
      const messageId = 'message-2';
      const attachmentId = 'attachment-1';

      await attachmentContextManager.trackAttachmentReference(
        threadId,
        messageId,
        attachmentId,
        'contextual',
        0.6,
        'project requirements'
      );

      const context = attachmentContextManager.getConversationContext(threadId);
      const relevanceScore = context.relevanceScores.get(attachmentId);

      expect(relevanceScore).toBeDefined();
      expect(relevanceScore!.factors.contextual).toBeGreaterThan(0);
      expect(relevanceScore!.factors.explicit).toBe(0); // Should be 0 for contextual references
    });
  });

  describe('detectAttachmentReferences', () => {
    beforeEach(() => {
      // Add the attachment to active attachments for detection
      const context = attachmentContextManager.getConversationContext('thread-1');
      context.activeAttachments.set('attachment-1', mockAttachment);
    });

    it('should detect direct filename references', async () => {
      const messageText = 'Please analyze the test-document.pdf file I uploaded earlier.';
      
      const references = await attachmentContextManager.detectAttachmentReferences(
        'thread-1',
        'message-2',
        messageText
      );

      expect(references).toHaveLength(1);
      expect(references[0]).toMatchObject({
        attachmentId: 'attachment-1',
        referenceType: 'direct',
        confidence: 0.9,
        extractedText: 'test-document.pdf'
      });
    });

    it('should detect contextual references by topic', async () => {
      const messageText = 'What are the main project requirements mentioned in the document?';
      
      const references = await attachmentContextManager.detectAttachmentReferences(
        'thread-1',
        'message-2',
        messageText
      );

      expect(references.length).toBeGreaterThanOrEqual(1);
      
      // Should find at least one contextual reference
      const contextualRef = references.find(ref => ref.referenceType === 'contextual');
      expect(contextualRef).toBeDefined();
      expect(contextualRef).toMatchObject({
        attachmentId: 'attachment-1',
        referenceType: 'contextual',
        confidence: expect.any(Number)
      });
      expect(contextualRef!.confidence).toBeGreaterThan(0.3);
    });

    it('should detect generic attachment references', async () => {
      const messageText = 'Can you summarize the document I uploaded?';
      
      // Mock a recent attachment (within 5 minutes)
      const recentAttachment = {
        ...mockAttachment,
        createdAt: new Date(Date.now() - 2 * 60 * 1000) // 2 minutes ago
      };
      
      mockThreadContextManager.getThreadContext.mockReturnValue({
        threadId: 'thread-1',
        attachments: new Map([['attachment-1', recentAttachment]]),
        attachmentSummaries: [recentAttachment.summary],
        totalMemoryUsage: 2048,
        lastPruned: new Date(),
        accessPatterns: [],
        createdAt: new Date(),
        updatedAt: new Date()
      });

      const references = await attachmentContextManager.detectAttachmentReferences(
        'thread-1',
        'message-2',
        messageText
      );

      expect(references).toHaveLength(1);
      expect(references[0]).toMatchObject({
        attachmentId: 'attachment-1',
        referenceType: 'indirect',
        confidence: 0.6,
        extractedText: 'the document'
      });
    });

    it('should return empty array when no attachments are available', async () => {
      mockThreadContextManager.getThreadContext.mockReturnValue({
        threadId: 'thread-1',
        attachments: new Map(),
        attachmentSummaries: [],
        totalMemoryUsage: 0,
        lastPruned: new Date(),
        accessPatterns: [],
        createdAt: new Date(),
        updatedAt: new Date()
      });

      const references = await attachmentContextManager.detectAttachmentReferences(
        'thread-1',
        'message-2',
        'Please analyze the document.'
      );

      expect(references).toHaveLength(0);
    });
  });

  describe('getRelevantAttachments', () => {
    beforeEach(() => {
      const context = attachmentContextManager.getConversationContext('thread-1');
      context.activeAttachments.set('attachment-1', mockAttachment);
      context.relevanceScores.set('attachment-1', {
        attachmentId: 'attachment-1',
        relevanceScore: 0.8,
        factors: {
          recency: 0.7,
          frequency: 0.6,
          contextual: 0.5,
          explicit: 0.9
        },
        lastUpdated: new Date()
      });
    });

    it('should return relevant attachments above minimum score', async () => {
      const relevantAttachments = await attachmentContextManager.getRelevantAttachments(
        'thread-1',
        5,
        0.5
      );

      expect(relevantAttachments).toHaveLength(1);
      expect(relevantAttachments[0].id).toBe('attachment-1');
    });

    it('should filter out attachments below minimum score', async () => {
      const relevantAttachments = await attachmentContextManager.getRelevantAttachments(
        'thread-1',
        5,
        0.9 // Higher than the 0.8 score
      );

      expect(relevantAttachments).toHaveLength(0);
    });

    it('should limit results to specified limit', async () => {
      // Add multiple attachments
      const context = attachmentContextManager.getConversationContext('thread-1');
      
      for (let i = 2; i <= 10; i++) {
        const attachment = { ...mockAttachment, id: `attachment-${i}` };
        context.activeAttachments.set(`attachment-${i}`, attachment);
        context.relevanceScores.set(`attachment-${i}`, {
          attachmentId: `attachment-${i}`,
          relevanceScore: 0.7,
          factors: { recency: 0.7, frequency: 0.6, contextual: 0.5, explicit: 0.8 },
          lastUpdated: new Date()
        });
      }

      const relevantAttachments = await attachmentContextManager.getRelevantAttachments(
        'thread-1',
        3, // Limit to 3
        0.1
      );

      expect(relevantAttachments).toHaveLength(3);
    });
  });

  describe('generateContextSummary', () => {
    beforeEach(() => {
      const context = attachmentContextManager.getConversationContext('thread-1');
      context.activeAttachments.set('attachment-1', mockAttachment);
      context.referencedAttachments.push({
        attachmentId: 'attachment-1',
        threadId: 'thread-1',
        messageId: 'message-2',
        referenceType: 'direct',
        confidence: 0.9
      });
    });

    it('should generate comprehensive context summary', async () => {
      const summary = await attachmentContextManager.generateContextSummary('thread-1');

      expect(summary).toMatchObject({
        threadId: 'thread-1',
        totalAttachments: 1,
        activeAttachments: 1,
        contextualOverview: expect.stringContaining('Files: 1 pdf'),
        keyTopics: expect.arrayContaining(['project', 'requirements', 'testing'])
      });

      expect(summary.recentlyReferenced).toHaveLength(1);
      expect(summary.recentlyReferenced[0].id).toBe('attachment-1');
    });

    it('should detect structured data in attachments', async () => {
      // Mock attachment with structured data
      const structuredAttachment = {
        ...mockAttachment,
        summary: {
          ...mockAttachment.summary,
          contentPreview: 'This document contains a table with project data and charts showing progress.',
          keyTopics: ['table', 'chart', 'data', 'calculate']
        }
      };

      mockThreadContextManager.getThreadContext.mockReturnValue({
        threadId: 'thread-1',
        attachments: new Map([['attachment-1', structuredAttachment]]),
        attachmentSummaries: [structuredAttachment.summary],
        totalMemoryUsage: 2048,
        lastPruned: new Date(),
        accessPatterns: [],
        createdAt: new Date(),
        updatedAt: new Date()
      });

      const summary = await attachmentContextManager.generateContextSummary('thread-1');

      expect(summary.structuredDataSummary).toBeDefined();
      expect(summary.structuredDataSummary!.tables).toBe(1);
      expect(summary.structuredDataSummary!.charts).toBe(1);
      expect(summary.structuredDataSummary!.calculations).toContain('calculate');
    });
  });

  describe('getAttachmentContextForClaude', () => {
    beforeEach(() => {
      const context = attachmentContextManager.getConversationContext('thread-1');
      context.activeAttachments.set('attachment-1', mockAttachment);
      context.contextSummary = '1 attachments available; 1 currently relevant; Key topics: project, requirements, testing';
      context.relevanceScores.set('attachment-1', {
        attachmentId: 'attachment-1',
        relevanceScore: 0.85,
        factors: { recency: 0.8, frequency: 0.7, contextual: 0.6, explicit: 0.9 },
        lastUpdated: new Date()
      });
    });

    it('should generate formatted context for Claude API', async () => {
      const claudeContext = await attachmentContextManager.getAttachmentContextForClaude('thread-1');

      expect(claudeContext).toContain('Attachment Context:');
      expect(claudeContext).toContain('1 attachments available');
      expect(claudeContext).toContain('Currently Relevant Attachments:');
      expect(claudeContext).toContain('test-document.pdf');
      expect(claudeContext).toContain('relevance: 0.85');
      expect(claudeContext).toContain('This is a test document with important information');
    });

    it('should return empty string when no active attachments', async () => {
      const context = attachmentContextManager.getConversationContext('thread-1');
      context.activeAttachments.clear();

      const claudeContext = await attachmentContextManager.getAttachmentContextForClaude('thread-1');

      expect(claudeContext).toBe('');
    });
  });

  describe('processMessageForAttachmentReferences', () => {
    beforeEach(() => {
      const context = attachmentContextManager.getConversationContext('thread-1');
      context.activeAttachments.set('attachment-1', mockAttachment);
    });

    it('should process message and update context', async () => {
      const messageText = 'Please analyze the test-document.pdf and tell me about the project requirements.';
      
      const references = await attachmentContextManager.processMessageForAttachmentReferences(
        'thread-1',
        'message-2',
        messageText
      );

      expect(references).toHaveLength(1);
      expect(references[0].referenceType).toBe('direct');

      // Verify context was updated
      const context = attachmentContextManager.getConversationContext('thread-1');
      expect(context.referencedAttachments).toHaveLength(1);
      expect(context.relevanceScores.has('attachment-1')).toBe(true);

      expect(mockThreadContextManager.recordAccess).toHaveBeenCalled();
    });

    it('should handle multiple references in single message', async () => {
      // Add another attachment
      const secondAttachment = {
        ...mockAttachment,
        id: 'attachment-2',
        originalAttachment: { ...mockAttachment.originalAttachment, id: 'attachment-2', name: 'data.xlsx' },
        summary: { ...mockAttachment.summary, id: 'attachment-2', name: 'data.xlsx', type: 'excel' }
      };

      const context = attachmentContextManager.getConversationContext('thread-1');
      context.activeAttachments.set('attachment-2', secondAttachment);

      mockThreadContextManager.getThreadContext.mockReturnValue({
        threadId: 'thread-1',
        attachments: new Map([
          ['attachment-1', mockAttachment],
          ['attachment-2', secondAttachment]
        ]),
        attachmentSummaries: [mockAttachment.summary, secondAttachment.summary],
        totalMemoryUsage: 4096,
        lastPruned: new Date(),
        accessPatterns: [],
        createdAt: new Date(),
        updatedAt: new Date()
      });

      const messageText = 'Compare the test-document.pdf with data.xlsx and find correlations.';
      
      const references = await attachmentContextManager.processMessageForAttachmentReferences(
        'thread-1',
        'message-2',
        messageText
      );

      expect(references).toHaveLength(2);
      expect(references.map(r => r.attachmentId)).toContain('attachment-1');
      expect(references.map(r => r.attachmentId)).toContain('attachment-2');
    });
  });

  describe('relevance score decay', () => {
    it('should apply decay to relevance scores over time', async () => {
      const threadId = 'thread-1';
      const attachmentId = 'attachment-1';

      // Track initial reference
      await attachmentContextManager.trackAttachmentReference(
        threadId,
        'message-1',
        attachmentId,
        'direct',
        0.9
      );

      const context = attachmentContextManager.getConversationContext(threadId);
      const initialScore = context.relevanceScores.get(attachmentId)!.relevanceScore;

      // Mock time passage by updating lastUpdated
      const relevanceScore = context.relevanceScores.get(attachmentId)!;
      relevanceScore.lastUpdated = new Date(Date.now() - 2 * 60 * 60 * 1000); // 2 hours ago

      // Track another reference (should apply decay)
      await attachmentContextManager.trackAttachmentReference(
        threadId,
        'message-2',
        attachmentId,
        'contextual',
        0.5
      );

      const updatedScore = context.relevanceScores.get(attachmentId)!.relevanceScore;

      // The score should be different due to decay and new reference
      expect(updatedScore).not.toBe(initialScore);
    });
  });

  describe('context statistics', () => {
    it('should provide accurate context statistics', () => {
      // Set up multiple conversations with different attachment patterns
      const context1 = attachmentContextManager.getConversationContext('thread-1');
      context1.referencedAttachments.push({
        attachmentId: 'attachment-1',
        threadId: 'thread-1',
        messageId: 'message-1',
        referenceType: 'direct',
        confidence: 0.9
      });
      context1.activeAttachments.set('attachment-1', mockAttachment);
      context1.relevanceScores.set('attachment-1', {
        attachmentId: 'attachment-1',
        relevanceScore: 0.8,
        factors: { recency: 0.7, frequency: 0.6, contextual: 0.5, explicit: 0.9 },
        lastUpdated: new Date()
      });

      const context2 = attachmentContextManager.getConversationContext('thread-2');
      context2.activeAttachments.set('attachment-2', { ...mockAttachment, id: 'attachment-2' });
      context2.relevanceScores.set('attachment-2', {
        attachmentId: 'attachment-2',
        relevanceScore: 0.6,
        factors: { recency: 0.5, frequency: 0.4, contextual: 0.7, explicit: 0.8 },
        lastUpdated: new Date()
      });

      const stats = attachmentContextManager.getContextStatistics();

      expect(stats).toMatchObject({
        totalConversations: 2,
        totalReferences: 1,
        averageActiveAttachments: 1,
        averageRelevanceScore: 0.7 // (0.8 + 0.6) / 2
      });
    });
  });
});