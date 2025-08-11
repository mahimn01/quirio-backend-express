/**
 * @file Document Tool Handler
 * Handles document-related tool calls from the Claude API
 */

import { Op } from 'sequelize';
import { v4 as uuidv4, validate as isUUID } from 'uuid';
import logger from '../../../lib/logger';
import PDFParser from 'pdf-parse';
import pdfService from '../../document/pdfService';
import excelService from '../../document/excelService';
import db from '../../../models';
import fileStorage from '../../../lib/fileStorage';
import fs from 'fs';
import path from 'path';
import systemDocumentLoadingState from '../../systemDocumentLoadingState';
import ragDocumentStatusChecker from '../../ragDocumentStatusChecker';
import { createSystemMaintenanceError, createDocumentProcessingError, safeStatusCheck } from './standardErrorResponses';


/**
 * Process document tool calls
 * Retrieves and extracts content from PDF and Excel documents
 * 
 * @param toolCallId - The ID of the tool call
 * @param args - The parsed arguments from the tool call
 * @returns Tool response with document content or error
 */
async function handleDocumentToolCall(
  toolCallId: string,
  args: any
): Promise<any> {
  try {
    // Validate required parameters
    if (!args.documentId) {
      const inputError = {
        tool_call_id: toolCallId,
        output: JSON.stringify({
          success: false,
          error: 'Missing required parameter: documentId'
        })
      };
      return inputError;
    }

    const documentId = args.documentId;
    logger.debug(`Retrieving document content for ID: ${documentId}`);

    // Check if system documents are still loading (fail-safe)
    const systemStatusError = await safeStatusCheck('Document Extraction', 'system-documents-check', async () => {
      if (systemDocumentLoadingState.isSystemDocumentsLoading()) {
        const maintenanceMessage = systemDocumentLoadingState.getMaintenanceMessage();
        const estimatedWaitTime = systemDocumentLoadingState.getEstimatedTimeRemainingMs();
        return createSystemMaintenanceError('Document Content Extraction', maintenanceMessage, 'document extraction', estimatedWaitTime);
      }
      return null;
    });

    if (systemStatusError) {
      logger.info(`[DOCUMENT_EXTRACTION:${toolCallId}] System documents loading, returning standardized maintenance message`);
      return {
        tool_call_id: toolCallId,
        output: JSON.stringify(systemStatusError)
      };
    }
    
    try {
      // First, try to find the document by ID directly
      let document = null;
      
      // Initialize Document model
      const Document = db.Document;
      if (!Document) {
        throw new Error('Document model not found');
      }
      
      // Check if the ID is a valid UUID
      const isValidUUID = typeof documentId === 'string' && (
        isUUID(documentId) || 
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(documentId)
      );
      
      if (isValidUUID) {
        // If it's a UUID, query directly
        document = await Document.findOne({
          where: { id: documentId }
        });
      }
      
      // If document not found by ID or ID is not a UUID, try to find by fileReference
      if (!document) {
        document = await Document.findOne({
          where: { fileReference: documentId }
        });
      }
      
      // If still not found, check if it's an attachment ID in message attachments
      if (!document) {
        const Message = db.Message;
        if (Message) {
          // Find messages with this attachment ID
          const messages = await Message.findAll({
            where: {
              // Fix for the first error: Use proper Sequelize syntax for non-null check
              attachments: {
                [Op.ne]: null
              }
            } as any // Type assertion to avoid TypeScript errors with dynamic Op usage
          });
          
          // Search through message attachments
          for (const message of messages) {
            if (message.attachments && Array.isArray(message.attachments)) {
              const attachment = message.attachments.find(
                att => att.id === documentId || 
                       (att.type === 'file' && att.documentId === documentId)
              );
              
              if (attachment && attachment.type === 'file') {
                // If document ID is provided in attachment, use it
                if (attachment.documentId) {
                  // Fix for the second error: Check if documentId exists and is a string before using findByPk
                  const docId = attachment.documentId as string;
                  if (docId && typeof docId === 'string') {
                    document = await Document.findByPk(docId);
                    if (document) break;
                  }
                }
                
                // Try using fileReference if available
                if (attachment.fileReference) {
                  document = await Document.findOne({
                    where: { fileReference: attachment.fileReference }
                  });
                  if (document) break;
                }
              }
            }
          }
        }
      }
      
      // If we found a document, process it based on type
      if (document) {
        logger.debug(`Found document: ${document.id}, type: ${document.mimetype || document.documentType}`);

        // Check RAG processing status for the specific document (fail-safe)
        if (document.isRagEnabled) {
          const ragStatusError = await safeStatusCheck('Document Extraction', 'rag-status-check', async () => {
            const ragStatus = await ragDocumentStatusChecker.checkDocumentRagStatus(document.id);
            
            if (ragStatus.status !== 'processed') {
              logger.info(`[DOCUMENT_EXTRACTION:${toolCallId}] Document ${document.id} RAG status: ${ragStatus.status}`);
              return createDocumentProcessingError(document.id, document.name, ragStatus, 'document extraction');
            }
            return null;
          });

          if (ragStatusError) {
            return {
              tool_call_id: toolCallId,
              output: JSON.stringify(ragStatusError)
            };
          }
        }
        
        if (document.mimetype === 'application/pdf') {
          return await handlePdfDocument(toolCallId, document.id);
        } else if (excelService.isExcelMimeType(document.mimetype)) {
          return await handleExcelDocument(toolCallId, document.id);
        } else if (document.mimetype && document.mimetype.startsWith('image/')) {
          return handleImageDocument(toolCallId, document);
        } else {
          // Unsupported document type
          return {
            tool_call_id: toolCallId,
            output: JSON.stringify({
              success: false,
              error: `Unsupported document type: ${document.mimetype || document.documentType}`,
              metadata: {
                fileName: document.name,
                fileType: document.mimetype || document.documentType
              }
            })
          };
        }
      }
      
      // If no document found in database, try direct file lookup
  const uploadDir = await fileStorage.getUploadDirectory();
      
      // FIX: Check if documentId already has an extension before trying alternatives
      const hasExtension = documentId.includes('.') && /\.[a-zA-Z0-9]+$/.test(documentId);
      
      // Create an array of possible file paths to check
      const possiblePaths: string[] = [
        await fileStorage.getLocalFilePath(documentId).catch(() => path.join(uploadDir, documentId)),
      ];
      
      // Only add extension variants if documentId doesn't already have one
      if (!hasExtension) {
        possiblePaths.push(
          path.join(uploadDir, `${documentId}.pdf`),
          path.join(uploadDir, `${documentId}.xlsx`),
          path.join(uploadDir, `${documentId}.xls`),
          path.join(uploadDir, `${documentId}.csv`),
          path.join(uploadDir, `${documentId}.png`),
          path.join(uploadDir, `${documentId}.jpg`),
          path.join(uploadDir, `${documentId}.jpeg`)
        );
      } else {
        // If documentId has extension, also try base name with different extensions
        // This helps if the extension in documentId is incorrect
        const baseName = documentId.substring(0, documentId.lastIndexOf('.'));
        possiblePaths.push(
          path.join(uploadDir, `${baseName}.pdf`),
          path.join(uploadDir, `${baseName}.xlsx`),
          path.join(uploadDir, `${baseName}.xls`),
          path.join(uploadDir, `${baseName}.csv`)
        );
      }
      
      // Log paths being checked for better debugging
      logger.debug(`Checking ${possiblePaths.length} possible file paths for documentId: ${documentId}`);
      
      // Try each possible path
      for (const filePath of possiblePaths) {
        try {
          await fs.promises.access(filePath, fs.constants.F_OK);
          const stats = await fs.promises.stat(filePath);
          const extension = path.extname(filePath).toLowerCase();
          const mimeType = getMimeTypeFromExtension(extension);
          
          // Found file directly, create a temporary document object
          const tempDocument = {
            id: documentId,
            name: path.basename(filePath),
            mimetype: mimeType,
            size: stats.size,
            fileReference: path.basename(filePath)
          };
          
          logger.debug(`Found file directly: ${filePath}, mime: ${mimeType}`);
          
          if (mimeType === 'application/pdf') {
            return await handleDirectPdfFile(toolCallId, filePath, tempDocument);
          } else if (excelService.isExcelMimeType(mimeType)) {
            return await handleDirectExcelFile(toolCallId, filePath, tempDocument);
          } else if (mimeType.startsWith('image/')) {
            return handleDirectImageFile(toolCallId, filePath, tempDocument);
          }
        } catch (err) {
          // File not found or can't be accessed, try next path
          continue;
        }
      }
      
      // If still not found, try to process as an Excel file with direct content extraction
      if (hasExtension && (
          documentId.toLowerCase().endsWith('.xlsx') || 
          documentId.toLowerCase().endsWith('.xls') || 
          documentId.toLowerCase().endsWith('.csv')
      )) {
        // Try to find any Excel file in the upload directory as a fallback
        try {
          const files = await fs.promises.readdir(uploadDir);
          const excelFiles = files.filter(file => 
            file.toLowerCase().endsWith('.xlsx') || 
            file.toLowerCase().endsWith('.xls') || 
            file.toLowerCase().endsWith('.csv')
          );
          
          if (excelFiles.length > 0) {
            // Use the most recently modified Excel file
            const filePaths = excelFiles.map(file => path.join(uploadDir, file));
            const fileStats = await Promise.all(
              filePaths.map(async (filePath) => {
                const stats = await fs.promises.stat(filePath);
                return { filePath, stats };
              })
            );
            
            // Sort by modification time (most recent first)
            fileStats.sort((a, b) => b.stats.mtimeMs - a.stats.mtimeMs);
            
            const recentExcelFile = fileStats[0].filePath;
            const extension = path.extname(recentExcelFile).toLowerCase();
            const mimeType = getMimeTypeFromExtension(extension);
            
            logger.debug(`Using most recent Excel file as fallback: ${recentExcelFile}`);
            
            const tempDocument = {
              id: documentId,
              name: path.basename(recentExcelFile),
              mimetype: mimeType,
              size: fileStats[0].stats.size,
              fileReference: path.basename(recentExcelFile)
            };
            
            return await handleDirectExcelFile(toolCallId, recentExcelFile, tempDocument);
          }
        } catch (fallbackErr) {
          logger.error('Error in Excel fallback search:', fallbackErr);
        }
      }
      
      // No document or file found
      throw new Error(`Document or file with ID ${documentId} not found after exhaustive search`);
    } catch (docError) {
      // Handle document lookup errors
      logger.error('Error finding document:', docError);
      throw new Error(`Error retrieving document: ${docError instanceof Error ? docError.message : 'Unknown error'}`);
    }
  } catch (error) {
    // Log the error
    logger.error(`Error in document tool handler (${toolCallId}):`, error);
    
    // Return error response
    return {
      tool_call_id: toolCallId,
      output: JSON.stringify({
        success: false,
        error: error instanceof Error ? error.message : 'Unknown document processing error'
      })
    };
  }
}

