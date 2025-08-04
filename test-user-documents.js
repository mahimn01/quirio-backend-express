#!/usr/bin/env node

/**
 * @file test-user-documents.js
 * Comprehensive standalone test script for User Documents functionality
 * Tests document sectioning, content extraction, and retrieval modes
 * Run with: node test-user-documents.js
 */

const fs = require('fs');
const path = require('path');

// ============================================================================
// TEST UTILITIES AND MOCKS
// ============================================================================

class TestLogger {
    constructor() {
        this.logs = [];
    }
    
    log(level, message, ...args) {
        const timestamp = new Date().toISOString();
        const logEntry = { timestamp, level, message, args };
        this.logs.push(logEntry);
        console.log(`[${timestamp}] [${level.toUpperCase()}] ${message}`, ...args);
    }
    
    info(message, ...args) { this.log('info', message, ...args); }
    error(message, ...args) { this.log('error', message, ...args); }
    warn(message, ...args) { this.log('warn', message, ...args); }
    debug(message, ...args) { this.log('debug', message, ...args); }
    
    clear() { this.logs = []; }
    getLogs() { return [...this.logs]; }
}

const logger = new TestLogger();

// Mock file system for testing
const mockFileSystem = {
    files: new Map(),
    
    writeFile(filePath, content) {
        // Normalize path for consistent storage
        const normalizedPath = filePath.replace(/\\/g, '/');
        this.files.set(normalizedPath, content);
        console.log(`DEBUG: Stored file at path: ${normalizedPath}`);
    },
    
    readFile(filePath) {
        // Normalize path for lookup
        const normalizedPath = filePath.replace(/\\/g, '/');
        console.log(`DEBUG: Looking for file at path: ${normalizedPath}`);
        console.log(`DEBUG: Available files:`, Array.from(this.files.keys()));
        
        if (!this.files.has(normalizedPath)) {
            throw new Error(`File not found: ${filePath}`);
        }
        return this.files.get(normalizedPath);
    },
    
    exists(filePath) {
        // Normalize path for lookup
        const normalizedPath = filePath.replace(/\\/g, '/');
        return this.files.has(normalizedPath);
    },
    
    clear() {
        this.files.clear();
    }
};

// ============================================================================
// CORE FUNCTIONS FROM USER DOCUMENTS (copied and adapted for testing)
// ============================================================================

/**
 * Create document sections for large documents
 */
function createDocumentSections(content) {
    const MAX_SECTION_SIZE = 100000; // 100k characters per section
    const PREVIEW_LENGTH = 200; // Characters for section preview
    
    if (content.length <= MAX_SECTION_SIZE) {
        // Small document - single section
        return {
            sectionInfo: [{
                sectionIndex: 0,
                startChar: 0,
                endChar: content.length,
                length: content.length,
                preview: content.substring(0, Math.min(PREVIEW_LENGTH, content.length)) + 
                        (content.length > PREVIEW_LENGTH ? '...' : '')
            }],
            totalSections: 1
        };
    }
    
    // Large document - create sections
    const sections = [];
    let currentStart = 0;
    let sectionIndex = 0;
    
    while (currentStart < content.length) {
        const proposedEnd = Math.min(currentStart + MAX_SECTION_SIZE, content.length);
        let actualEndChar = proposedEnd;
        
        // If this isn't the last section, try to find a natural break point
        if (proposedEnd < content.length) {
            // Look for natural break points within the last 1000 characters
            const searchStart = Math.max(currentStart, proposedEnd - 1000);
            const searchText = content.substring(searchStart, proposedEnd);
            
            // Look for paragraph breaks first
            const paragraphBreak = searchText.lastIndexOf('\n\n');
            if (paragraphBreak > 0) {
                actualEndChar = searchStart + paragraphBreak + 2;
            } else {
                // Look for sentence endings
                const sentenceBreaks = searchText.match(/[.!?]\s+/g);
                if (sentenceBreaks) {
                    const lastSentenceMatch = [...searchText.matchAll(/[.!?]\s+/g)];
                    if (lastSentenceMatch.length > 0) {
                        const lastMatch = lastSentenceMatch[lastSentenceMatch.length - 1];
                        actualEndChar = searchStart + lastMatch.index + lastMatch[0].length;
                    }
                }
            }
        }
        
        const sectionContent = content.substring(currentStart, actualEndChar);
        const preview = sectionContent.substring(0, PREVIEW_LENGTH).trim() + 
                        (sectionContent.length > PREVIEW_LENGTH ? '...' : '');
        
        sections.push({
            sectionIndex,
            startChar: currentStart,
            endChar: actualEndChar,
            length: actualEndChar - currentStart,
            preview
        });
        
        currentStart = actualEndChar;
        sectionIndex++;
    }
    
    return {
        sectionInfo: sections,
        totalSections: sections.length
    };
}

