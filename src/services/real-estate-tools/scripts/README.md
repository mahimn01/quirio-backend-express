# Lightning-Fast Real Estate Tools - Data Initialization Scripts

This directory contains scripts for initializing the Lightning-Fast Real Estate Tools system by processing existing system documents and populating the specialized indexes.

## Overview

The data initialization process transforms raw system documents into optimized lookup structures for four core real estate tools:

1. **TREC Form Lookup Tool** - Fast form number and description lookups
2. **Compliance Checker Tool** - Regulatory compliance verification  
3. **Legal Requirement Tool** - Legal obligation and penalty information
4. **Property Disclosure Tool** - Property-specific disclosure requirements

## Scripts

### `initializeData.ts`
Main initialization script that processes all system documents and builds the specialized indexes.

**Features:**
- Processes TREC/TXR forms, regulatory documents, legal requirements, and disclosure rules
- Populates SQLite database with optimized indexes
- Performs comprehensive data validation
- Provides detailed progress reporting and error handling
- Supports graceful shutdown and cleanup

### `cli.ts`
Command-line interface wrapper for easy script execution.

**Features:**
- User-friendly console output with progress indicators
- Proper error handling and exit codes
- Environment setup and validation

### `test-initialization.ts`
Test suite for validating the initialization process.

**Features:**
- Isolated test environment with temporary database
- Comprehensive test coverage of all initialization steps
- Detailed test reporting and validation

## Usage

### Running the Initialization

#### Option 1: Using npm script (recommended)
```bash
npm run init-real-estate-data
```

#### Option 2: Direct execution with ts-node
```bash
npx ts-node src/services/real-estate-tools/scripts/cli.ts
```

#### Option 3: Compiled JavaScript
```bash
npm run build
node dist/services/real-estate-tools/scripts/cli.js
```

### Testing the Initialization

Run the test suite to validate the initialization process:

```bash
npx ts-node src/services/real-estate-tools/scripts/test-initialization.ts
```

### Environment Variables

The initialization script respects the following environment variables:

- `SYSTEM_DOCUMENTS_DIR` - Path to system documents directory (default: `assets/system-documents`)
- `REAL_ESTATE_DB_PATH` - Path to SQLite database file (default: `data/real-estate-tools.db`)
- `NODE_ENV` - Environment mode (development/production)

## Process Flow

1. **Database Initialization**
   - Creates SQLite database and tables
   - Sets up indexes for optimal query performance
   - Clears existing data for clean initialization

2. **Document Loading**
   - Loads all system documents from the database
   - Filters documents by type and relevance
   - Extracts text content from various formats (PDF, HTML, text)

3. **Index Building**
   - **Form Indexes**: Extracts TREC/TXR form numbers, titles, purposes, and keywords
   - **Compliance Rules**: Parses federal and Texas regulatory requirements
   - **Legal Requirements**: Processes legal obligations, penalties, and compliance steps
   - **Disclosure Rules**: Builds property characteristic-based disclosure matrix

4. **Data Validation**
   - Validates required fields and data integrity
   - Performs cross-reference validation
   - Checks database health and consistency
   - Reports warnings and errors

5. **Results Reporting**
   - Provides detailed statistics on processed data
   - Reports validation results and any issues
   - Logs performance metrics and timing

## Output

The initialization script provides comprehensive output including:

```
Lightning-Fast Real Estate Tools - Data Initialization Complete
================================================================================
Status: SUCCESS
Processing Time: 45.23 seconds
Total Documents Processed: 127

Processed Indexes:
  - Form Indexes: 89
  - Compliance Rules: 156
  - Legal Requirements: 203
  - Disclosure Rules: 67

Validation Results:
  - Passed: 515
  - Failed: 0
  - Warnings: 12
================================================================================
```

## Error Handling

The script includes robust error handling:

- **Database Errors**: Connection issues, schema problems, constraint violations
- **Document Processing Errors**: Missing files, parsing failures, invalid content
- **Validation Errors**: Data integrity issues, missing required fields
- **System Errors**: Memory issues, file system problems, permission errors

All errors are logged with detailed context and the script provides appropriate exit codes for automation.

## Performance Considerations

- **Processing Time**: Typically 30-60 seconds depending on document count
- **Memory Usage**: Optimized for large document sets with garbage collection
- **Database Size**: Resulting database is typically 5-15MB
- **Concurrent Processing**: Uses controlled concurrency to prevent resource exhaustion

## Troubleshooting

### Common Issues

1. **No System Documents Found**
   - Verify `SYSTEM_DOCUMENTS_DIR` points to correct directory
   - Check that system documents are properly processed in the main system
   - Review document processing logs

2. **Database Connection Errors**
   - Ensure `data` directory exists and is writable
   - Check file permissions on database directory
   - Verify SQLite is properly installed

3. **Memory Issues**
   - Reduce concurrent processing if running on limited memory systems
   - Ensure adequate disk space for temporary files
   - Monitor system resources during processing

4. **Validation Warnings**
   - Review document content for missing or malformed data
   - Check that all required system documents are available
   - Verify document processing pipeline is working correctly

### Debug Mode

Enable debug logging by setting the log level:

```bash
LOG_LEVEL=debug npx ts-node src/services/real-estate-tools/scripts/cli.ts
```

## Integration

The initialization script is designed to integrate with:

- **System Document Service**: Loads documents from the existing system
- **Database Manager**: Uses the real estate tools database infrastructure
- **Document Processors**: Leverages existing document parsing components
- **Tool Handlers**: Populates data for the four core real estate tools

## Requirements Satisfied

This implementation satisfies the following requirements:

- **6.1**: Uses existing processed system documents as single source of truth
- **6.2**: Includes 2025 TREC form updates and changes
- **6.3**: Ensures regulatory information is traceable to source documents
- **6.4**: Uses document metadata to enhance result relevance and accuracy

## Next Steps

After successful initialization:

1. Verify the four real estate tools are working correctly
2. Test query performance meets sub-100ms targets
3. Monitor system performance under load
4. Set up automated re-initialization for document updates