/**
 * Get MIME type from file extension
 */
function getMimeTypeFromExtension(extension: string): string {
  const mimeMap: Record<string, string> = {
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.csv': 'text/csv'
  };

  return mimeMap[extension] || 'application/octet-stream';
}

/**
 * Handle PDF document extraction
 * @param toolCallId - The ID of the tool call
 * @param documentId - Document ID to process
 * @returns Tool response with PDF content
 */
async function handlePdfDocument(toolCallId: string, documentId: string): Promise<any> {
  try {
    // Use the PDF service to get document content
    const pdfContent = await pdfService.extractPDFContent(documentId);
    
    // Log success but not the entire content (could be too large)
    logger.debug(`Successfully extracted content from PDF document: ${documentId}`, {
      fileName: pdfContent.fileInfo.name,
      pageCount: pdfContent.metadata.pageCount,
      contentLength: pdfContent.text.length
    });

    // Return the PDF content along with metadata
    return {
      tool_call_id: toolCallId,
      output: JSON.stringify({
        success: true,
        content: pdfContent.text,
        metadata: {
          title: pdfContent.metadata.title || pdfContent.fileInfo.name,
          pageCount: pdfContent.metadata.pageCount,
          author: pdfContent.metadata.author,
          fileType: pdfContent.fileInfo.mimetype,
          fileName: pdfContent.fileInfo.name
        }
      })
    };
  } catch (pdfError) {
    // Handle PDF-specific errors
    logger.error('Error retrieving PDF content:', pdfError);
    throw new Error(`Error retrieving PDF content: ${pdfError instanceof Error ? pdfError.message : 'PDF processing failed'}`);
  }
}

