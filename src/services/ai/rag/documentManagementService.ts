// services/rag/documentManagementService.ts
import * as fs from 'fs/promises';
import * as path from 'path';
import * as crypto from 'crypto';
import logger from '../../../lib/logger';
import documentProcessingService from './documentProcessingService';
import { DocumentMetadata } from './vectorDatabaseService';

export interface DocumentInfo {
  id: string;
  title: string;
  documentType: string;
  location?: {
    city?: string;
    state?: string;
    zipCode?: string;
  };
  createdAt: string;
  lastUpdated: string;
  status: 'processing' | 'completed' | 'failed';
  metadata: Partial<DocumentMetadata>;
}

class DocumentManagementService {
  private readonly documentsDirectory: string;
  private documents = new Map<string, DocumentInfo>();

  constructor() {
    // Set documents directory from environment or use default
    this.documentsDirectory = process.env.DOCUMENTS_DIRECTORY || path.join(process.cwd(), 'data', 'documents');
    
    this.initializeService();
  }

  /**
   * Initialize the service and ensure directories exist
   */
  private async initializeService(): Promise<void> {
    try {
      // Create documents directory if it doesn't exist
      await this.ensureDirectory(this.documentsDirectory);
      
      // Load existing document metadata
      await this.loadDocumentMetadata();
      
      logger.info(`Document management service initialized with ${this.documents.size} documents`);
    } catch (error) {
      logger.error('Error initializing document management service:', error);
      throw new Error('Failed to initialize document management service');
    }
  }

  /**
   * Ensure a directory exists
   */
  private async ensureDirectory(dir: string): Promise<void> {
    try {
      await fs.mkdir(dir, { recursive: true });
    } catch (error) {
      logger.error(`Error creating directory ${dir}:`, error);
      throw error;
    }
  }

