/**
 * @file Thread Manager Service Attachment Context Tests
 * Integration tests for attachment context maintenance in thread manager
 * Requirements: 10.4, 10.5
 */

import threadManagerService from '../../../../../src/services/ai/memory/threadManagerService';
import { AttachmentReference } from '../../../../../src/services/ai/attachments/attachmentContextManager';
import { ProcessedAttachmentResult } from '../../../../../src/services/ai/attachments/enhancedAttachmentHandler';

// Mock the database models
jest.mock('../../../../../src/models/chat.model');
jest.mock('../../../../../src/models/message.model');
jest.mock('../../../../../src/models/threadAttachmentContext.model');

// Mock the client context service
jest.mock('../../../../../src/services/client/clientContextService');

describe('ThreadManagerService - Attachment Context Maintenance', () => {
  const threadId = 'test-thread-1';
  const messageId = 'test-message-1';

  const mockProcessedAttachment: ProcessedAttachmentResult = {
    id: 'attachment-1',
    originalAttachment: {
      id: 'attachment-1',
      name: 'project-spec.pdf',
      type: 'pdf',
      size: 2048,
      path: '/uploads/project-spec.pdf'
    } as any,
    claudeContentBlocks: [
      {
        type: 'document',
        content: {
          data: 'base64-encoded-content',
          media_type: 'application/pdf'
        },
        cache_control: {
          type: 'ephemeral',
          ttl: 3600
        }
      }
    ] as any,
    processingStatus: 'success',
    summary: {
      id: 'attachment-1',
      name: 'project-spec.pdf',
      type: 'pdf',
      size: 2048,
      contentPreview: 'This document outlines the project specifications including requirements, timeline, and deliverables.',
      keyTopics: ['project', 'specifications', 'requirements', 'timeline', 'deliverables'],
      processingStatus: 'success',
      messageContext: 'User uploaded project specification document'
    },
    metadata: {
      originalFileName: 'project-spec.pdf',
      fileSize: 2048,
      mimeType: 'application/pdf',
      processingTime: 750,
      contentHash: 'abc123def456'
    },
    error: undefined
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('processMessageForAttachmentReferences', () => {
    it('should detect and track attachment references in user messages', async () => {
      // First add an attachment to the thread context
      await threadManagerService.addAttachmentToThreadContext(
        threadId,
        mockProcessedAttachment,
        messageId
      );

      // Process a message that references the attachment
      const messageText = 'Can you analyze the project-spec.pdf and tell me about the timeline?';
      
      const references = await threadManagerService.processMessageForAttachmentReferences(
        threadId,
        'message-2',
        messageText
      );

      expect(references).toHaveLength(1);
      expect(references[0]).toMatchObject({
        attachmentId: 'attachment-1',
        threadId,
        messageId: 'message-2',
        referenceType: 'direct',
        confidence: expect.any(Number)
      });
      expect(references[0].confidence).toBeGreaterThan(0.8);
    });

    it('should detect contextual references based on topics', async () => {
      // Add attachment to context
      await threadManagerService.addAttachmentToThreadContext(
        threadId,
        mockProcessedAttachment,
        messageId
      );

      // Message that references topics from the attachment
      const messageText = 'What are the main project requirements and deliverables?';
      
      const references = await threadManagerService.processMessageForAttachmentReferences(
        threadId,
        'message-2',
        messageText
      );

      expect(references).toHaveLength(1);
      expect(references[0]).toMatchObject({
        attachmentId: 'attachment-1',
        referenceType: 'contextual',
        confidence: expect.any(Number)
      });
      expect(references[0].confidence).toBeGreaterThan(0.3);
    });

    it('should handle messages with no attachment references', async () => {
      const messageText = 'Hello, how are you today?';
      
      const references = await threadManagerService.processMessageForAttachmentReferences(
        threadId,
        'message-2',
        messageText
      );

      expect(references).toHaveLength(0);
    });

    it('should handle multiple attachment references in single message', async () => {
      // Add first attachment
      await threadManagerService.addAttachmentToThreadContext(
        threadId,
        mockProcessedAttachment,
        messageId
      );

      // Add second attachment
      const secondAttachment = {
        ...mockProcessedAttachment,
        id: 'attachment-2',
        originalAttachment: {
          ...mockProcessedAttachment.originalAttachment,
          id: 'attachment-2',
          name: 'budget.xlsx'
        },
        summary: {
          ...mockProcessedAttachment.summary,
          id: 'attachment-2',
          name: 'budget.xlsx',
          type: 'excel',
          keyTopics: ['budget', 'costs', 'financial', 'expenses']
        }
      };

      await threadManagerService.addAttachmentToThreadContext(
        threadId,
        secondAttachment,
        'message-1b'
      );

      // Message referencing both attachments
      const messageText = 'Compare the timeline in project-spec.pdf with the budget in budget.xlsx';
      
      const references = await threadManagerService.processMessageForAttachmentReferences(
        threadId,
        'message-2',
        messageText
      );

      expect(references).toHaveLength(2);
      expect(references.map(r => r.attachmentId)).toContain('attachment-1');
      expect(references.map(r => r.attachmentId)).toContain('attachment-2');
    });
  });

  describe('getRelevantAttachmentsForConversation', () => {
    beforeEach(async () => {
      // Add multiple attachments with different relevance patterns
      await threadManagerService.addAttachmentToThreadContext(
        threadId,
        mockProcessedAttachment,
        messageId
      );

      const secondAttachment = {
        ...mockProcessedAttachment,
        id: 'attachment-2',
        originalAttachment: {
          ...mockProcessedAttachment.originalAttachment,
          id: 'attachment-2',
          name: 'old-document.pdf'
        },
        summary: {
          ...mockProcessedAttachment.summary,
          id: 'attachment-2',
          name: 'old-document.pdf',
          keyTopics: ['legacy', 'outdated', 'archive']
        }
      };

      await threadManagerService.addAttachmentToThreadContext(
        threadId,
        secondAttachment,
        'message-old'
      );

      // Create some references to establish relevance
      await threadManagerService.trackAttachmentReference(
        threadId,
        'message-2',
        'attachment-1',
        'direct',
        0.9,
        'project-spec.pdf'
      );

      await threadManagerService.trackAttachmentReference(
        threadId,
        'message-3',
        'attachment-1',
        'contextual',
        0.7,
        'project requirements'
      );
    });

    it('should return attachments sorted by relevance', async () => {
      const relevantAttachments = await threadManagerService.getRelevantAttachmentsForConversation(
        threadId,
        5,
        0.1
      );

      expect(relevantAttachments).toHaveLength(1); // Only attachment-1 should be relevant
      expect(relevantAttachments[0].id).toBe('attachment-1');
    });

    it('should respect minimum relevance score threshold', async () => {
      const relevantAttachments = await threadManagerService.getRelevantAttachmentsForConversation(
        threadId,
        5,
        0.9 // High threshold
      );

      expect(relevantAttachments).toHaveLength(0); // No attachments should meet this threshold
    });

    it('should limit results to specified count', async () => {
      // Add more attachments and references
      for (let i = 3; i <= 10; i++) {
        const attachment = {
          ...mockProcessedAttachment,
          id: `attachment-${i}`,
          originalAttachment: {
            ...mockProcessedAttachment.originalAttachment,
            id: `attachment-${i}`,
            name: `document-${i}.pdf`
          },
          summary: {
            ...mockProcessedAttachment.summary,
            id: `attachment-${i}`,
            name: `document-${i}.pdf`
          }
        };

        await threadManagerService.addAttachmentToThreadContext(
          threadId,
          attachment,
          `message-${i}`
        );

        await threadManagerService.trackAttachmentReference(
          threadId,
          `message-ref-${i}`,
          `attachment-${i}`,
          'direct',
          0.6
        );
      }

      const relevantAttachments = await threadManagerService.getRelevantAttachmentsForConversation(
        threadId,
        3, // Limit to 3
        0.1
      );

      expect(relevantAttachments.length).toBeLessThanOrEqual(3);
    });
  });

  describe('generateAttachmentContextSummary', () => {
    beforeEach(async () => {
      await threadManagerService.addAttachmentToThreadContext(
        threadId,
        mockProcessedAttachment,
        messageId
      );

      await threadManagerService.trackAttachmentReference(
        threadId,
        'message-2',
        'attachment-1',
        'direct',
        0.9,
        'project-spec.pdf'
      );
    });

    it('should generate comprehensive context summary', async () => {
      const summary = await threadManagerService.generateAttachmentContextSummary(threadId);

      expect(summary).toMatchObject({
        threadId,
        totalAttachments: expect.any(Number),
        activeAttachments: expect.any(Number),
        contextualOverview: expect.stringContaining('Files:'),
        keyTopics: expect.arrayContaining(['project', 'specifications', 'requirements'])
      });

      expect(summary.recentlyReferenced).toHaveLength(1);
      expect(summary.recentlyReferenced[0].id).toBe('attachment-1');
    });

    it('should detect structured data in attachments', async () => {
      // Add attachment with structured data
      const structuredAttachment = {
        ...mockProcessedAttachment,
        id: 'attachment-structured',
        summary: {
          ...mockProcessedAttachment.summary,
          id: 'attachment-structured',
          contentPreview: 'This spreadsheet contains financial data in tables with charts and calculations for budget analysis.',
          keyTopics: ['table', 'chart', 'calculate', 'sum', 'financial']
        }
      };

      await threadManagerService.addAttachmentToThreadContext(
        threadId,
        structuredAttachment,
        'message-structured'
      );

      const summary = await threadManagerService.generateAttachmentContextSummary(threadId);

      expect(summary.structuredDataSummary).toBeDefined();
      expect(summary.structuredDataSummary!.tables).toBeGreaterThan(0);
      expect(summary.structuredDataSummary!.charts).toBeGreaterThan(0);
      expect(summary.structuredDataSummary!.calculations).toContain('calculate');
    });
  });

  describe('getAttachmentContextForClaude', () => {
    beforeEach(async () => {
      await threadManagerService.addAttachmentToThreadContext(
        threadId,
        mockProcessedAttachment,
        messageId
      );

      await threadManagerService.trackAttachmentReference(
        threadId,
        'message-2',
        'attachment-1',
        'direct',
        0.9
      );

      await threadManagerService.updateActiveAttachmentsForConversation(threadId);
    });

    it('should generate formatted context for Claude API', async () => {
      const claudeContext = await threadManagerService.getAttachmentContextForClaude(threadId);

      expect(claudeContext).toContain('Attachment Context:');
      expect(claudeContext).toContain('Currently Relevant Attachments:');
      expect(claudeContext).toContain('project-spec.pdf');
      expect(claudeContext).toContain('relevance:');
    });

    it('should return empty string when no active attachments', async () => {
      // Clear all attachment context
      threadManagerService.clearAttachmentContext(threadId);

      const claudeContext = await threadManagerService.getAttachmentContextForClaude(threadId);

      expect(claudeContext).toBe('');
    });

    it('should include key topics and content preview', async () => {
      const claudeContext = await threadManagerService.getAttachmentContextForClaude(threadId);

      expect(claudeContext).toContain('project specifications');
      expect(claudeContext).toContain('requirements');
      expect(claudeContext).toContain('timeline');
    });
  });

  describe('trackAttachmentReference', () => {
    beforeEach(async () => {
      await threadManagerService.addAttachmentToThreadContext(
        threadId,
        mockProcessedAttachment,
        messageId
      );
    });

    it('should track direct attachment references', async () => {
      await threadManagerService.trackAttachmentReference(
        threadId,
        'message-2',
        'attachment-1',
        'direct',
        0.95,
        'project-spec.pdf',
        15
      );

      // Verify the reference was tracked by checking if it affects relevance
      const relevantAttachments = await threadManagerService.getRelevantAttachmentsForConversation(
        threadId,
        5,
        0.1
      );

      expect(relevantAttachments).toHaveLength(1);
      expect(relevantAttachments[0].id).toBe('attachment-1');
    });

    it('should track contextual references with lower confidence', async () => {
      await threadManagerService.trackAttachmentReference(
        threadId,
        'message-2',
        'attachment-1',
        'contextual',
        0.6,
        'project requirements'
      );

      const relevantAttachments = await threadManagerService.getRelevantAttachmentsForConversation(
        threadId,
        5,
        0.1
      );

      expect(relevantAttachments).toHaveLength(1);
    });

    it('should handle multiple references to same attachment', async () => {
      // Track multiple references
      await threadManagerService.trackAttachmentReference(
        threadId,
        'message-2',
        'attachment-1',
        'direct',
        0.9
      );

      await threadManagerService.trackAttachmentReference(
        threadId,
        'message-3',
        'attachment-1',
        'contextual',
        0.7
      );

      await threadManagerService.trackAttachmentReference(
        threadId,
        'message-4',
        'attachment-1',
        'direct',
        0.8
      );

      // The attachment should have high relevance due to multiple references
      const relevantAttachments = await threadManagerService.getRelevantAttachmentsForConversation(
        threadId,
        5,
        0.5 // Higher threshold
      );

      expect(relevantAttachments).toHaveLength(1);
      expect(relevantAttachments[0].id).toBe('attachment-1');
    });
  });

  describe('updateActiveAttachmentsForConversation', () => {
    beforeEach(async () => {
      // Add multiple attachments
      await threadManagerService.addAttachmentToThreadContext(
        threadId,
        mockProcessedAttachment,
        messageId
      );

      const secondAttachment = {
        ...mockProcessedAttachment,
        id: 'attachment-2',
        originalAttachment: {
          ...mockProcessedAttachment.originalAttachment,
          id: 'attachment-2',
          name: 'secondary.pdf'
        },
        summary: {
          ...mockProcessedAttachment.summary,
          id: 'attachment-2',
          name: 'secondary.pdf'
        }
      };

      await threadManagerService.addAttachmentToThreadContext(
        threadId,
        secondAttachment,
        'message-2'
      );
    });

    it('should update active attachments based on relevance', async () => {
      // Create references to establish different relevance levels
      await threadManagerService.trackAttachmentReference(
        threadId,
        'message-3',
        'attachment-1',
        'direct',
        0.9
      );

      // Don't reference attachment-2, so it should have lower relevance

      await threadManagerService.updateActiveAttachmentsForConversation(threadId);

      const relevantAttachments = await threadManagerService.getRelevantAttachmentsForConversation(
        threadId,
        5,
        0.1
      );

      // attachment-1 should be more relevant due to the reference
      expect(relevantAttachments).toHaveLength(1);
      expect(relevantAttachments[0].id).toBe('attachment-1');
    });
  });

  describe('context statistics and cleanup', () => {
    beforeEach(async () => {
      await threadManagerService.addAttachmentToThreadContext(
        threadId,
        mockProcessedAttachment,
        messageId
      );

      await threadManagerService.trackAttachmentReference(
        threadId,
        'message-2',
        'attachment-1',
        'direct',
        0.9
      );
    });

    it('should provide context statistics', () => {
      const stats = threadManagerService.getAttachmentContextStatistics();

      expect(stats).toMatchObject({
        totalConversations: expect.any(Number),
        totalReferences: expect.any(Number),
        averageActiveAttachments: expect.any(Number),
        averageRelevanceScore: expect.any(Number)
      });

      expect(stats.totalConversations).toBeGreaterThan(0);
      expect(stats.totalReferences).toBeGreaterThan(0);
    });

    it('should clear attachment context for thread', () => {
      const cleared = threadManagerService.clearAttachmentContext(threadId);

      expect(cleared).toBe(true);

      // Verify context was cleared
      const stats = threadManagerService.getAttachmentContextStatistics();
      expect(stats.totalConversations).toBe(0);
    });
  });

  describe('error handling', () => {
    it('should handle errors gracefully in processMessageForAttachmentReferences', async () => {
      // This should not throw even with invalid input
      const references = await threadManagerService.processMessageForAttachmentReferences(
        'invalid-thread',
        'invalid-message',
        ''
      );

      expect(references).toEqual([]);
    });

    it('should handle errors gracefully in getRelevantAttachmentsForConversation', async () => {
      const relevantAttachments = await threadManagerService.getRelevantAttachmentsForConversation(
        'invalid-thread',
        5,
        0.1
      );

      expect(relevantAttachments).toEqual([]);
    });

    it('should handle errors gracefully in getAttachmentContextForClaude', async () => {
      const claudeContext = await threadManagerService.getAttachmentContextForClaude('invalid-thread');

      expect(claudeContext).toBe('');
    });
  });
});