/**
 * Handle direct PDF file extraction without database lookup
 */
async function handleDirectPdfFile(toolCallId: string, filePath: string, fileInfo: any): Promise<any> {
  try {
  const dataBuffer = await fs.promises.readFile(filePath);
  const data = await PDFParser(dataBuffer);
    
    // Extract metadata
    const metadata = {
      title: data.info?.Title || fileInfo.name,
      author: data.info?.Author,
      subject: data.info?.Subject,
      keywords: data.info?.Keywords,
      creator: data.info?.Creator,
      producer: data.info?.Producer,
      pageCount: data.numpages || 0
    };
    
    return {
      tool_call_id: toolCallId,
      output: JSON.stringify({
        success: true,
        content: data.text,
        metadata: {
          title: metadata.title,
          pageCount: metadata.pageCount,
          author: metadata.author,
          fileType: 'application/pdf',
          fileName: fileInfo.name
        }
      })
    };
  } catch (error) {
    logger.error(`Error processing direct PDF file: ${filePath}`, error);
    throw new Error(`Error processing PDF file: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/**
 * Handle Excel document extraction
 * @param toolCallId - The ID of the tool call
 * @param documentId - Document ID to process
 * @returns Tool response with Excel content
 */
async function handleExcelDocument(toolCallId: string, documentId: string): Promise<any> {
  try {
    // Use the Excel service to get document content
    const excelContent = await excelService.extractExcelContentById(documentId);
    
    // Format the data for output
    // This creates a structured representation of the Excel data
    const formattedData: Record<string, any> = {
      sheets: excelContent.sheets,
      sheetData: {}
    };
    
    // For each sheet, include first 100 rows maximum to avoid response size issues
    for (const sheetName of excelContent.sheets) {
      const allRows = excelContent.data[sheetName] || [];
      const maxRows = Math.min(allRows.length, 100);
      
      formattedData.sheetData[sheetName] = {
        rows: allRows.slice(0, maxRows),
        totalRows: allRows.length,
        columns: allRows.length > 0 ? Object.keys(allRows[0]) : [],
        truncated: allRows.length > maxRows
      };
    }
    
    // Log success
    logger.debug(`Successfully extracted content from Excel document: ${documentId}`, {
      fileName: excelContent.metadata.fileName,
      sheetCount: excelContent.sheets.length,
      totalRows: Object.values(excelContent.data).reduce((sum, rows) => sum + (rows?.length || 0), 0)
    });

    // Return the Excel content along with metadata
    return {
      tool_call_id: toolCallId,
      output: JSON.stringify({
        success: true,
        content: formattedData,
        metadata: excelContent.metadata
      })
    };
  } catch (excelError) {
    // Handle Excel-specific errors
    logger.error('Error retrieving Excel content:', excelError);
    throw new Error(`Error retrieving Excel content: ${excelError instanceof Error ? excelError.message : 'Excel processing failed'}`);
  }
}

/**
 * Handle direct Excel file extraction without database lookup
 */
async function handleDirectExcelFile(toolCallId: string, filePath: string, fileInfo: any): Promise<any> {
  try {
    // Use the excel service to extract content directly
    const excelContent = await excelService.extractExcelContent(
      filePath, 
      fileInfo.mimetype,
      {
        fileName: fileInfo.name,
        fileSize: fileInfo.size
      }
    );
    
    // Format data similar to handleExcelDocument
    const formattedData: Record<string, any> = {
      sheets: excelContent.sheets,
      sheetData: {}
    };
    
    for (const sheetName of excelContent.sheets) {
      const allRows = excelContent.data[sheetName] || [];
      const maxRows = Math.min(allRows.length, 100);
      
      formattedData.sheetData[sheetName] = {
        rows: allRows.slice(0, maxRows),
        totalRows: allRows.length,
        columns: allRows.length > 0 ? Object.keys(allRows[0]) : [],
        truncated: allRows.length > maxRows
      };
    }
    
    return {
      tool_call_id: toolCallId,
      output: JSON.stringify({
        success: true,
        content: formattedData,
        metadata: excelContent.metadata
      })
    };
  } catch (error) {
    logger.error(`Error processing direct Excel file: ${filePath}`, error);
    throw new Error(`Error processing Excel file: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/**
 * Handle image document
 */
function handleImageDocument(toolCallId: string, document: any): any {
  return {
    tool_call_id: toolCallId,
    output: JSON.stringify({
      success: true,
      content: `[This is an image file: ${document.name}]`,
      metadata: {
        fileName: document.name,
        fileType: document.mimetype,
        fileSize: document.size,
        dimensions: 'Not available in metadata'
      }
    })
  };
}

/**
 * Handle direct image file
 */
function handleDirectImageFile(toolCallId: string, filePath: string, fileInfo: any): any {
  return {
    tool_call_id: toolCallId,
    output: JSON.stringify({
      success: true,
      content: `[This is an image file: ${fileInfo.name}]`,
      metadata: {
        fileName: fileInfo.name,
        fileType: fileInfo.mimetype,
        fileSize: fileInfo.size,
        dimensions: 'Not available in metadata'
      }
    })
  };
}

export default handleDocumentToolCall;