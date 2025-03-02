/**
 * @file Document Tool Handler
 * Handles document-related tool calls from the OpenAI Assistant
 */

import logger from '../../../lib/logger';
import pdfService from '../../document/pdfService';

/**
 * Process document tool calls
 * Retrieves and extracts content from PDF documents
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
      throw new Error('Missing required parameter: documentId');
    }

    logger.debug(`Retrieving document content for ID: ${args.documentId}`);
    
    // Use the PDF service to get document content
    try {
      const pdfContent = await pdfService.extractPDFContent(args.documentId);
      
      // Log success but not the entire content (could be too large)
      logger.debug(`Successfully extracted content from document: ${args.documentId}`, {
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
      throw new Error(`Error retrieving document content: ${pdfError instanceof Error ? pdfError.message : 'PDF processing failed'}`);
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

export default handleDocumentToolCall;