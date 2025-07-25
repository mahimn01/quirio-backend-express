/**
 * @file Excel Processor Unit Tests
 * Tests for enhanced Excel processor with Claude 4.0 structured data blocks
 * Requirements: 4.3, 10.5
 */

import { ExcelProcessor } from '../../../../../../src/services/ai/attachments/processors/excelProcessor';
import { MessageAttachment } from '../../../../../../src/services/ai/types';
import { FileTypeDetectionResult } from '../../../../../../src/services/ai/attachments/fileTypeDetector';
import { ProcessingOptions } from '../../../../../../src/services/ai/attachments/processorPool';

// Mock dependencies
jest.mock('../../../../../../src/lib/logger');
jest.mock('../../../../../../src/lib/fileStorage');
jest.mock('../../../../../../src/models');

describe('ExcelProcessor', () => {
  let processor: ExcelProcessor;
  let mockAttachment: MessageAttachment;
  let mockDetectionResult: FileTypeDetectionResult;
  let mockOptions: ProcessingOptions;

  beforeEach(() => {
    processor = new ExcelProcessor();
    
    mockAttachment = {
      id: 'test-excel-123',
      type: 'file',
      documentId: 'test-doc-id',
      name: 'test-spreadsheet.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      size: 1024 * 1024 // 1MB
    } as MessageAttachment;

    mockDetectionResult = {
      detectedType: 'excel',
      confidence: 0.95,
      isValid: true,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileExtension: '.xlsx'
    };

    mockOptions = {
      enableParallelProcessing: true,
      maxConcurrentProcessors: 2,
      enableCaching: true,
      compressionLevel: 'light',
      timeoutMs: 30000
    };
  });

  afterEach(async () => {
    await processor.cleanup();
  });

  describe('Processor Properties', () => {
    it('should have correct processor properties', () => {
      expect(processor.type).toBe('excel');
      expect(processor.name).toBe('ExcelProcessor');
      expect(processor.version).toBe('2.0.0');
      expect(processor.maxFileSize).toBe(50 * 1024 * 1024); // 50MB
    });

    it('should support correct MIME types', () => {
      const expectedMimeTypes = [
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.oasis.opendocument.spreadsheet',
        'text/csv'
      ];
      
      expect(processor.supportedMimeTypes).toEqual(expectedMimeTypes);
    });

    it('should have correct processing capabilities', () => {
      const expectedCapabilities = [
        'structured_data_extraction',
        'table_analysis',
        'formula_evaluation',
        'data_pattern_recognition',
        'statistical_analysis',
        'claude4_content_blocks'
      ];
      
      expect(processor.processingCapabilities).toEqual(expectedCapabilities);
    });
  });

  describe('canProcess', () => {
    it('should accept valid Excel files', async () => {
      const canProcess = await processor.canProcess(mockAttachment, mockDetectionResult);
      expect(canProcess).toBe(true);
    });

    it('should reject non-Excel file types', async () => {
      const pdfDetectionResult = {
        ...mockDetectionResult,
        detectedType: 'pdf' as const
      };
      
      const canProcess = await processor.canProcess(mockAttachment, pdfDetectionResult);
      expect(canProcess).toBe(false);
    });

    it('should reject files that are too large', async () => {
      const largeAttachment = {
        ...mockAttachment,
        size: 100 * 1024 * 1024 // 100MB (exceeds 50MB limit)
      };
      
      const canProcess = await processor.canProcess(largeAttachment, mockDetectionResult);
      expect(canProcess).toBe(false);
    });

    it('should accept supported MIME types', async () => {
      const csvAttachment = {
        ...mockAttachment,
        mimeType: 'text/csv',
        name: 'test.csv'
      };
      
      const csvDetectionResult = {
        ...mockDetectionResult,
        mimeType: 'text/csv',
        fileExtension: '.csv'
      };
      
      const canProcess = await processor.canProcess(csvAttachment, csvDetectionResult);
      expect(canProcess).toBe(true);
    });

    it('should handle missing MIME type gracefully', async () => {
      const attachmentWithoutMimeType = {
        ...mockAttachment,
        mimeType: undefined
      };
      
      const canProcess = await processor.canProcess(attachmentWithoutMimeType, mockDetectionResult);
      expect(canProcess).toBe(true); // Should still work based on detection result
    });
  });

  describe('getHealthStatus', () => {
    it('should return healthy status for new processor', async () => {
      const health = await processor.getHealthStatus();
      
      expect(health.isHealthy).toBe(true);
      expect(health.totalProcessed).toBe(0);
      expect(health.errorRate).toBe(0);
      expect(health.averageProcessingTime).toBe(0);
      expect(health.lastProcessedAt).toBeUndefined();
    });

    it('should track processing statistics', async () => {
      // Simulate some processing by calling updateHealthStats directly
      // This would normally be called internally during processing
      const processingTime = 1000;
      (processor as any).updateHealthStats(processingTime, false);
      
      const health = await processor.getHealthStatus();
      
      expect(health.totalProcessed).toBe(1);
      expect(health.errorRate).toBe(0);
      expect(health.averageProcessingTime).toBe(processingTime);
      expect(health.lastProcessedAt).toBeInstanceOf(Date);
    });

    it('should track error rates', async () => {
      // Simulate processing with errors
      (processor as any).updateHealthStats(1000, true);
      (processor as any).updateHealthStats(1500, false);
      
      const health = await processor.getHealthStatus();
      
      expect(health.totalProcessed).toBe(2);
      expect(health.errorRate).toBe(0.5); // 1 error out of 2 processed
      expect(health.isHealthy).toBe(false); // Should be unhealthy with 50% error rate
    });
  });

  describe('Data Type Analysis', () => {
    it('should correctly analyze data types', () => {
      const sampleData = {
        'Sheet1': [
          { 'Name': 'John', 'Age': 30, 'Salary': 50000.50, 'Active': true, 'StartDate': '2020-01-15' },
          { 'Name': 'Jane', 'Age': 25, 'Salary': 45000.00, 'Active': false, 'StartDate': '2021-03-20' }
        ]
      };
      
      const dataTypes = (processor as any).analyzeDataTypes(sampleData);
      
      expect(dataTypes['Sheet1']['Name']).toBe('string');
      expect(dataTypes['Sheet1']['Age']).toBe('integer');
      expect(dataTypes['Sheet1']['Salary']).toBe('float');
      expect(dataTypes['Sheet1']['Active']).toBe('boolean');
      expect(dataTypes['Sheet1']['StartDate']).toBe('date');
    });

    it('should handle empty data gracefully', () => {
      const emptyData = { 'Sheet1': [] };
      const dataTypes = (processor as any).analyzeDataTypes(emptyData);
      
      expect(dataTypes['Sheet1']).toEqual({});
    });
  });

  describe('Sheet Analysis', () => {
    it('should analyze sheet structure correctly', () => {
      const sheetData = [
        { 'Product': 'Widget A', 'Price': 10.99, 'Quantity': 100 },
        { 'Product': 'Widget B', 'Price': 15.50, 'Quantity': 75 },
        { 'Product': 'Widget C', 'Price': 8.25, 'Quantity': 200 }
      ];
      
      const dataTypes = {
        'Product': 'string',
        'Price': 'float',
        'Quantity': 'integer'
      };
      
      const analysis = (processor as any).analyzeSheet('Products', sheetData, dataTypes);
      
      expect(analysis.name).toBe('Products');
      expect(analysis.rowCount).toBe(3);
      expect(analysis.columnCount).toBe(3);
      expect(analysis.isEmpty).toBe(false);
      expect(analysis.hasHeaders).toBe(false); // First row contains data, not headers
      expect(analysis.numericColumns).toEqual(['Price', 'Quantity']);
      expect(analysis.textColumns).toEqual(['Product']);
      expect(analysis.keyMetrics).toBeDefined();
      expect(analysis.keyMetrics!['Price_avg']).toBeCloseTo(11.58, 2);
    });

    it('should detect empty sheets', () => {
      const emptySheetData: any[] = [];
      const dataTypes = {};
      
      const analysis = (processor as any).analyzeSheet('Empty', emptySheetData, dataTypes);
      
      expect(analysis.isEmpty).toBe(true);
      expect(analysis.rowCount).toBe(0);
      expect(analysis.columnCount).toBe(0);
    });
  });

  describe('Data Pattern Detection', () => {
    it('should detect missing data patterns', () => {
      const sheetData = [
        { 'Name': 'John', 'Email': 'john@example.com', 'Phone': '123-456-7890' },
        { 'Name': 'Jane', 'Email': null, 'Phone': '987-654-3210' },
        { 'Name': 'Bob', 'Email': '', 'Phone': null },
        { 'Name': 'Alice', 'Email': 'alice@example.com', 'Phone': '555-123-4567' }
      ];
      
      const sheetAnalysis = {
        name: 'Contacts',
        numericColumns: [],
        textColumns: ['Name', 'Email', 'Phone']
      };
      
      const patterns = (processor as any).detectDataPatterns('Contacts', sheetData, sheetAnalysis);
      
      const missingDataPatterns = patterns.filter((p: any) => p.type === 'missing_data');
      expect(missingDataPatterns.length).toBeGreaterThan(0);
      
      // Should detect missing data in Email and Phone columns
      const emailPattern = missingDataPatterns.find((p: any) => p.description.includes('Email'));
      const phonePattern = missingDataPatterns.find((p: any) => p.description.includes('Phone'));
      
      expect(emailPattern).toBeDefined();
      expect(phonePattern).toBeDefined();
    });

    it('should detect trends in numeric data', () => {
      const trendingData = [
        { 'Month': 'Jan', 'Sales': 1000 },
        { 'Month': 'Feb', 'Sales': 1200 },
        { 'Month': 'Mar', 'Sales': 1400 },
        { 'Month': 'Apr', 'Sales': 1600 },
        { 'Month': 'May', 'Sales': 1800 }
      ];
      
      const sheetAnalysis = {
        name: 'Sales',
        numericColumns: ['Sales'],
        textColumns: ['Month']
      };
      
      const patterns = (processor as any).detectDataPatterns('Sales', trendingData, sheetAnalysis);
      
      const trendPatterns = patterns.filter((p: any) => p.type === 'trend');
      expect(trendPatterns.length).toBeGreaterThan(0);
      
      const salesTrend = trendPatterns.find((p: any) => p.description.includes('Sales'));
      expect(salesTrend).toBeDefined();
      expect(salesTrend.description).toContain('increasing');
    });
  });

  describe('Trend Detection', () => {
    it('should detect increasing trends', () => {
      const increasingValues = [10, 15, 20, 25, 30];
      const trend = (processor as any).detectTrend(increasingValues);
      
      expect(trend.direction).toBe('increasing');
      expect(trend.strength).toBeGreaterThan(0.8);
    });

    it('should detect decreasing trends', () => {
      const decreasingValues = [30, 25, 20, 15, 10];
      const trend = (processor as any).detectTrend(decreasingValues);
      
      expect(trend.direction).toBe('decreasing');
      expect(trend.strength).toBeGreaterThan(0.8);
    });

    it('should detect stable data', () => {
      const stableValues = [20, 19, 21, 20, 22, 19, 21];
      const trend = (processor as any).detectTrend(stableValues);
      
      expect(trend.direction).toBe('stable');
      expect(trend.strength).toBeLessThan(0.7);
    });

    it('should handle insufficient data', () => {
      const insufficientData = [10, 20];
      const trend = (processor as any).detectTrend(insufficientData);
      
      expect(trend.direction).toBe('stable');
      expect(trend.strength).toBe(0);
    });
  });

  describe('Outlier Detection', () => {
    it('should detect outliers using IQR method', () => {
      const dataWithOutliers = [1, 2, 3, 4, 5, 6, 7, 8, 9, 100]; // 100 is an outlier
      const outliers = (processor as any).detectOutliers(dataWithOutliers);
      
      expect(outliers).toContain(100);
      expect(outliers.length).toBe(1);
    });

    it('should handle data without outliers', () => {
      const normalData = [10, 12, 14, 16, 18, 20, 22, 24, 26, 28];
      const outliers = (processor as any).detectOutliers(normalData);
      
      expect(outliers.length).toBe(0);
    });

    it('should handle insufficient data for outlier detection', () => {
      const insufficientData = [1, 2, 3];
      const outliers = (processor as any).detectOutliers(insufficientData);
      
      expect(outliers.length).toBe(0);
    });
  });

  describe('Content Hash Generation', () => {
    it('should generate consistent hashes for same content', () => {
      const content = { test: 'data', number: 123 };
      const hash1 = (processor as any).generateContentHash(content);
      const hash2 = (processor as any).generateContentHash(content);
      
      expect(hash1).toBe(hash2);
      expect(hash1).toHaveLength(16);
    });

    it('should generate different hashes for different content', () => {
      const content1 = { test: 'data1' };
      const content2 = { test: 'data2' };
      
      const hash1 = (processor as any).generateContentHash(content1);
      const hash2 = (processor as any).generateContentHash(content2);
      
      expect(hash1).not.toBe(hash2);
    });

    it('should handle string content', () => {
      const stringContent = 'test string content';
      const hash = (processor as any).generateContentHash(stringContent);
      
      expect(hash).toBeDefined();
      expect(hash).toHaveLength(16);
    });
  });

  describe('MIME Type Detection', () => {
    it('should recognize standard Excel MIME types', () => {
      const standardTypes = [
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'text/csv'
      ];
      
      standardTypes.forEach(mimeType => {
        const isExcel = (processor as any).isExcelMimeType(mimeType);
        expect(isExcel).toBe(true);
      });
    });

    it('should recognize generic Excel-like MIME types', () => {
      const genericTypes = [
        'application/excel',
        'application/x-excel',
        'application/spreadsheet'
      ];
      
      genericTypes.forEach(mimeType => {
        const isExcel = (processor as any).isExcelMimeType(mimeType);
        expect(isExcel).toBe(true);
      });
    });

    it('should reject non-Excel MIME types', () => {
      const nonExcelTypes = [
        'application/pdf',
        'image/jpeg',
        'text/plain',
        'application/json'
      ];
      
      nonExcelTypes.forEach(mimeType => {
        const isExcel = (processor as any).isExcelMimeType(mimeType);
        expect(isExcel).toBe(false);
      });
    });

    it('should handle undefined MIME type', () => {
      const isExcel = (processor as any).isExcelMimeType(undefined);
      expect(isExcel).toBe(false);
    });
  });

  describe('Cleanup', () => {
    it('should reset health stats on cleanup', async () => {
      // Add some processing stats
      (processor as any).updateHealthStats(1000, false);
      
      let health = await processor.getHealthStatus();
      expect(health.totalProcessed).toBe(1);
      
      // Cleanup
      await processor.cleanup();
      
      health = await processor.getHealthStatus();
      expect(health.totalProcessed).toBe(0);
      expect(health.lastProcessedAt).toBeUndefined();
    });
  });
});