/**
 * Get specific section content from a document
 */
function getDocumentSection(content, sectionIndex) {
    const sections = createDocumentSections(content);
    
    if (sectionIndex < 0 || sectionIndex >= sections.totalSections) {
        return {
            sectionContent: '',
            sectionInfo: {
                sectionIndex: -1,
                startChar: -1,
                endChar: -1,
                length: 0,
                totalLength: content.length
            },
            error: `Invalid section index ${sectionIndex}. Document has ${sections.totalSections} sections (0-${sections.totalSections - 1}).`
        };
    }
    
    const section = sections.sectionInfo[sectionIndex];
    const sectionContent = content.substring(section.startChar, section.endChar);
    
    return {
        sectionContent,
        sectionInfo: {
            sectionIndex: section.sectionIndex,
            startChar: section.startChar,
            endChar: section.endChar,
            length: section.length,
            totalLength: content.length
        }
    };
}

/**
 * Mock PDF parser
 */
function mockPdfParse(buffer) {
    // Simulate PDF content extraction
    const content = buffer.toString('utf8').replace(/[^\x20-\x7E\n\r\t]/g, ' ');
    return { text: `PDF CONTENT: ${content}` };
}

/**
 * Mock Excel parser
 */
function mockExcelParse(filePath) {
    const content = mockFileSystem.readFile(filePath);
    return `EXCEL CONTENT: Sheet 1\nRow 1: ${content.substring(0, 100)}...\nRow 2: Additional data...`;
}

/**
 * Read raw document content (adapted for testing)
 */
