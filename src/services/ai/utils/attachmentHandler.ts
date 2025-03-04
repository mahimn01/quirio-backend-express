/**
 * @file Attachment Handler for Claude API
 * Handles conversion of attachments to Claude-compatible format
 * With direct file access for better reliability
 */

import fs from 'fs';
import path from 'path';
import { MessageAttachment } from '../types';
import { isFileAttachment, isListingAttachment, isLinkAttachment } from '../types';
import fileStorage from '../../../lib/fileStorage';
import logger from '../../../lib/logger';
import excelService from '../../document/excelService';
import db from '../../../models';
import { v4 as uuidv4, validate as isUUID } from 'uuid';

/**
 * Optimized utility to convert attachments to Claude-compatible content blocks
 * @param attachments - Array of message attachments
 * @returns Array of content blocks for Claude API
 */
export async function convertAttachmentsToClaudeFormat(attachments: MessageAttachment[] = []): Promise<any[]> {
  // If no attachments, return empty array
  if (!attachments || attachments.length === 0) {
    return [];
  }

  logger.info(`Processing ${attachments.length} attachments for Claude API`);

  // Process each attachment in parallel for efficiency
  const attachmentPromises = attachments.map(async (attachment, index) => {
    try {
      // Log processing attempt with more detailed info
      logger.debug(`Processing attachment ${index + 1}/${attachments.length}: ${attachment.id} of type ${attachment.type}`, {
        attachmentId: attachment.id,
        attachmentType: attachment.type,
        fileReference: (attachment as any).fileReference,
        mimeType: (attachment as any).mimeType,
        name: (attachment as any).name
      });
      
      // Handle different attachment types
      if (isFileAttachment(attachment)) {
        // Process file attachment (PDF, images, Excel, etc.)
        return await processFileAttachment(attachment);
      } else if (isListingAttachment(attachment)) {
        // Convert listing to text content
        return processListingAttachment(attachment);
      } else if (isLinkAttachment(attachment)) {
        // Convert link to text content
        return processLinkAttachment(attachment);
      }
      
      // If unknown attachment type, check if it has enough information to be processed as a file
      if (attachment.id && (
          (attachment as any).fileReference || 
          (attachment as any).name || 
          (attachment as any).documentId
      )) {
        logger.info(`Attempting to process non-standard attachment as file: ${attachment.id}`);
        return await processFileAttachment(attachment as any);
      }
      
      // Truly unknown attachment type
      logger.warn(`Unknown attachment type: ${(attachment as any).type} for ID ${attachment.id}`);
      return {
        type: 'text',
        text: `[Attachment: ${(attachment as any).name || attachment.id} - Cannot determine attachment type for processing]`
      };
    } catch (error) {
      logger.error(`Error processing attachment (${attachment.id}):`, error);
      // Return a text block explaining the error for this attachment
      return {
        type: 'text',
        text: `[Error processing attachment ${attachment.id}: ${error instanceof Error ? error.message : 'Unknown error'}]`
      };
    }
  });

  // Wait for all attachments to be processed and filter out nulls
  const processedAttachments = (await Promise.all(attachmentPromises)).filter(block => block !== null);
  
  logger.info(`Successfully processed ${processedAttachments.length} of ${attachments.length} attachments`);
  
  return processedAttachments;
}

/**
 * Efficiently process a file attachment (PDF, image, Excel, etc.)
 * Using direct file access with improved error handling and database lookup
 * 
 * @param attachment - File attachment object
 * @returns Claude-compatible content block
 */
