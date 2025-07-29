#!/usr/bin/env node

/**
 * Test script to verify form number extraction is working correctly
 */

// Simple regex-based test without dependencies
function testFormNumberExtraction() {
    console.log('Testing form number extraction...\n');

    // Test cases based on your actual file names
    const testCases = [
        'TXR 1401.pdf',
        'TXR 1402.pdf',
        'TXR1403.pdf',
        'TREC Form Changes Effective January 3, 2025/20-18 draft.pdf',
        '25-16 draft.pdf',
        'Form No. 9600-040.pdf',
        'List of All Forms.pdf'
    ];

    // Replicate the extraction logic
    function extractFormNumberFromFilename(filename: string): string | null {
        // Handle TXR forms like "TXR 1401.pdf", "TXR1401.pdf"
        const txrMatch = filename.match(/TXR\s*(\d{4})/i);
        if (txrMatch) {
            return txrMatch[1]; // Return just the number part
        }

        // Handle TREC forms like "TREC 20-18.pdf", "20-18 draft.pdf"
        const trecMatch = filename.match(/(?:TREC\s*)?(\d+-\d+)/i);
        if (trecMatch) {
            return trecMatch[1]; // Return just the number part
        }

        // Handle other form patterns
        const formMatch = filename.match(/Form\s*(?:No\.?\s*)?(\d+(?:-\d+)?)/i);
        if (formMatch) {
            return formMatch[1];
        }

        return null;
    }

    function extractFormNumberFlexible(filename: string): string | null {
        // Try to find any 4-digit number that could be a TXR form
        const fourDigitMatch = filename.match(/(\d{4})/);
        if (fourDigitMatch) {
            const number = fourDigitMatch[1];
            // Common TXR form number ranges
            if (number >= '1100' && number <= '1999') {
                return number;
            }
        }

        // Try to find dash-separated numbers for TREC forms
        const dashMatch = filename.match(/(\d{1,2}-\d{1,2})/);
        if (dashMatch) {
            return dashMatch[1];
        }

        // Look for "Form No" patterns
        const formNoMatch = filename.match(/Form\s*No\.?\s*(\d+(?:-\d+)?)/i);
        if (formNoMatch) {
            return formNoMatch[1];
        }

        return null;
    }

    for (const filename of testCases) {
        const result1 = extractFormNumberFromFilename(filename);
        const result2 = extractFormNumberFlexible(filename);

        console.log(`Filename: ${filename}`);
        console.log(`  Standard extraction: ${result1}`);
        console.log(`  Flexible extraction: ${result2}`);

        // Determine form type and create full form number
        if (result1) {
            const isTxrForm = filename.toLowerCase().includes('txr') || /^\d{4}$/.test(result1);
            const formPrefix = isTxrForm ? 'TXR' : 'TREC';
            const fullFormNumber = `${formPrefix} ${result1}`;
            console.log(`  Final form number: ${fullFormNumber}`);
        }
        console.log('');
    }
}

// Run the test
testFormNumberExtraction();