async function readRawDocumentContent(document, sectionIndex) {
    try {
        const filePath = path.join('/uploads', document.fileReference);
        
        // Check if file exists in mock system
        if (!mockFileSystem.exists(filePath)) {
            return {
                content: '',
                method: 'error',
                error: `File not found: ${document.fileReference}`
            };
        }

        const fileExtension = path.extname(filePath).toLowerCase();
        let content = '';
        let method = 'raw';

        // Extract content based on file type
        if (fileExtension === '.pdf') {
            try {
                const buffer = Buffer.from(mockFileSystem.readFile(filePath));
                const pdfData = mockPdfParse(buffer);
                content = pdfData.text;
                method = 'pdf_extraction';
            } catch (pdfError) {
                content = `[PDF content extraction failed: ${pdfError.message}]`;
                method = 'pdf_error';
            }
        } else if (['.xlsx', '.xls'].includes(fileExtension)) {
            try {
                content = mockExcelParse(filePath);
                method = 'excel_extraction';
            } catch (excelError) {
                content = `[Excel content extraction failed: ${excelError.message}]`;
                method = 'excel_error';
            }
        } else if (['.docx', '.doc'].includes(fileExtension)) {
            try {
                const buffer = mockFileSystem.readFile(filePath);
                content = buffer;
                method = 'word_raw';
            } catch (wordError) {
                content = `[Word document content extraction not available: ${wordError.message}]`;
                method = 'word_error';
            }
        } else {
            try {
                content = mockFileSystem.readFile(filePath);
                method = 'text_file';
            } catch (textError) {
                content = `[Text extraction failed: ${textError.message}]`;
                method = 'text_error';
            }
        }

        // Handle section-specific retrieval for large documents
        const sections = createDocumentSections(content);
        
        if (sectionIndex !== undefined) {
            const sectionResult = getDocumentSection(content, sectionIndex);
            if (sectionResult.error) {
                return {
                    content: '',
                    method: 'error',
                    error: sectionResult.error,
                    sections: sections.sectionInfo,
                    totalSections: sections.totalSections,
                    isLargeDocument: sections.totalSections > 1
                };
            }
            
            return {
                content: sectionResult.sectionContent,
                method: method + '_section',
                sections: sections.sectionInfo,
                totalSections: sections.totalSections,
                isLargeDocument: sections.totalSections > 1,
                currentSection: sectionIndex
            };
        }
        
        // For large documents without specific section, return section overview
        if (sections.totalSections > 1) {
            const overview = `Document Overview (${sections.totalSections} sections, ${content.length} total characters)
            
Available Sections:
${sections.sectionInfo.map(s => 
    `Section ${s.sectionIndex}: ${s.length} characters
    Preview: ${s.preview}`
).join('\n\n')}

[Use sectionIndex parameter to retrieve specific sections]`;
            
            return {
                content: overview,
                method: method + '_overview',
                sections: sections.sectionInfo,
                totalSections: sections.totalSections,
                isLargeDocument: true
            };
        }
        
        // Small document - return full content
        return { 
            content, 
            method,
            sections: sections.sectionInfo,
            totalSections: sections.totalSections,
            isLargeDocument: false
        };

    } catch (error) {
        return {
            content: '',
            method: 'error',
            error: `Raw document reading failed: ${error.message}`
        };
    }
}

/**
 * Simulate the main handler (simplified for testing)
 */
async function handleUserDocuments(params, userId) {
    if (!userId) {
        return JSON.stringify({
            success: false,
            error: 'Authentication required',
        });
    }

    try {
        if (params.operation === 'get_content') {
            return await simulateGetDocumentContent(params, userId);
        }
        
        return JSON.stringify({
            success: false,
            error: 'Operation not implemented in test',
        });

    } catch (error) {
        return JSON.stringify({
            success: false,
            error: 'Operation failed',
            message: error.message,
        });
    }
}

async function simulateGetDocumentContent(params, userId) {
    // Mock document
    const mockDocument = {
        id: params.documentId,
        name: 'Test Document.pdf',
        fileReference: 'test-document.pdf',
        documentType: 'contract',
        size: 150000,
        mimetype: 'application/pdf'
    };

    let documentContent = '';
    let contentSource = '';
    let sectionInfo = undefined;

    // Simulate different retrieval modes
    if (params.retrievalMode === 'raw_full' || params.retrievalMode === 'raw_sections') {
        const rawResult = await readRawDocumentContent(mockDocument, params.sectionIndex);
        
        if (rawResult.content && rawResult.content.trim() && !rawResult.error) {
            documentContent = rawResult.content;
            contentSource = `raw_${rawResult.method}`;
            sectionInfo = {
                sections: rawResult.sections,
                totalSections: rawResult.totalSections,
                isLargeDocument: rawResult.isLargeDocument,
                currentSection: rawResult.currentSection
            };
        } else {
            return JSON.stringify({
                success: false,
                error: 'Content not available',
                message: rawResult.error || 'Raw document content could not be accessed.'
            });
        }
    } else {
        // Auto mode simulation - try to read raw content
        const rawResult = await readRawDocumentContent(mockDocument, params.sectionIndex);
        
        if (rawResult.content && rawResult.content.trim() && !rawResult.error) {
            documentContent = rawResult.content;
            contentSource = `raw_${rawResult.method}`;
            sectionInfo = {
                sections: rawResult.sections,
                totalSections: rawResult.totalSections,
                isLargeDocument: rawResult.isLargeDocument,
                currentSection: rawResult.currentSection
            };
        } else {
            return JSON.stringify({
                success: false,
                error: 'Content not available',
                message: rawResult.error || 'Document content could not be accessed.'
            });
        }
    }

    // Build result
    const result = {
        documentId: mockDocument.id,
        name: mockDocument.name,
        documentType: mockDocument.documentType,
        content: {
            text: documentContent,
            format: params.contentFormat || 'structured',
            tokenCount: Math.ceil(documentContent.length / 4),
            characterCount: documentContent.length
        },
        sectionInfo: sectionInfo,
        metadata: {
            documentId: mockDocument.id,
            name: mockDocument.name,
            documentType: mockDocument.documentType,
            size: mockDocument.size,
            mimetype: mockDocument.mimetype,
            contentInfo: {
                contentSource: contentSource,
                retrievalMode: params.retrievalMode || 'auto',
                ...(sectionInfo && { 
                    totalSections: sectionInfo.totalSections,
                    isLargeDocument: sectionInfo.isLargeDocument 
                })
            }
        }
    };

    return JSON.stringify({
        success: true,
        result,
        requestId: `TEST-${Date.now()}`
    });
}

