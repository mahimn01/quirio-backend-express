/**
 * @file Excel Service
 * Handles extraction and processing of Excel files
 */

import fs from 'fs';
import path from 'path';
import { Op } from 'sequelize';
import * as XLSX from 'xlsx';
import Papa from 'papaparse';
import fileStorage from '../../lib/fileStorage';
import db from '../../models';
import logger from '../../lib/logger';

interface ExcelContent {
  sheets: string[];
  data: Record<string, Record<string, any>[]>;
  metadata: {
    fileName: string;
    fileSize: number;
    sheetCount: number;
    author?: string;
    createdDate?: Date;
    modifiedDate?: Date;
  };
}

class ExcelService {
  /**
   * Extract data from an Excel file
   * @param documentId ID of the document to process
   * @returns Structured data from the Excel file
   */
  async extractExcelContentById(documentId: string): Promise<ExcelContent> {
    try {
      // Import Document model dynamically to avoid circular dependencies
      const Document = db.Document;

      if (!Document) {
        throw new Error('Document model not found');
      }

      // Use Op.eq to safely handle different ID formats
      const document = await Document.findOne({
        where: {
          id: {
            [Op.eq]: documentId
          }
        }
      });

      if (!document) {
        throw new Error(`Document with ID ${documentId} not found`);
      }

      // Check if it's an Excel file
      if (!this.isExcelMimeType(document.mimetype)) {
        throw new Error(`Document with ID ${documentId} is not an Excel file (mimetype: ${document.mimetype})`);
      }

      // Get the file path
      const uploadDir = await fileStorage.getUploadDirectory();
      const filePath = path.join(uploadDir, document.fileReference);

      // Check if file exists
      try {
        await fs.promises.access(filePath, fs.constants.F_OK);
      } catch (error) {
        throw new Error(`File for document ${documentId} not found on server`);
      }

      // Extract content based on file type - provide default mimetype if undefined
      return await this.extractExcelContent(filePath, document.mimetype || 'application/octet-stream', {
        fileName: document.name,
        fileSize: document.size,
        documentId: document.id
      });
    } catch (error) {
      logger.error('Error extracting Excel content by ID:', error);
      throw error;
    }
  }

  /**
 * Extract content from an Excel file given its path
 * @param filePath Path to the Excel file
 * @param mimeType MIME type of the file
 * @param fileInfo Optional file metadata
 * @returns Structured data from the Excel file
 */
async extractExcelContent(
    filePath: string, 
    mimeType: string,
    fileInfo?: { fileName?: string; fileSize?: number; documentId?: string }
  ): Promise<ExcelContent> {
    try {
      // Get file stats if size not provided
      const stats = fileInfo?.fileSize ? undefined : await fs.promises.stat(filePath);
      const fileSize = fileInfo?.fileSize || (stats?.size || 0);
      
      // Get the file name from path if not provided
      const fileName = fileInfo?.fileName || path.basename(filePath);
      
      logger.debug(`Processing Excel file: ${filePath} (${fileSize} bytes)`);
  
      // Check if file exists
      try {
        await fs.promises.access(filePath, fs.constants.F_OK);
      } catch (accessError) {
        throw new Error(`Excel file does not exist or cannot be accessed: ${filePath}`);
      }
  
      // Process based on file extension and MIME type
      const extension = path.extname(filePath).toLowerCase();
      
      // Determine the correct processing method
      if (extension === '.csv' || mimeType === 'text/csv') {
        return await this.processCSVFile(filePath, fileName, fileSize);
      } else {
        try {
          return await this.processExcelFile(filePath, fileName, fileSize);
        } catch (excelError) {
          // If Excel processing fails, try CSV as fallback for compatibility
          logger.warn(`Excel processing failed, trying CSV fallback: ${excelError}`);
          return await this.processCSVFile(filePath, fileName, fileSize);
        }
      }
    } catch (error) {
      logger.error(`Error extracting Excel content from ${filePath}:`, error);
      throw error;
    }
  }

  /**
   * Process a CSV file
   * @param filePath Path to the CSV file
   * @param fileName Name of the file
   * @param fileSize Size of the file in bytes
   * @returns Structured data from the CSV
   */
  private async processCSVFile(filePath: string, fileName: string, fileSize: number): Promise<ExcelContent> {
    try {
      // Read the CSV file
      const fileContent = await fs.promises.readFile(filePath, 'utf8');
      
      // Parse the CSV with proper typing
      const parsedData = await new Promise<Papa.ParseResult<Record<string, any>>>((resolve, reject) => {
        Papa.parse<Record<string, any>>(fileContent, {
          header: true,
          dynamicTyping: true,
          skipEmptyLines: true,
          complete: (results: Papa.ParseResult<Record<string, any>>) => resolve(results),
          error: (error: Error) => reject(error)
        });
      });
      
      // Format the data
      const sheetName = fileName.replace(/\.[^/.]+$/, ''); // Remove extension
      
      return {
        sheets: [sheetName],
        data: {
          [sheetName]: parsedData.data
        },
        metadata: {
          fileName,
          fileSize,
          sheetCount: 1
        }
      };
    } catch (error) {
      logger.error(`Error processing CSV file:`, error);
      throw error;
    }
  }