async function processFileAttachment(attachment: MessageAttachment): Promise<any | null> {
  try {
    // Get file info directly from the attachment
    const fileName = attachment.name as string || `file-${attachment.id}`;
    const fileReference = attachment.fileReference as string || attachment.id;
    const mimeType = attachment.mimeType as string || 'application/octet-stream';
    const documentId = (attachment as any).documentId;
    
    logger.debug(`Processing file attachment: ${fileName} (${mimeType}), ref: ${fileReference}, docId: ${documentId || 'none'}`, {
      attachmentId: attachment.id,
      fileName,
      fileReference,
      mimeType,
      documentId
    });

    // Get the upload directory
    const uploadDir = await fileStorage.getUploadDirectory();

    // First try checking if we have a document ID we can use
    if (documentId && isUUID(documentId)) {
      try {
        const Document = db.Document;
        if (Document) {
          const document = await Document.findByPk(documentId);
          if (document) {
            // Found document in database
            const docPath = path.join(uploadDir, document.fileReference);
            try {
              await fs.promises.access(docPath, fs.constants.F_OK);
              logger.debug(`Found file via document lookup: ${docPath}`);
              return await processFileByPath(docPath, document.mimetype || mimeType, {
                name: document.name,
                id: attachment.id,
                size: document.size
              });
            } catch (err) {
              logger.debug(`Document found but file not accessible: ${docPath}`);
              // Continue to try other methods
            }
          }
        }
      } catch (err) {
        logger.debug(`Error looking up document by ID: ${documentId}`, err);
        // Continue to try other methods
      }
    }

    // Next try finding the document by fileReference
    try {
      const Document = db.Document;
      if (Document && fileReference) {
        const document = await Document.findOne({
          where: { fileReference: fileReference }
        });
        
        if (document) {
          // Found document in database via fileReference
          const docPath = path.join(uploadDir, document.fileReference);
          try {
            await fs.promises.access(docPath, fs.constants.F_OK);
            logger.debug(`Found file via fileReference lookup: ${docPath}`);
            return await processFileByPath(docPath, document.mimetype || mimeType, {
              name: document.name,
              id: attachment.id,
              size: document.size
            });
          } catch (err) {
            logger.debug(`Document found by fileReference but file not accessible: ${docPath}`);
            // Continue to try other methods
          }
        }
      }
    } catch (err) {
      logger.debug(`Error looking up document by fileReference: ${fileReference}`, err);
      // Continue to try other methods
    }

    // Try multiple possible file paths directly
    const possiblePaths = [
      path.join(uploadDir, fileReference),      // Primary path using fileReference
      path.join(uploadDir, attachment.id),      // Fallback using attachment ID
      path.join(uploadDir, `${attachment.id}.${getExtensionFromMimeType(mimeType)}`), // With extension
      path.join(uploadDir, `${fileReference}.${getExtensionFromMimeType(mimeType)}`), // FileReference with extension
    ];
    
    // If we have a name with extension, try that too
    if (fileName && fileName.includes('.')) {
      possiblePaths.push(path.join(uploadDir, fileName));
    }

    // Find the first path that exists
    let filePath: string | null = null;
    for (const tryPath of possiblePaths) {
      try {
        await fs.promises.access(tryPath, fs.constants.F_OK);
        filePath = tryPath;
        logger.debug(`Found file at path: ${tryPath}`);
        break;
      } catch (error) {
        logger.debug(`File not found at path: ${tryPath}`);
      }
    }

    // If no file was found after trying all paths, try a glob search using the attachment ID
    if (!filePath) {
      try {
        const glob = require('glob');
        const files = glob.sync(path.join(uploadDir, `*${attachment.id}*`));
        if (files.length > 0) {
          filePath = files[0];
          logger.debug(`Found file with glob search: ${filePath}`);
        }
      } catch (err) {
        logger.debug('Error using glob search', err);
      }
    }

    // If still no file was found, give up
    if (!filePath) {
      logger.warn(`File not found for attachment ${attachment.id} after trying multiple paths`);
      return {
        type: 'text',
        text: `[Attachment: ${fileName} - File not found on server after trying multiple paths]`
      };
    }

    // Process the file based on the path and mime type
    return await processFileByPath(filePath, mimeType, {
      name: fileName,
      id: attachment.id,
      size: (await fs.promises.stat(filePath)).size
    });
  } catch (error) {
    logger.error(`Error processing file attachment:`, error);
    return {
      type: 'text',
      text: `[Error processing file attachment: ${error instanceof Error ? error.message : 'Unknown error'}]`
    };
  }
}

/**
 * Get file extension from MIME type
 * @param mimeType - MIME type string
 * @returns File extension without dot
 */
function getExtensionFromMimeType(mimeType: string): string {
  const mimeMap: Record<string, string> = {
    'application/pdf': 'pdf',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/gif': 'gif',
    'image/svg+xml': 'svg',
    'application/vnd.ms-excel': 'xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'text/csv': 'csv'
  };

  return mimeMap[mimeType] || 'bin';
}

/**
 * Process file by direct file path and mime type
 * With support for Excel files
 * 
 * @param filePath - Path to the file
 * @param mimeType - MIME type of the file
 * @param attachmentInfo - Original attachment data simplified
 * @returns Claude-compatible content block
 */