// ============================================================================
// TEST SUITE
// ============================================================================

class TestRunner {
    constructor() {
        this.passed = 0;
        this.failed = 0;
        this.total = 0;
        this.results = [];
    }

    async runTest(name, testFn) {
        this.total++;
        const startTime = Date.now();
        
        try {
            logger.info(`Running test: ${name}`);
            await testFn();
            const duration = Date.now() - startTime;
            logger.info(`✅ PASSED: ${name} (${duration}ms)`);
            this.passed++;
            this.results.push({ name, status: 'PASSED', duration, error: null });
        } catch (error) {
            const duration = Date.now() - startTime;
            logger.error(`❌ FAILED: ${name} (${duration}ms)`, error.message);
            this.failed++;
            this.results.push({ name, status: 'FAILED', duration, error: error.message });
        }
    }

    assert(condition, message) {
        if (!condition) {
            throw new Error(message || 'Assertion failed');
        }
    }

    assertEqual(actual, expected, message) {
        if (actual !== expected) {
            throw new Error(message || `Expected ${expected}, got ${actual}`);
        }
    }

    assertTrue(condition, message) {
        this.assert(condition === true, message || 'Expected true');
    }

    assertFalse(condition, message) {
        this.assert(condition === false, message || 'Expected false');
    }
    
    assertUndefined(value, message) {
        if (value !== undefined) {
            console.log(`DEBUG: Expected undefined but got:`, JSON.stringify(value, null, 2));
        }
        this.assert(value === undefined, message || `Expected undefined, got ${JSON.stringify(value)}`);
    }
    
    assertNotUndefined(value, message) {
        this.assert(value !== undefined, message || 'Expected value to not be undefined');
    }

    assertContains(haystack, needle, message) {
        if (typeof haystack === 'string') {
            this.assert(haystack.includes(needle), message || `Expected "${haystack}" to contain "${needle}"`);
        } else if (Array.isArray(haystack)) {
            this.assert(haystack.includes(needle), message || `Expected array to contain ${needle}`);
        } else {
            throw new Error('assertContains requires string or array');
        }
    }

    assertGreaterThan(actual, expected, message) {
        this.assert(actual > expected, message || `Expected ${actual} to be greater than ${expected}`);
    }

    printSummary() {
        console.log('\n' + '='.repeat(80));
        console.log('TEST SUMMARY');
        console.log('='.repeat(80));
        console.log(`Total tests: ${this.total}`);
        console.log(`Passed: ${this.passed} ✅`);
        console.log(`Failed: ${this.failed} ❌`);
        console.log(`Success rate: ${((this.passed / this.total) * 100).toFixed(1)}%`);
        
        if (this.failed > 0) {
            console.log('\nFAILED TESTS:');
            this.results.filter(r => r.status === 'FAILED').forEach(result => {
                console.log(`  ❌ ${result.name}: ${result.error}`);
            });
        }
        
        console.log('='.repeat(80));
        return this.failed === 0;
    }
}