  /**
   * Process an Excel file (XLS/XLSX)
   * @param filePath Path to the Excel file
   * @param fileName Name of the file
   * @param fileSize Size of the file in bytes
   * @returns Structured data from the Excel file
   */
  private async processExcelFile(filePath: string, fileName: string, fileSize: number): Promise<ExcelContent> {
    try {
      // Read the Excel file
      const workbook = XLSX.readFile(filePath, {
        cellDates: true,
        cellStyles: true,
        cellNF: true
      });
      
      // Extract metadata
      const props = workbook.Props || {};
      
      // Extract data from all sheets
      const sheets = workbook.SheetNames;
      const data: Record<string, Record<string, any>[]> = {};
      
      // Process each sheet
      for (const sheetName of sheets) {
        // Convert sheet to JSON with proper typing
        const worksheet = workbook.Sheets[sheetName];
        const jsonData = XLSX.utils.sheet_to_json(worksheet, { 
          defval: null,
          raw: false
        });
        
        // Add type assertion to handle the unknown type
        data[sheetName] = jsonData as Record<string, any>[];
      }
      
      return {
        sheets,
        data,
        metadata: {
          fileName,
          fileSize,
          sheetCount: sheets.length,
          author: props.Author,
          createdDate: props.CreatedDate ? new Date(props.CreatedDate) : undefined,
          modifiedDate: props.ModifiedDate ? new Date(props.ModifiedDate) : undefined
        }
      };
    } catch (error) {
      logger.error(`Error processing Excel file:`, error);
      throw error;
    }
  }

  /**
   * Get a summary of an Excel document (first few rows of each sheet)
   * @param documentId ID of the document to summarize
   * @returns Excel file summary
   */
  async getExcelSummary(documentId: string): Promise<{
    summary: string;
    metadata: ExcelContent['metadata'];
  }> {
    try {
      const excelContent = await this.extractExcelContentById(documentId);
      
      // Create a summary (first few rows of each sheet)
      let summary = `Excel file: ${excelContent.metadata.fileName}\n`;
      summary += `Sheets: ${excelContent.sheets.join(', ')}\n\n`;
      
      for (const sheetName of excelContent.sheets) {
        const sheetData = excelContent.data[sheetName];
        
        summary += `Sheet: ${sheetName}\n`;
        
        if (!sheetData || sheetData.length === 0) {
          summary += 'No data in this sheet\n\n';
          continue;
        }
        
        // Get column headers
        const headers = Object.keys(sheetData[0]);
        
        summary += `Columns: ${headers.join(', ')}\n`;
        summary += `Rows: ${sheetData.length}\n`;
        
        // Include first 5 rows as a sample
        const sampleRows = sheetData.slice(0, 5);
        if (sampleRows.length > 0) {
          summary += 'Sample data:\n';
          for (let i = 0; i < sampleRows.length; i++) {
            summary += `Row ${i + 1}: `;
            const rowValues = headers.map(header => `${header}=${sampleRows[i][header]}`);
            summary += rowValues.join(', ');
            summary += '\n';
          }
        }
        
        summary += '\n';
      }
      
      return {
        summary,
        metadata: excelContent.metadata
      };
    } catch (error) {
      logger.error('Error getting Excel summary:', error);
      throw error;
    }
  }

  /**
 * Check if a MIME type is an Excel format
 * @param mimeType MIME type to check
 * @returns Boolean indicating if it's an Excel file
 */
isExcelMimeType(mimeType?: string): boolean {
    if (!mimeType) return false;
    
    const normalizedMimeType = mimeType.toLowerCase();
    
    // Check against standard MIME types
    const standardTypes = [
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.oasis.opendocument.spreadsheet',
      'text/csv'
    ];
    
    if (standardTypes.includes(normalizedMimeType)) {
      return true;
    }
    
    // Check for generic types that might represent Excel files
    const genericTypes = ['excel', 'xlsx', 'xls', 'csv', 'spreadsheet'];
    for (const type of genericTypes) {
      if (normalizedMimeType.includes(type)) {
        return true;
      }
    }
    
    return false;
  }
}

export default new ExcelService();