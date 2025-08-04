/**
 * @file userDocumentsTools.test.ts
 * Comprehensive test cases for the consolidated User Documents tools
 * Tests all functionality including content retrieval, search, and document operations
 * --- VERSION: 2025-07-31 - ENTERPRISE TEST SUITE ---
 */

import { handleUserDocuments, handleUserDocumentsSearch } from '../../../../src/services/ai/tools/userDocumentsToolDefinition';
import { Document } from '../../../../src/models/document.model';
import vectorDatabaseService from '../../../../src/services/ai/rag/vectorDatabaseService';
import retrievalService from '../../../../src/services/ai/rag/retrievalService';
import db from '../../../../src/models';

// Mock dependencies
jest.mock('../../../../src/models/document.model');
jest.mock('../../../../src/services/ai/rag/vectorDatabaseService');
jest.mock('../../../../src/services/ai/rag/retrievalService');
jest.mock('../../../../src/models');

const MockDocument = Document as jest.MockedClass<typeof Document>;
const mockVectorDatabaseService = vectorDatabaseService as jest.Mocked<typeof vectorDatabaseService>;
const mockRetrievalService = retrievalService as jest.Mocked<typeof retrievalService>;

describe('User Documents Tools - Enterprise Test Suite', () => {
	const mockUserId = 'test-user-123';
	const mockDocumentId = 'doc-456';
	const mockClientId = 'client-789';
	const mockHomeId = 'home-101';

	beforeEach(() => {
		jest.clearAllMocks();
		
		// Mock database models
		db.Client = { id: 'client-model' } as any;
		db.Home = { id: 'home-model' } as any;
	});

	describe('USER_DOCUMENTS_TOOL - Primary Document Operations', () => {
		
		describe('LIST Operation', () => {
			it('should successfully list user documents', async () => {
				// Arrange
				const mockDocuments = [
					{
						id: 'doc1',
						name: 'Contract.pdf',
						documentType: 'contract',
						size: 1024000,
						mimetype: 'application/pdf',
						uploadDate: new Date('2025-01-01'),
						lastModifiedDate: new Date('2025-01-01'),
						isRagEnabled: true,
						client: { id: 'client1', fullName: 'John Doe' },
						home: { id: 'home1', street: '123 Main St', city: 'Austin', state: 'TX' },
						ragMetadata: { processedContent: 'Test content' }
					}
				];

				MockDocument.findAll.mockResolvedValue(mockDocuments as any);

				const params = {
					operation: 'list' as const,
					documentTypes: ['contract'],
					limit: 10,
					sortBy: 'date_newest'
				};

				// Act
				const result = await handleUserDocuments(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(true);
				expect(parsedResult.result.documents).toHaveLength(1);
				expect(parsedResult.result.documents[0].name).toBe('Contract.pdf');
				expect(parsedResult.result.summary.totalFound).toBe(1);
				expect(MockDocument.findAll).toHaveBeenCalledWith({
					where: {
						realtorId: mockUserId,
						isRagEnabled: true,
						documentType: { [expect.any(Symbol)]: ['contract'] }
					},
					include: expect.any(Array),
					order: [['uploadDate', 'DESC']],
					limit: 10
				});
			});

			it('should handle empty document list', async () => {
				// Arrange
				MockDocument.findAll.mockResolvedValue([]);

				const params = { operation: 'list' as const };

				// Act
				const result = await handleUserDocuments(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(true);
				expect(parsedResult.result.documents).toHaveLength(0);
				expect(parsedResult.result.summary.totalFound).toBe(0);
			});

			it('should filter by client and home correctly', async () => {
				// Arrange
				MockDocument.findAll.mockResolvedValue([]);

				const params = {
					operation: 'list' as const,
					clientId: mockClientId,
					homeId: mockHomeId
				};

				// Act
				await handleUserDocuments(params, mockUserId);

				// Assert
				expect(MockDocument.findAll).toHaveBeenCalledWith({
					where: {
						realtorId: mockUserId,
						isRagEnabled: true,
						clientId: mockClientId,
						homeId: mockHomeId
					},
					include: expect.any(Array),
					order: expect.any(Array),
					limit: expect.any(Number)
				});
			});
		});

		describe('GET_CONTENT Operation', () => {
			it('should successfully retrieve document content from vector database', async () => {
				// Arrange
				const mockDocument = {
					id: mockDocumentId,
					name: 'Test Document.pdf',
					documentType: 'contract',
					size: 2048000,
					mimetype: 'application/pdf',
					uploadDate: new Date('2025-01-01'),
					lastModifiedDate: new Date('2025-01-01'),
					isRagEnabled: true,
					client: { id: 'client1', fullName: 'John Doe' },
					home: { id: 'home1', street: '123 Main St', city: 'Austin', state: 'TX' },
					ragMetadata: {}
				};

				const mockVectorChunks = [
					{
						id: 'chunk1',
						content: 'This is the first chunk of content from the PDF document.',
						metadata: { chunkIndex: 0, documentId: mockDocumentId }
					},
					{
						id: 'chunk2',
						content: 'This is the second chunk with more detailed information.',
						metadata: { chunkIndex: 1, documentId: mockDocumentId }
					}
				];

				MockDocument.findOne.mockResolvedValue(mockDocument as any);
				mockVectorDatabaseService.filterSearch.mockResolvedValue(mockVectorChunks);

				const params = {
					operation: 'get_content' as const,
					documentId: mockDocumentId,
					contentFormat: 'raw' as const,
					includeMetadata: true
				};

				// Act
				const result = await handleUserDocuments(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(true);
				expect(parsedResult.result.content.text).toContain('first chunk');
				expect(parsedResult.result.content.text).toContain('second chunk');
				expect(parsedResult.result.metadata.documentId).toBe(mockDocumentId);
				expect(parsedResult.result.processingDetails.vectorChunksUsed).toBe(2);
				expect(mockVectorDatabaseService.filterSearch).toHaveBeenCalledWith(
					expect.objectContaining({
						should: expect.arrayContaining([
							expect.objectContaining({
								must: expect.arrayContaining([
									{ key: 'metadata.documentId', match: { value: mockDocumentId } }
								])
							}),
							expect.objectContaining({
								must: expect.arrayContaining([
									{ key: 'metadata.originalDocumentId', match: { value: mockDocumentId } }
								])
							})
						])
					}),
					1000
				);
			});

			it('should handle chunking for large documents', async () => {
				// Arrange
				const mockDocument = {
					id: mockDocumentId,
					name: 'Large Document.pdf',
					documentType: 'contract'
				};

				const longContent = 'A'.repeat(250000); // 250k characters (exceeds 50k token limit)
				const mockVectorChunks = [
					{
						id: 'chunk1',
						content: longContent,
						metadata: { chunkIndex: 0, documentId: mockDocumentId }
					}
				];

				MockDocument.findOne.mockResolvedValue(mockDocument as any);
				mockVectorDatabaseService.filterSearch.mockResolvedValue(mockVectorChunks);

				const params = {
					operation: 'get_content' as const,
					documentId: mockDocumentId,
					maxTokens: 10000,
					chunkIndex: 0,
					includeChunkInfo: true
				};

				// Act
				const result = await handleUserDocuments(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(true);
				expect(parsedResult.result.chunkInfo.totalChunks).toBeGreaterThan(1);
				expect(parsedResult.result.chunkInfo.currentChunk).toBe(0);
				expect(parsedResult.result.chunkInfo.nextChunkAvailable).toBe(true);
			});

			it('should handle document not found', async () => {
				// Arrange
				MockDocument.findOne.mockResolvedValue(null);

				const params = {
					operation: 'get_content' as const,
					documentId: 'nonexistent-doc'
				};

				// Act
				const result = await handleUserDocuments(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(false);
				expect(parsedResult.error).toBe('Document not found');
			});

			it('should handle content not available in vector database', async () => {
				// Arrange
				const mockDocument = {
					id: mockDocumentId,
					name: 'Unprocessed Document.pdf',
					ragMetadata: {}
				};

				MockDocument.findOne.mockResolvedValue(mockDocument as any);
				mockVectorDatabaseService.filterSearch.mockResolvedValue([]);

				const params = {
					operation: 'get_content' as const,
					documentId: mockDocumentId
				};

				// Act
				const result = await handleUserDocuments(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(false);
				expect(parsedResult.error).toBe('Content not available');
				expect(parsedResult.suggestions).toBeInstanceOf(Array);
			});

			it('should use RAG metadata as fallback', async () => {
				// Arrange
				const mockDocument = {
					id: mockDocumentId,
					name: 'Fallback Document.pdf',
					ragMetadata: {
						processedContent: 'This is fallback content from RAG metadata.'
					}
				};

				MockDocument.findOne.mockResolvedValue(mockDocument as any);
				mockVectorDatabaseService.filterSearch.mockResolvedValue([]);

				const params = {
					operation: 'get_content' as const,
					documentId: mockDocumentId,
					contentFormat: 'raw' as const
				};

				// Act
				const result = await handleUserDocuments(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(true);
				expect(parsedResult.result.content.text).toContain('fallback content');
				expect(parsedResult.result.processingDetails.contentSource).toBe('ragMetadata');
			});
		});

		describe('GET_INFO Operation', () => {
			it('should retrieve comprehensive document information', async () => {
				// Arrange
				const mockDocument = {
					id: mockDocumentId,
					name: 'Info Test.pdf',
					documentType: 'inspection',
					size: 1024000,
					mimetype: 'application/pdf',
					uploadDate: new Date('2025-01-01'),
					lastModifiedDate: new Date('2025-01-01'),
					isRagEnabled: true,
					client: { id: 'client1', fullName: 'Jane Smith', email: 'jane@example.com' },
					home: { id: 'home1', street: '456 Oak Ave', city: 'Dallas', state: 'TX', zipCode: '75201' },
					ragMetadata: { summary: 'Document summary' }
				};

				const mockVectorResults = [
					{ metadata: { extractionMethod: 'pdf-parse', keywords: ['inspection', 'property'] } }
				];

				MockDocument.findOne.mockResolvedValue(mockDocument as any);
				mockVectorDatabaseService.filterSearch.mockResolvedValue(mockVectorResults);

				const params = {
					operation: 'get_info' as const,
					documentId: mockDocumentId
				};

				// Act
				const result = await handleUserDocuments(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(true);
				expect(parsedResult.result.documentInfo.name).toBe('Info Test.pdf');
				expect(parsedResult.result.associations.client.name).toBe('Jane Smith');
				expect(parsedResult.result.associations.home.city).toBe('Dallas');
				expect(parsedResult.result.processingInfo.vectorDatabase.totalChunks).toBe(1);
				expect(parsedResult.result.capabilities.canGetContent).toBe(true);
			});
		});

		describe('Error Handling', () => {
			it('should handle missing authentication', async () => {
				// Arrange
				const params = { operation: 'list' as const };

				// Act
				const result = await handleUserDocuments(params, '');
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(false);
				expect(parsedResult.error).toBe('Authentication required');
			});

			it('should handle invalid operations', async () => {
				// Arrange
				const params = { operation: 'invalid_operation' as any };

				// Act
				const result = await handleUserDocuments(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(false);
				expect(parsedResult.error).toBe('Invalid operation');
			});

			it('should handle database errors gracefully', async () => {
				// Arrange
				MockDocument.findAll.mockRejectedValue(new Error('Database connection failed'));

				const params = { operation: 'list' as const };

				// Act
				const result = await handleUserDocuments(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(false);
				expect(parsedResult.error).toBe('Operation failed');
			});
		});
	});

	describe('USER_DOCUMENTS_SEARCH_TOOL - Advanced Search Operations', () => {
		
		describe('Semantic Search', () => {
			it('should perform semantic search using RAG', async () => {
				// Arrange
				const mockRAGResults = [
					{
						content: 'This is relevant content about contracts.',
						score: 0.85,
						metadata: { documentId: 'doc1', chunkIndex: 0, keywords: ['contract', 'terms'] }
					},
					{
						content: 'Additional information about property agreements.',
						score: 0.78,
						metadata: { originalDocumentId: 'doc2', chunkIndex: 1, keywords: ['property', 'agreement'] }
					}
				];

				const mockDocuments = [
					{ id: 'doc1', name: 'Contract1.pdf', documentType: 'contract' },
					{ id: 'doc2', name: 'Agreement2.pdf', documentType: 'agreement' }
				];

				mockRetrievalService.retrieveRelevantContent.mockResolvedValue(mockRAGResults);
				MockDocument.findAll.mockResolvedValue(mockDocuments as any);

				const params = {
					searchType: 'semantic' as const,
					query: 'property contract terms',
					maxResults: 10,
					includeContext: true
				};

				// Act
				const result = await handleUserDocumentsSearch(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(true);
				expect(parsedResult.result.searchResults).toHaveLength(2);
				expect(parsedResult.result.searchSummary.searchMethod).toBe('semantic_rag');
				expect(parsedResult.result.searchSummary.averageScore).toBeCloseTo(0.815, 2);
				expect(mockRetrievalService.retrieveRelevantContent).toHaveBeenCalledWith(
					'property contract terms',
					'document_search',
					{
						limit: 10,
						userId: mockUserId,
						includeMetadata: true
					}
				);
			});

			it('should handle empty semantic search results', async () => {
				// Arrange
				mockRetrievalService.retrieveRelevantContent.mockResolvedValue([]);
				MockDocument.findAll.mockResolvedValue([]);

				const params = {
					searchType: 'semantic' as const,
					query: 'nonexistent terms',
					maxResults: 5
				};

				// Act
				const result = await handleUserDocumentsSearch(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(true);
				expect(parsedResult.result.searchResults).toHaveLength(0);
				expect(parsedResult.result.searchSummary.documentsFound).toBe(0);
			});
		});

		describe('Full Text Search', () => {
			it('should perform full text search across vector database', async () => {
				// Arrange
				const mockVectorChunks = [
					{
						id: 'chunk1',
						content: 'This document contains important contract terms.',
						metadata: { documentId: 'doc1', chunkIndex: 0 }
					},
					{
						id: 'chunk2',
						content: 'The contract specifies the terms of agreement.',
						metadata: { originalDocumentId: 'doc2', chunkIndex: 0 }
					}
				];

				const mockDocuments = [
					{ id: 'doc1', name: 'Contract1.pdf', documentType: 'contract' },
					{ id: 'doc2', name: 'Contract2.pdf', documentType: 'contract' }
				];

				mockVectorDatabaseService.filterSearch.mockResolvedValue(mockVectorChunks);
				MockDocument.findAll.mockResolvedValue(mockDocuments as any);

				const params = {
					searchType: 'fulltext' as const,
					query: 'contract',
					maxResults: 10,
					highlightMatches: true
				};

				// Act
				const result = await handleUserDocumentsSearch(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(true);
				expect(parsedResult.result.searchResults).toHaveLength(2);
				expect(parsedResult.result.searchSummary.searchMethod).toBe('fulltext');
				expect(parsedResult.result.searchResults[0].content).toContain('**contract**');
			});

			it('should filter by document types in full text search', async () => {
				// Arrange
				mockVectorDatabaseService.filterSearch.mockResolvedValue([]);
				MockDocument.findAll.mockResolvedValue([]);

				const params = {
					searchType: 'fulltext' as const,
					query: 'test query',
					documentTypes: ['contract', 'inspection']
				};

				// Act
				await handleUserDocumentsSearch(params, mockUserId);

				// Assert
				expect(mockVectorDatabaseService.filterSearch).toHaveBeenCalledWith(
					expect.objectContaining({
						must: expect.arrayContaining([
							expect.objectContaining({
								should: expect.arrayContaining([
									{ key: 'metadata.documentType', match: { value: 'contract' } },
									{ key: 'metadata.documentType', match: { value: 'inspection' } }
								])
							})
						])
					}),
					expect.any(Number)
				);
			});
		});

		describe('Find in Document', () => {
			it('should search within a specific document using exact mode', async () => {
				// Arrange
				const mockDocument = {
					id: mockDocumentId,
					name: 'Search Target.pdf'
				};

				const mockVectorChunks = [
					{
						id: 'chunk1',
						content: 'This is a test document with specific terms. The agreement contains important clauses.',
						metadata: { chunkIndex: 0 }
					}
				];

				MockDocument.findOne.mockResolvedValue(mockDocument as any);
				mockVectorDatabaseService.filterSearch.mockResolvedValue(mockVectorChunks);

				const params = {
					searchType: 'find_in_document' as const,
					query: 'agreement',
					documentId: mockDocumentId,
					searchMode: 'exact' as const,
					contextWindow: 100,
					highlightMatches: true
				};

				// Act
				const result = await handleUserDocumentsSearch(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(true);
				expect(parsedResult.result.matches).toHaveLength(1);
				expect(parsedResult.result.matches[0].match).toBe('agreement');
				expect(parsedResult.result.searchStats.searchMethod).toBe('find_in_document_exact');
				expect(parsedResult.result.matches[0].highlighted).toContain('**agreement**');
			});

			it('should handle fuzzy search in document', async () => {
				// Arrange
				const mockDocument = {
					id: mockDocumentId,
					name: 'Fuzzy Search Test.pdf'
				};

				const mockVectorChunks = [
					{
						id: 'chunk1',
						content: 'The property agreement includes terms and conditions. This contract is important.',
						metadata: { chunkIndex: 0 }
					}
				];

				MockDocument.findOne.mockResolvedValue(mockDocument as any);
				mockVectorDatabaseService.filterSearch.mockResolvedValue(mockVectorChunks);

				const params = {
					searchType: 'find_in_document' as const,
					query: 'property contract',
					documentId: mockDocumentId,
					searchMode: 'fuzzy' as const,
					maxResults: 5
				};

				// Act
				const result = await handleUserDocumentsSearch(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(true);
				expect(parsedResult.result.matches.length).toBeGreaterThan(0);
				expect(parsedResult.result.searchStats.searchMethod).toBe('find_in_document_fuzzy');
			});

			it('should handle regex search in document', async () => {
				// Arrange
				const mockDocument = {
					id: mockDocumentId,
					name: 'Regex Test.pdf'
				};

				const mockVectorChunks = [
					{
						id: 'chunk1',
						content: 'Phone numbers: 123-456-7890, 987-654-3210. Email: test@example.com',
						metadata: { chunkIndex: 0 }
					}
				];

				MockDocument.findOne.mockResolvedValue(mockDocument as any);
				mockVectorDatabaseService.filterSearch.mockResolvedValue(mockVectorChunks);

				const params = {
					searchType: 'find_in_document' as const,
					query: '\\d{3}-\\d{3}-\\d{4}',
					documentId: mockDocumentId,
					searchMode: 'regex' as const
				};

				// Act
				const result = await handleUserDocumentsSearch(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(true);
				expect(parsedResult.result.matches).toHaveLength(2);
				expect(parsedResult.result.matches[0].match).toMatch(/\d{3}-\d{3}-\d{4}/);
			});

			it('should handle document not found for find_in_document', async () => {
				// Arrange
				MockDocument.findOne.mockResolvedValue(null);

				const params = {
					searchType: 'find_in_document' as const,
					query: 'test',
					documentId: 'nonexistent-doc'
				};

				// Act
				const result = await handleUserDocumentsSearch(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(false);
				expect(parsedResult.error).toBe('Document not found');
			});

			it('should handle content not available for find_in_document', async () => {
				// Arrange
				const mockDocument = { id: mockDocumentId, name: 'Empty Doc.pdf' };
				MockDocument.findOne.mockResolvedValue(mockDocument as any);
				mockVectorDatabaseService.filterSearch.mockResolvedValue([]);

				const params = {
					searchType: 'find_in_document' as const,
					query: 'test',
					documentId: mockDocumentId
				};

				// Act
				const result = await handleUserDocumentsSearch(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(false);
				expect(parsedResult.error).toBe('Content not available');
			});
		});

		describe('RAG Query Search', () => {
			it('should handle RAG query search as semantic search', async () => {
				// Arrange
				mockRetrievalService.retrieveRelevantContent.mockResolvedValue([]);
				MockDocument.findAll.mockResolvedValue([]);

				const params = {
					searchType: 'rag_query' as const,
					query: 'What are the key terms in my contracts?'
				};

				// Act
				const result = await handleUserDocumentsSearch(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(true);
				expect(mockRetrievalService.retrieveRelevantContent).toHaveBeenCalled();
			});
		});

		describe('Search Error Handling', () => {
			it('should handle missing authentication', async () => {
				// Arrange
				const params = {
					searchType: 'semantic' as const,
					query: 'test query'
				};

				// Act
				const result = await handleUserDocumentsSearch(params, '');
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(false);
				expect(parsedResult.error).toBe('Authentication required');
			});

			it('should handle missing query', async () => {
				// Arrange
				const params = {
					searchType: 'semantic' as const,
					query: ''
				};

				// Act
				const result = await handleUserDocumentsSearch(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(false);
				expect(parsedResult.error).toBe('Search query required');
			});

			it('should handle invalid search type', async () => {
				// Arrange
				const params = {
					searchType: 'invalid_search' as any,
					query: 'test query'
				};

				// Act
				const result = await handleUserDocumentsSearch(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(false);
				expect(parsedResult.error).toBe('Invalid search type');
			});

			it('should handle missing documentId for find_in_document', async () => {
				// Arrange
				const params = {
					searchType: 'find_in_document' as const,
					query: 'test'
					// documentId is missing
				};

				// Act
				const result = await handleUserDocumentsSearch(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(false);
				expect(parsedResult.error).toBe('Document ID required');
			});

			it('should handle search service errors', async () => {
				// Arrange
				mockRetrievalService.retrieveRelevantContent.mockRejectedValue(new Error('Search service failed'));

				const params = {
					searchType: 'semantic' as const,
					query: 'test query'
				};

				// Act
				const result = await handleUserDocumentsSearch(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(false);
				expect(parsedResult.error).toBe('Semantic search failed');
			});

			it('should handle invalid regex patterns', async () => {
				// Arrange
				const mockDocument = { id: mockDocumentId, name: 'Test.pdf' };
				MockDocument.findOne.mockResolvedValue(mockDocument as any);
				mockVectorDatabaseService.filterSearch.mockResolvedValue([
					{ id: 'chunk1', content: 'test content', metadata: {} }
				]);

				const params = {
					searchType: 'find_in_document' as const,
					query: '[invalid regex',
					documentId: mockDocumentId,
					searchMode: 'regex' as const
				};

				// Act
				const result = await handleUserDocumentsSearch(params, mockUserId);
				const parsedResult = JSON.parse(result);

				// Assert
				expect(parsedResult.success).toBe(false);
				expect(parsedResult.error).toBe('Invalid search pattern');
			});
		});
	});

	describe('Integration Tests', () => {
		it('should work end-to-end: list documents then get content', async () => {
			// Arrange - List phase
			const mockDocuments = [
				{
					id: 'integration-doc-1',
					name: 'Integration Test.pdf',
					documentType: 'contract',
					isRagEnabled: true,
					ragMetadata: { processedContent: 'test' }
				}
			];

			MockDocument.findAll.mockResolvedValue(mockDocuments as any);

			// Act - List
			const listParams = { operation: 'list' as const };
			const listResult = await handleUserDocuments(listParams, mockUserId);
			const listParsed = JSON.parse(listResult);

			// Arrange - Content phase
			MockDocument.findOne.mockResolvedValue(mockDocuments[0] as any);
			mockVectorDatabaseService.filterSearch.mockResolvedValue([
				{
					id: 'chunk1',
					content: 'Integrated test content from vector database.',
					metadata: { chunkIndex: 0, documentId: 'integration-doc-1' }
				}
			]);

			// Act - Content
			const contentParams = {
				operation: 'get_content' as const,
				documentId: listParsed.result.documents[0].documentId
			};
			const contentResult = await handleUserDocuments(contentParams, mockUserId);
			const contentParsed = JSON.parse(contentResult);

			// Assert
			expect(listParsed.success).toBe(true);
			expect(contentParsed.success).toBe(true);
			expect(contentParsed.result.content.text).toContain('Integrated test content');
		});

		it('should work end-to-end: search then find in document', async () => {
			// Arrange - Search phase
			const mockRAGResults = [
				{
					content: 'Found relevant contract content.',
					score: 0.9,
					metadata: { documentId: 'search-doc-1' }
				}
			];

			const mockDocuments = [
				{ id: 'search-doc-1', name: 'Search Result.pdf', documentType: 'contract' }
			];

			mockRetrievalService.retrieveRelevantContent.mockResolvedValue(mockRAGResults);
			MockDocument.findAll.mockResolvedValue(mockDocuments as any);

			// Act - Search
			const searchParams = {
				searchType: 'semantic' as const,
				query: 'contract terms'
			};
			const searchResult = await handleUserDocumentsSearch(searchParams, mockUserId);
			const searchParsed = JSON.parse(searchResult);

			// Arrange - Find in document phase
			MockDocument.findOne.mockResolvedValue(mockDocuments[0] as any);
			mockVectorDatabaseService.filterSearch.mockResolvedValue([
				{
					id: 'chunk1',
					content: 'The contract includes specific terms and conditions for this agreement.',
					metadata: { chunkIndex: 0 }
				}
			]);

			// Act - Find in document
			const findParams = {
				searchType: 'find_in_document' as const,
				query: 'terms',
				documentId: searchParsed.result.searchResults[0].metadata.documentId,
				searchMode: 'exact' as const
			};
			const findResult = await handleUserDocumentsSearch(findParams, mockUserId);
			const findParsed = JSON.parse(findResult);

			// Assert
			expect(searchParsed.success).toBe(true);
			expect(findParsed.success).toBe(true);
			expect(findParsed.result.matches).toHaveLength(1);
			expect(findParsed.result.matches[0].match).toBe('terms');
		});
	});

	describe('Performance Tests', () => {
		it('should handle large document lists efficiently', async () => {
			// Arrange
			const largeMockDocuments = Array.from({ length: 100 }, (_, i) => ({
				id: `doc-${i}`,
				name: `Document ${i}.pdf`,
				documentType: 'contract',
				isRagEnabled: true,
				uploadDate: new Date(),
				lastModifiedDate: new Date()
			}));

			MockDocument.findAll.mockResolvedValue(largeMockDocuments as any);

			const params = { operation: 'list' as const, limit: 100 };

			// Act
			const startTime = Date.now();
			const result = await handleUserDocuments(params, mockUserId);
			const endTime = Date.now();
			const parsedResult = JSON.parse(result);

			// Assert
			expect(parsedResult.success).toBe(true);
			expect(parsedResult.result.documents).toHaveLength(100);
			expect(endTime - startTime).toBeLessThan(1000); // Should complete within 1 second
		});

		it('should handle large search results efficiently', async () => {
			// Arrange
			const largeMockResults = Array.from({ length: 50 }, (_, i) => ({
				content: `Search result content ${i}`,
				score: 0.8 - (i * 0.01),
				metadata: { documentId: `doc-${i}` }
			}));

			mockRetrievalService.retrieveRelevantContent.mockResolvedValue(largeMockResults);
			MockDocument.findAll.mockResolvedValue([]);

			const params = {
				searchType: 'semantic' as const,
				query: 'test query',
				maxResults: 50
			};

			// Act
			const startTime = Date.now();
			const result = await handleUserDocumentsSearch(params, mockUserId);
			const endTime = Date.now();
			const parsedResult = JSON.parse(result);

			// Assert
			expect(parsedResult.success).toBe(true);
			expect(parsedResult.result.searchResults).toHaveLength(50);
			expect(endTime - startTime).toBeLessThan(2000); // Should complete within 2 seconds
		});
	});
});