// ============================================================================
// ACTUAL TESTS
// ============================================================================

async function runAllTests() {
    const runner = new TestRunner();
    
    // Test 1: Document Sectioning - Small Document
    await runner.runTest('Document Sectioning - Small Document', async () => {
        const smallContent = 'This is a small document with less than 100k characters.';
        const result = createDocumentSections(smallContent);
        
        runner.assertEqual(result.totalSections, 1, 'Should have 1 section');
        runner.assertEqual(result.sectionInfo.length, 1, 'Should have 1 section info');
        runner.assertEqual(result.sectionInfo[0].sectionIndex, 0, 'First section should be index 0');
        runner.assertEqual(result.sectionInfo[0].startChar, 0, 'Should start at character 0');
        runner.assertEqual(result.sectionInfo[0].endChar, smallContent.length, 'Should end at content length');
        runner.assertEqual(result.sectionInfo[0].length, smallContent.length, 'Length should match content length');
        runner.assertContains(result.sectionInfo[0].preview, 'This is a small document', 'Preview should contain beginning');
    });

    // Test 2: Document Sectioning - Large Document
    await runner.runTest('Document Sectioning - Large Document', async () => {
        // Create content larger than 100k characters
        const largeContent = 'A'.repeat(150000) + '\n\nThis is a paragraph break.\n\n' + 'B'.repeat(100000);
        const result = createDocumentSections(largeContent);
        
        runner.assertGreaterThan(result.totalSections, 1, 'Should have multiple sections');
        runner.assertEqual(result.sectionInfo.length, result.totalSections, 'Section info length should match total sections');
        
        // Check section continuity
        for (let i = 0; i < result.sectionInfo.length - 1; i++) {
            const currentSection = result.sectionInfo[i];
            const nextSection = result.sectionInfo[i + 1];
            runner.assertEqual(currentSection.endChar, nextSection.startChar, `Section ${i} should end where section ${i + 1} starts`);
        }
        
        // Check last section ends at content length
        const lastSection = result.sectionInfo[result.sectionInfo.length - 1];
        runner.assertEqual(lastSection.endChar, largeContent.length, 'Last section should end at content length');
    });

    // Test 3: Document Sectioning - Paragraph Break Detection
    await runner.runTest('Document Sectioning - Paragraph Break Detection', async () => {
        // Create content that should break at paragraph
        const content = 'A'.repeat(99000) + '\n\nThis is a natural paragraph break.\n\n' + 'B'.repeat(50000);
        const result = createDocumentSections(content);
        
        runner.assertGreaterThan(result.totalSections, 1, 'Should have multiple sections');
        
        // Find the section that should end at the paragraph break
        const firstSection = result.sectionInfo[0];
        const contentAtBreak = content.substring(firstSection.endChar - 10, firstSection.endChar + 10);
        runner.assertContains(contentAtBreak, '\n\n', 'Section should break at paragraph boundary');
    });

    // Test 4: Get Document Section - Valid Index
    await runner.runTest('Get Document Section - Valid Index', async () => {
        const largeContent = 'Section 0 content. ' + 'A'.repeat(100000) + '\n\nSection 1 content. ' + 'B'.repeat(100000);
        const result = getDocumentSection(largeContent, 0);
        
        runner.assertUndefined(result.error, 'Should not have error');
        runner.assertEqual(result.sectionInfo.sectionIndex, 0, 'Should be section 0');
        runner.assertGreaterThan(result.sectionContent.length, 0, 'Should have content');
        runner.assertContains(result.sectionContent, 'Section 0 content', 'Should contain section 0 content');
        runner.assertEqual(result.sectionInfo.startChar, 0, 'Should start at 0');
    });

    // Test 5: Get Document Section - Invalid Index
    await runner.runTest('Get Document Section - Invalid Index', async () => {
        const smallContent = 'Small document content.';
        const result = getDocumentSection(smallContent, 5); // Invalid index
        
        runner.assertTrue(result.error !== undefined, 'Should have error');
        runner.assertContains(result.error, 'Invalid section index', 'Error should mention invalid index');
        runner.assertEqual(result.sectionContent, '', 'Should have empty content');
        runner.assertEqual(result.sectionInfo.sectionIndex, -1, 'Should have -1 index');
    });

    // Test 6: Raw Document Content Reading - PDF
    await runner.runTest('Raw Document Content Reading - PDF', async () => {
        // Setup mock PDF file
        const pdfContent = 'This is mock PDF content for testing.';
        mockFileSystem.writeFile('/uploads/test.pdf', pdfContent);
        
        const mockDocument = {
            fileReference: 'test.pdf'
        };
        
        const result = await readRawDocumentContent(mockDocument);
        
        runner.assertUndefined(result.error, 'Should not have error');
        runner.assertContains(result.content, 'PDF CONTENT:', 'Should contain PDF prefix');
        runner.assertEqual(result.method, 'pdf_extraction', 'Should use PDF extraction method');
        runner.assertNotUndefined(result.sections, 'Should have sections info');
        runner.assertNotUndefined(result.totalSections, 'Should have total sections');
    });

    // Test 7: Raw Document Content Reading - Excel
    await runner.runTest('Raw Document Content Reading - Excel', async () => {
        // Setup mock Excel file
        const excelContent = 'Column1\tColumn2\tColumn3\nValue1\tValue2\tValue3';
        mockFileSystem.writeFile('/uploads/test.xlsx', excelContent);
        
        const mockDocument = {
            fileReference: 'test.xlsx'
        };
        
        const result = await readRawDocumentContent(mockDocument);
        
        runner.assertUndefined(result.error, 'Should not have error');
        runner.assertContains(result.content, 'EXCEL CONTENT:', 'Should contain Excel prefix');
        runner.assertEqual(result.method, 'excel_extraction', 'Should use Excel extraction method');
    });

    // Test 8: Raw Document Content Reading - Text File
    await runner.runTest('Raw Document Content Reading - Text File', async () => {
        // Setup mock text file
        const textContent = 'This is plain text content for testing.';
        mockFileSystem.writeFile('/uploads/test.txt', textContent);
        
        const mockDocument = {
            fileReference: 'test.txt'
        };
        
        const result = await readRawDocumentContent(mockDocument);
        
        runner.assertUndefined(result.error, 'Should not have error');
        runner.assertEqual(result.content, textContent, 'Should return original text content');
        runner.assertEqual(result.method, 'text_file', 'Should use text file method');
    });

    // Test 9: Raw Document Content Reading - File Not Found
    await runner.runTest('Raw Document Content Reading - File Not Found', async () => {
        const mockDocument = {
            fileReference: 'nonexistent.pdf'
        };
        
        const result = await readRawDocumentContent(mockDocument);
        
        runner.assertTrue(result.error !== undefined, 'Should have error');
        runner.assertContains(result.error, 'File not found', 'Error should mention file not found');
        runner.assertEqual(result.method, 'error', 'Method should be error');
        runner.assertEqual(result.content, '', 'Content should be empty');
    });

    // Test 10: Raw Document Content Reading - Section-Specific
    await runner.runTest('Raw Document Content Reading - Section-Specific', async () => {
        // Setup large document
        const largeContent = 'Section 0: ' + 'A'.repeat(100000) + '\n\nSection 1: ' + 'B'.repeat(100000);
        mockFileSystem.writeFile('/uploads/large.txt', largeContent);
        
        const mockDocument = {
            fileReference: 'large.txt'
        };
        
        const result = await readRawDocumentContent(mockDocument, 0); // Request section 0
        
        runner.assertUndefined(result.error, 'Should not have error');
        runner.assertEqual(result.currentSection, 0, 'Should be section 0');
        runner.assertTrue(result.isLargeDocument, 'Should be marked as large document');
        runner.assertContains(result.content, 'Section 0:', 'Should contain section 0 content');
        runner.assertContains(result.method, '_section', 'Method should indicate section extraction');
    });

    // Test 11: Handle User Documents - Authentication Required
    await runner.runTest('Handle User Documents - Authentication Required', async () => {
        const params = {
            operation: 'get_content',
            documentId: 'test-doc'
        };
        
        const result = await handleUserDocuments(params, ''); // Empty userId
        const parsed = JSON.parse(result);
        
        runner.assertFalse(parsed.success, 'Should fail');
        runner.assertEqual(parsed.error, 'Authentication required', 'Should require authentication');
    });

    // Test 12: Handle User Documents - Content Retrieval Success
    await runner.runTest('Handle User Documents - Content Retrieval Success', async () => {
        // Setup test document
        const documentContent = 'This is test document content for user documents handler.';
        mockFileSystem.writeFile('/uploads/test-document.pdf', documentContent);
        
        const params = {
            operation: 'get_content',
            documentId: 'test-doc-123',
            retrievalMode: 'raw_full',
            contentFormat: 'raw'
        };
        
        const result = await handleUserDocuments(params, 'user-123');
        const parsed = JSON.parse(result);
        
        runner.assertTrue(parsed.success, 'Should succeed');
        runner.assertEqual(parsed.result.documentId, 'test-doc-123', 'Should return correct document ID');
        runner.assertContains(parsed.result.content.text, 'PDF CONTENT:', 'Should contain processed content');
        runner.assertTrue(parsed.result.metadata !== undefined, 'Should have metadata');
        runner.assertContains(parsed.result.metadata.contentInfo.contentSource, 'raw_', 'Should indicate raw content source');
    });

    // Test 13: Handle User Documents - Section Retrieval
    await runner.runTest('Handle User Documents - Section Retrieval', async () => {
        // Setup large test document
        const largeContent = 'Section 0 content. ' + 'A'.repeat(150000) + '\n\nSection 1 content.';
        mockFileSystem.writeFile('/uploads/test-document.pdf', largeContent);
        
        const params = {
            operation: 'get_content',
            documentId: 'test-doc-sections',
            retrievalMode: 'raw_sections',
            sectionIndex: 0
        };
        
        const result = await handleUserDocuments(params, 'user-123');
        const parsed = JSON.parse(result);
        
        runner.assertTrue(parsed.success, 'Should succeed');
        runner.assertTrue(parsed.result.sectionInfo !== undefined, 'Should have section info');
        runner.assertTrue(parsed.result.sectionInfo.isLargeDocument, 'Should be marked as large document');
        runner.assertEqual(parsed.result.sectionInfo.currentSection, 0, 'Should be section 0');
        runner.assertGreaterThan(parsed.result.sectionInfo.totalSections, 1, 'Should have multiple sections');
    });

    // Test 14: Handle User Documents - Invalid Operation
    await runner.runTest('Handle User Documents - Invalid Operation', async () => {
        const params = {
            operation: 'invalid_operation',
            documentId: 'test-doc'
        };
        
        const result = await handleUserDocuments(params, 'user-123');
        const parsed = JSON.parse(result);
        
        runner.assertFalse(parsed.success, 'Should fail');
        runner.assertEqual(parsed.error, 'Operation not implemented in test', 'Should indicate invalid operation');
    });

    // Test 15: Comprehensive Integration Test
    await runner.runTest('Comprehensive Integration Test', async () => {
        // Create a realistic document with multiple sections
        const documentContent = `
REAL ESTATE PURCHASE AGREEMENT

SECTION 1: PROPERTY INFORMATION
Property Address: 123 Main Street, Austin, TX 78701
Legal Description: Lot 15, Block 3, Sunset Addition
${'A'.repeat(50000)}

SECTION 2: PURCHASE TERMS
Purchase Price: $450,000
Earnest Money: $5,000
Closing Date: January 15, 2025
${'B'.repeat(60000)}

SECTION 3: CONTINGENCIES
Financing Contingency: 30 days
Inspection Contingency: 10 days
Appraisal Contingency: 21 days
${'C'.repeat(40000)}

SECTION 4: CLOSING DETAILS
Title Company: Austin Title & Escrow
Closing Agent: Jane Smith
Special Conditions: None
${'D'.repeat(30000)}
        `.trim();

        mockFileSystem.writeFile('/uploads/comprehensive-test.pdf', documentContent);

        // Test 1: Get document overview (no section specified)
        const overviewParams = {
            operation: 'get_content',
            documentId: 'comprehensive-doc',
            retrievalMode: 'raw_full'
        };

        const overviewResult = await handleUserDocuments(overviewParams, 'user-123');
        const overviewParsed = JSON.parse(overviewResult);

        runner.assertTrue(overviewParsed.success, 'Overview should succeed');
        runner.assertTrue(overviewParsed.result.sectionInfo.isLargeDocument, 'Should be large document');
        runner.assertGreaterThan(overviewParsed.result.sectionInfo.totalSections, 1, 'Should have multiple sections');
        runner.assertContains(overviewParsed.result.content.text, 'Document Overview', 'Should show overview');

        // Test 2: Get specific section
        const sectionParams = {
            operation: 'get_content',
            documentId: 'comprehensive-doc',
            retrievalMode: 'raw_sections',
            sectionIndex: 0
        };

        const sectionResult = await handleUserDocuments(sectionParams, 'user-123');
        const sectionParsed = JSON.parse(sectionResult);

        runner.assertTrue(sectionParsed.success, 'Section retrieval should succeed');
        runner.assertEqual(sectionParsed.result.sectionInfo.currentSection, 0, 'Should be section 0');
        runner.assertContains(sectionParsed.result.content.text, 'PROPERTY INFORMATION', 'Should contain section 0 content');

        // Test 3: Try invalid section
        const invalidSectionParams = {
            operation: 'get_content',
            documentId: 'comprehensive-doc',
            retrievalMode: 'raw_sections',
            sectionIndex: 999
        };

        const invalidResult = await handleUserDocuments(invalidSectionParams, 'user-123');
        const invalidParsed = JSON.parse(invalidResult);

        runner.assertFalse(invalidParsed.success, 'Invalid section should fail');
        runner.assertContains(invalidParsed.message, 'Invalid section index', 'Should mention invalid section');
    });

    // Clear mock file system before finishing
    mockFileSystem.clear();

    return runner.printSummary();
}

// ============================================================================
// MAIN EXECUTION
// ============================================================================

async function main() {
    console.log('🚀 Starting User Documents Functionality Tests');
    console.log('='.repeat(80));
    
    const startTime = Date.now();
    const success = await runAllTests();
    const duration = Date.now() - startTime;
    
    console.log(`\n⏱️  Total execution time: ${duration}ms`);
    
    if (success) {
        console.log('🎉 All tests passed! User Documents functionality is working correctly.');
        process.exit(0);
    } else {
        console.log('💥 Some tests failed. Please review the failures above.');
        process.exit(1);
    }
}

// Handle unhandled errors
process.on('unhandledRejection', (reason, promise) => {
    console.error('Unhandled Rejection at:', promise, 'reason:', reason);
    process.exit(1);
});

process.on('uncaughtException', (error) => {
    console.error('Uncaught Exception:', error);
    process.exit(1);
});

// Run the tests
main().catch(error => {
    console.error('Fatal error:', error);
    process.exit(1);
});