async function processFileByPath(
  filePath: string, 
  mimeType: string,
  attachmentInfo: { name: string; id: string; size?: number }
): Promise<any> {
  try {
    // Get stats about the file
    const stats = attachmentInfo.size ? { size: attachmentInfo.size } : await fs.promises.stat(filePath);
    const fileName = attachmentInfo.name;
    
    // Log file size for monitoring
    logger.debug(`Reading file: ${filePath} (${stats.size} bytes)`);
    
    // Process based on mime type
    if (mimeType === 'application/pdf') {
      return await processPdfFile(filePath, stats.size, fileName);
    } else if (isExcelFile(mimeType)) {
      return await processExcelFile(filePath, stats.size, fileName, mimeType);
    } else if (mimeType.startsWith('image/')) {
      return await processImageFile(filePath, mimeType, fileName);
    } else {
      // Try to determine mime type from file extension if current type is generic
      if (mimeType === 'application/octet-stream') {
        const extension = path.extname(filePath).toLowerCase();
        const detectedMimeType = getMimeTypeFromExtension(extension);
        
        if (detectedMimeType !== 'application/octet-stream') {
          logger.debug(`Detected MIME type from extension: ${detectedMimeType}`);
          return await processFileByPath(filePath, detectedMimeType, attachmentInfo);
        }
      }
      
      // For other types, provide a description
      logger.warn(`File type not directly supported by Claude API: ${mimeType}`);
      return {
        type: 'text',
        text: `[Attached file: ${fileName} (${mimeType}) - This file type cannot be directly processed by the AI]`
      };
    }
  } catch (error) {
    logger.error(`Error processing file by path: ${filePath}`, error);
    throw error;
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
 * Check if MIME type is an Excel format
 * @param mimeType - MIME type to check
 * @returns Boolean indicating if it's an Excel file
 */
function isExcelFile(mimeType: string): boolean {
  return [
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.oasis.opendocument.spreadsheet',
    'text/csv'
  ].includes(mimeType);
}

/**
 * Process a PDF file for Claude API with cache control
 * @param filePath - Path to the PDF file
 * @param fileSize - Size of the file in bytes
 * @param fileName - Name of the file
 * @returns Claude-compatible PDF content block
 */
async function processPdfFile(filePath: string, fileSize: number, fileName: string): Promise<any> {
  // Check if file is too large (Claude has 32MB limit)
  if (fileSize > 30 * 1024 * 1024) { // 30MB with some buffer
    logger.warn(`PDF file too large for Claude API: ${fileSize} bytes`);
    return {
      type: 'text',
      text: `[Attached PDF "${fileName}" is too large (${Math.round(fileSize / (1024 * 1024))}MB) to be processed directly. Maximum size is 30MB.]`
    };
  }
  
  try {
    // Read the file as a Buffer
    const fileBuffer = await fs.promises.readFile(filePath);
    
    // Convert to base64
    const base64Data = fileBuffer.toString('base64');
    
    // Return as Claude document content block with cache control for better performance
    return {
      type: 'document',
      source: {
        type: 'base64',
        media_type: 'application/pdf',
        data: base64Data
      },
      cache_control: { type: 'ephemeral' } // Enable caching for better performance
    };
  } catch (error) {
    logger.error(`Error reading PDF file: ${filePath}`, error);
    throw new Error(`Failed to read PDF file: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/**
 * Process an Excel file for Claude API
 * Converts Excel data to text representation
 * 
 * @param filePath - Path to the Excel file
 * @param fileSize - Size of the file in bytes
 * @param fileName - Name of the file
 * @param mimeType - MIME type of the file
 * @returns Claude-compatible text content block
 */
async function processExcelFile(filePath: string, fileSize: number, fileName: string, mimeType: string): Promise<any> {
  // Check if file is too large (using a reasonable limit)
  if (fileSize > 15 * 1024 * 1024) { // 15MB limit
    logger.warn(`Excel file too large for processing: ${fileSize} bytes`);
    return {
      type: 'text',
      text: `[Attached Excel file "${fileName}" is too large (${Math.round(fileSize / (1024 * 1024))}MB) to be processed directly. Maximum size is 15MB.]`
    };
  }
  
  try {
    // Use the Excel service to extract content
    const excelData = await excelService.extractExcelContent(filePath, mimeType, {
      fileName,
      fileSize
    });
    
    // Format the Excel data as text
    let formattedContent = `# Excel File: ${fileName}\n\n`;
    
    // Add sheet information
    formattedContent += `## File contains ${excelData.sheets.length} sheets: ${excelData.sheets.join(', ')}\n\n`;
    
    // For each sheet, add a section with table data
    for (const sheetName of excelData.sheets) {
      const sheetData = excelData.data[sheetName];
      
      if (!sheetData || !sheetData.length) {
        formattedContent += `### Sheet: ${sheetName}\n*Empty or no data*\n\n`;
        continue;
      }
      
      formattedContent += `### Sheet: ${sheetName}\n`;
      
      // Add table headers if available
      if (sheetData.length > 0) {
        const headers = Object.keys(sheetData[0]);
        formattedContent += `| ${headers.join(' | ')} |\n`;
        formattedContent += `| ${headers.map(() => '---').join(' | ')} |\n`;
        
        // Add rows (limit to 100 rows to prevent too much text)
        const maxRows = Math.min(sheetData.length, 100);
        for (let i = 0; i < maxRows; i++) {
          const rowValues = headers.map(header => {
            const value = sheetData[i][header];
            return (value === null || value === undefined) ? '' : String(value);
          });
          formattedContent += `| ${rowValues.join(' | ')} |\n`;
        }
        
        // If there are more rows, indicate that
        if (sheetData.length > maxRows) {
          formattedContent += `\n*...and ${sheetData.length - maxRows} more rows*\n`;
        }
        
        formattedContent += '\n';
      } else {
        formattedContent += `*No data in this sheet*\n\n`;
      }
    }
    
    // Add summary information
    formattedContent += `## Summary\n`;
    formattedContent += `- File: ${fileName}\n`;
    formattedContent += `- Size: ${Math.round(fileSize / 1024)} KB\n`;
    formattedContent += `- Sheets: ${excelData.sheets.length}\n`;
    formattedContent += `- Total rows: ${Object.values(excelData.data).reduce((sum, sheetData) => sum + (sheetData?.length || 0), 0)}\n`;
    
    // Return as Claude text content block
    return {
      type: 'text',
      text: formattedContent
    };
  } catch (error) {
    logger.error(`Error processing Excel file: ${filePath}`, error);
    
    // Return a basic error message as text
    return {
      type: 'text',
      text: `[Error processing Excel file "${fileName}": ${error instanceof Error ? error.message : 'Unknown error'}]`
    };
  }
}

/**
 * Process an image file for Claude API
 * @param filePath - Path to the image file
 * @param mimeType - MIME type of the image
 * @param fileName - Name of the file
 * @returns Claude-compatible image content block
 */
async function processImageFile(filePath: string, mimeType: string, fileName: string): Promise<any> {
  try {
    // Read the file as a Buffer
    const fileBuffer = await fs.promises.readFile(filePath);
    const fileSize = fileBuffer.length;

    // Check file size (Claude has limits for images)
    if (fileSize > 5 * 1024 * 1024) { // 5MB limit
      logger.warn(`Image file too large for Claude API: ${fileSize} bytes`);
      return {
        type: 'text',
        text: `[Attached image "${fileName}" is too large (${Math.round(fileSize / (1024 * 1024))}MB) to be processed directly. Maximum size is 5MB.]`
      };
    }
    
    // Convert to base64
    const base64Data = fileBuffer.toString('base64');
    
    // Return as Claude image content block
    return {
      type: 'image',
      source: {
        type: 'base64',
        media_type: mimeType,
        data: base64Data
      }
    };
  } catch (error) {
    logger.error(`Error reading image file: ${filePath}`, error);
    throw new Error(`Failed to read image file: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/**
 * Process a property listing attachment
 * @param attachment - Listing attachment
 * @returns Claude-compatible text content block
 */
function processListingAttachment(attachment: MessageAttachment): any {
  if (!isListingAttachment(attachment)) return null;
  
  try {
    const house = attachment.house;
    
    // Format the listing information as a text block
    const listingText = `
Property Listing Information:
- Address: ${house.street}, ${house.city}, ${house.state} ${house.zipCode}
- Price: $${house.price.toLocaleString()}
- Size: ${house.squareFootage} sq ft
- Bedrooms: ${house.bedrooms}
- Bathrooms: ${house.bathrooms}
- Year Built: ${house.yearBuilt}
- Property Type: ${house.propertyType}
- Status: ${house.status}
${house.description ? `\nDescription: ${house.description}` : ''}
    `.trim();
    
    return {
      type: 'text',
      text: listingText
    };
  } catch (error) {
    logger.error(`Error processing property listing:`, error);
    return {
      type: 'text',
      text: `[Error processing property listing: ${error instanceof Error ? error.message : 'Unknown error'}]`
    };
  }
}

/**
 * Process a link attachment
 * @param attachment - Link attachment
 * @returns Claude-compatible text content block
 */
function processLinkAttachment(attachment: MessageAttachment): any {
  if (!isLinkAttachment(attachment)) return null;
  
  try {
    // Format the link as a text block
    return {
      type: 'text',
      text: `Link: ${attachment.url}${attachment.title ? ` - ${attachment.title}` : ''}`
    };
  } catch (error) {
    logger.error(`Error processing link:`, error);
    return {
      type: 'text',
      text: `[Error processing link: ${error instanceof Error ? error.message : 'Unknown error'}]`
    };
  }
}