  /**
   * Load document metadata from the documents directory
   */
  private async loadDocumentMetadata(): Promise<void> {
    try {
      const metadataPath = path.join(this.documentsDirectory, 'metadata.json');
      
      try {
        const data = await fs.readFile(metadataPath, 'utf-8');
        const metadata = JSON.parse(data);
        
        if (Array.isArray(metadata)) {
          metadata.forEach((doc) => {
            this.documents.set(doc.id, doc);
          });
        }
        
        logger.info(`Loaded ${this.documents.size} document metadata entries`);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          logger.error('Error loading document metadata:', error);
        }
        
        // Create empty metadata file if it doesn't exist
        await this.saveDocumentMetadata();
        logger.info('Created new document metadata file');
      }
    } catch (error) {
      logger.error('Error in loadDocumentMetadata:', error);
      throw error;
    }
  }

  /**
   * Save document metadata to disk
   */
  private async saveDocumentMetadata(): Promise<void> {
    try {
      const metadataPath = path.join(this.documentsDirectory, 'metadata.json');
      const metadata = Array.from(this.documents.values());
      
      await fs.writeFile(metadataPath, JSON.stringify(metadata, null, 2), 'utf-8');
      
      logger.debug(`Saved metadata for ${metadata.length} documents`);
    } catch (error) {
      logger.error('Error saving document metadata:', error);
      throw error;
    }
  }

  /**
   * Create a document from a file
   */
  async createDocumentFromFile(
    filePath: string,
    metadata: Partial<DocumentMetadata>
  ): Promise<DocumentInfo> {
    try {
      logger.info(`Creating document from file: ${filePath}`);
      
      // Generate document ID
      const documentId = crypto.randomUUID();
      
      // Get file name for title if not provided
      const fileName = path.basename(filePath);
      const title = metadata.title || fileName;
      
      // Create document info
      const documentInfo: DocumentInfo = {
        id: documentId,
        title,
        documentType: metadata.documentType || 'general',
        location: {
          city: metadata.city,
          state: metadata.state,
          zipCode: metadata.zipCode,
        },
        createdAt: new Date().toISOString(),
        lastUpdated: new Date().toISOString(),
        status: 'processing',
        metadata: {
          ...metadata,
          documentId,
          source: 'file',
          title,
        },
      };
      
      // Save document info
      this.documents.set(documentId, documentInfo);
      await this.saveDocumentMetadata();
      
      logger.info(`Created document: ${documentId}, title: ${title}`);
      
      // Process document in the background
      this.processDocumentInBackground(documentId, filePath, documentInfo.metadata as DocumentMetadata);
      
      return documentInfo;
    } catch (error) {
      logger.error('Error creating document from file:', error);
      throw error;
    }
  }

  /**
   * Create a document from a URL
   */
  async createDocumentFromUrl(
    url: string,
    metadata: Partial<DocumentMetadata>
  ): Promise<DocumentInfo> {
    try {
      logger.info(`Creating document from URL: ${url}`);
      
      // Generate document ID
      const documentId = crypto.randomUUID();
      
      // Use URL as title if not provided
      const title = metadata.title || url;
      
      // Create document info
      const documentInfo: DocumentInfo = {
        id: documentId,
        title,
        documentType: metadata.documentType || 'general',
        location: {
          city: metadata.city,
          state: metadata.state,
          zipCode: metadata.zipCode,
        },
        createdAt: new Date().toISOString(),
        lastUpdated: new Date().toISOString(),
        status: 'processing',
        metadata: {
          ...metadata,
          documentId,
          source: 'url',
          title,
        },
      };
      
      // Save document info
      this.documents.set(documentId, documentInfo);
      await this.saveDocumentMetadata();
      
      logger.info(`Created document: ${documentId}, URL: ${url}`);
      
      // Process document in the background
      this.processUrlInBackground(documentId, url, documentInfo.metadata as DocumentMetadata);
      
      return documentInfo;
    } catch (error) {
      logger.error('Error creating document from URL:', error);
      throw error;
    }
  }

  /**
   * Create a document from text content
   */
  async createDocumentFromText(
    text: string,
    metadata: Partial<DocumentMetadata>
  ): Promise<DocumentInfo> {
    try {
      logger.info(`Creating document from text (${text.length} characters)`);
      
      // Generate document ID
      const documentId = crypto.randomUUID();
      
      // Use default title if not provided
      const title = metadata.title || `Document ${documentId.substring(0, 8)}`;
      
      // Create document info
      const documentInfo: DocumentInfo = {
        id: documentId,
        title,
        documentType: metadata.documentType || 'general',
        location: {
          city: metadata.city,
          state: metadata.state,
          zipCode: metadata.zipCode,
        },
        createdAt: new Date().toISOString(),
        lastUpdated: new Date().toISOString(),
        status: 'processing',
        metadata: {
          ...metadata,
          documentId,
          source: 'text',
          title,
        },
      };
      
      // Save document info
      this.documents.set(documentId, documentInfo);
      await this.saveDocumentMetadata();
      
      logger.info(`Created document: ${documentId}, title: ${title}`);
      
      // Process document in the background
      this.processTextInBackground(documentId, text, documentInfo.metadata as DocumentMetadata);
      
      return documentInfo;
    } catch (error) {
      logger.error('Error creating document from text:', error);
      throw error;
    }
  }

  /**
   * Process a document file in the background
   */
  private async processDocumentInBackground(
    documentId: string,
    filePath: string,
    metadata: DocumentMetadata
  ): Promise<void> {
    try {
      logger.info(`Processing document in background: ${documentId}, file: ${filePath}`);
      
      // Process the document
      await documentProcessingService.processFile(filePath, metadata);
      
      // Update document status
      const documentInfo = this.documents.get(documentId);
      if (documentInfo) {
        documentInfo.status = 'completed';
        documentInfo.lastUpdated = new Date().toISOString();
        await this.saveDocumentMetadata();
      }
      
      logger.info(`Document processing completed: ${documentId}`);
    } catch (error) {
      logger.error(`Error processing document ${documentId}:`, error);
      
      // Update document status
      const documentInfo = this.documents.get(documentId);
      if (documentInfo) {
        documentInfo.status = 'failed';
        documentInfo.lastUpdated = new Date().toISOString();
        await this.saveDocumentMetadata();
      }
    }
  }

  /**
   * Process a URL in the background
   */
  private async processUrlInBackground(
    documentId: string,
    url: string,
    metadata: DocumentMetadata
  ): Promise<void> {
    try {
      logger.info(`Processing URL in background: ${documentId}, URL: ${url}`);
      
      // Process the URL
      await documentProcessingService.processUrl(url, metadata);
      
      // Update document status
      const documentInfo = this.documents.get(documentId);
      if (documentInfo) {
        documentInfo.status = 'completed';
        documentInfo.lastUpdated = new Date().toISOString();
        await this.saveDocumentMetadata();
      }
      
      logger.info(`URL processing completed: ${documentId}`);
    } catch (error) {
      logger.error(`Error processing URL ${documentId}:`, error);
      
      // Update document status
      const documentInfo = this.documents.get(documentId);
      if (documentInfo) {
        documentInfo.status = 'failed';
        documentInfo.lastUpdated = new Date().toISOString();
        await this.saveDocumentMetadata();
      }
    }
  }

  /**
   * Process text content in the background
   */
  private async processTextInBackground(
    documentId: string,
    text: string,
    metadata: DocumentMetadata
  ): Promise<void> {
    try {
      logger.info(`Processing text in background: ${documentId} (${text.length} characters)`);
      
      // Process the text
      await documentProcessingService.processText(text, metadata);
      
      // Update document status
      const documentInfo = this.documents.get(documentId);
      if (documentInfo) {
        documentInfo.status = 'completed';
        documentInfo.lastUpdated = new Date().toISOString();
        await this.saveDocumentMetadata();
      }
      
      logger.info(`Text processing completed: ${documentId}`);
    } catch (error) {
      logger.error(`Error processing text ${documentId}:`, error);
      
      // Update document status
      const documentInfo = this.documents.get(documentId);
      if (documentInfo) {
        documentInfo.status = 'failed';
        documentInfo.lastUpdated = new Date().toISOString();
        await this.saveDocumentMetadata();
      }
    }
  }

  /**
   * Delete a document
   */
  async deleteDocument(documentId: string): Promise<boolean> {
    try {
      logger.info(`Deleting document: ${documentId}`);
      
      // Check if document exists
      const documentInfo = this.documents.get(documentId);
      if (!documentInfo) {
        logger.warn(`Document not found: ${documentId}`);
        return false;
      }
      
      // Delete document vectors
      await documentProcessingService.deleteDocument(documentId);
      
      // Remove from documents map
      this.documents.delete(documentId);
      
      // Save updated metadata
      await this.saveDocumentMetadata();
      
      logger.info(`Document deleted: ${documentId}`);
      return true;
    } catch (error) {
      logger.error(`Error deleting document ${documentId}:`, error);
      throw error;
    }
  }

  /**
   * Get document info
   */
  getDocumentInfo(documentId: string): DocumentInfo | null {
    return this.documents.get(documentId) || null;
  }

  /**
   * Get all documents
   */
  getAllDocuments(): DocumentInfo[] {
    return Array.from(this.documents.values());
  }

  /**
   * Search documents by metadata
   */
  searchDocuments(criteria: Partial<DocumentMetadata>): DocumentInfo[] {
    try {
      logger.debug(`Searching documents with criteria: ${JSON.stringify(criteria)}`);
      
      const results = Array.from(this.documents.values()).filter((doc) => {
        // Match all criteria
        for (const [key, value] of Object.entries(criteria)) {
          // Skip undefined values
          if (value === undefined) continue;
          
          // Check if document has this property
          if (!(key in doc.metadata)) return false;
          
          // Get document value for this property
          const docValue = (doc.metadata as any)[key];
          
          // Compare values
          if (docValue !== value) return false;
        }
        
        return true;
      });
      
      logger.debug(`Found ${results.length} matching documents`);
      return results;
    } catch (error) {
      logger.error('Error searching documents:', error);
      return [];
    }
  }
}

export default new DocumentManagementService();