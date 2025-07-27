#!/usr/bin/env node

/**
 * Test script for the data initialization process
 * 
 * This script tests the data initialization without affecting production data
 * by using a separate test database and validating the process.
 */

// Set environment variables before any imports
if (!process.env.OPENAI_API_KEY) {
  process.env.OPENAI_API_KEY = 'sk-dummy-test-key-for-initialization-testing';
}

import * as path from 'path';
import * as fs from 'fs/promises';
import logger from '../../../lib/logger';
import { DataInitializer } from './initializeData';

interface TestResult {
  testName: string;
  passed: boolean;
  message: string;
  duration: number;
}

class InitializationTester {
  private testResults: TestResult[] = [];
  private originalDbPath: string | undefined;

  constructor() {
    // Store original database path
    this.originalDbPath = process.env.REAL_ESTATE_DB_PATH;
  }

  /**
   * Run all initialization tests
   */
  async runTests(): Promise<boolean> {
    logger.info('Starting Lightning-Fast Real Estate Tools initialization tests');
    
    try {
      // Set up test environment
      await this.setupTestEnvironment();
      
      // Run individual tests
      await this.testDatabaseInitialization();
      await this.testDocumentLoading();
      await this.testIndexBuilding();
      await this.testDataValidation();
      await this.testFullInitialization();
      
      // Clean up test environment
      await this.cleanupTestEnvironment();
      
      // Report results
      this.reportResults();
      
      return this.testResults.every(result => result.passed);
      
    } catch (error) {
      logger.error('Test execution failed:', error);
      await this.cleanupTestEnvironment();
      return false;
    }
  }

  /**
   * Set up test environment with temporary database
   */
  private async setupTestEnvironment(): Promise<void> {
    const testDbPath = path.join(process.cwd(), 'data', 'test-real-estate-tools.db');
    
    // Remove existing test database
    try {
      await fs.unlink(testDbPath);
    } catch (error) {
      // Ignore if file doesn't exist
    }
    
    // Set test database path
    process.env.REAL_ESTATE_DB_PATH = testDbPath;
    
    // Set dummy OpenAI key for testing if not already set
    if (!process.env.OPENAI_API_KEY) {
      process.env.OPENAI_API_KEY = 'sk-dummy-test-key-for-initialization-testing';
    }
    
    logger.info(`Test environment set up with database: ${testDbPath}`);
  }

  /**
   * Clean up test environment
   */
  private async cleanupTestEnvironment(): Promise<void> {
    // Restore original database path
    if (this.originalDbPath) {
      process.env.REAL_ESTATE_DB_PATH = this.originalDbPath;
    } else {
      delete process.env.REAL_ESTATE_DB_PATH;
    }
    
    // Remove test database
    const testDbPath = path.join(process.cwd(), 'data', 'test-real-estate-tools.db');
    try {
      await fs.unlink(testDbPath);
      logger.info('Test database cleaned up');
    } catch (error) {
      logger.warn('Could not clean up test database:', error);
    }
  }

  /**
   * Test database initialization
   */
  private async testDatabaseInitialization(): Promise<void> {
    const startTime = Date.now();
    
    try {
      const initializer = new DataInitializer();
      
      // This should not throw an error
      await initializer['initializeDatabase']();
      
      this.testResults.push({
        testName: 'Database Initialization',
        passed: true,
        message: 'Database initialized successfully',
        duration: Date.now() - startTime
      });
      
      await initializer.cleanup();
      
    } catch (error) {
      this.testResults.push({
        testName: 'Database Initialization',
        passed: false,
        message: `Database initialization failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        duration: Date.now() - startTime
      });
    }
  }

  /**
   * Test document loading
   */
  private async testDocumentLoading(): Promise<void> {
    const startTime = Date.now();
    
    try {
      const initializer = new DataInitializer();
      await initializer['initializeDatabase']();
      
      const documents = await initializer['loadSystemDocuments']();
      
      // Should not throw an error, documents array can be empty
      const passed = Array.isArray(documents);
      
      this.testResults.push({
        testName: 'Document Loading',
        passed,
        message: passed ? `Loaded ${documents.length} documents` : 'Document loading returned invalid result',
        duration: Date.now() - startTime
      });
      
      await initializer.cleanup();
      
    } catch (error) {
      this.testResults.push({
        testName: 'Document Loading',
        passed: false,
        message: `Document loading failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        duration: Date.now() - startTime
      });
    }
  }

  /**
   * Test index building process
   */
  private async testIndexBuilding(): Promise<void> {
    const startTime = Date.now();
    
    try {
      const initializer = new DataInitializer();
      await initializer['initializeDatabase']();
      
      const documents = await initializer['loadSystemDocuments']();
      const processedIndexes = await initializer['processDocuments'](documents);
      
      // Check that processedIndexes has the expected structure
      const hasValidStructure = (
        typeof processedIndexes === 'object' &&
        typeof processedIndexes.formIndexes === 'number' &&
        typeof processedIndexes.complianceRules === 'number' &&
        typeof processedIndexes.legalRequirements === 'number' &&
        typeof processedIndexes.disclosureRules === 'number'
      );
      
      this.testResults.push({
        testName: 'Index Building',
        passed: hasValidStructure,
        message: hasValidStructure 
          ? `Built indexes: ${JSON.stringify(processedIndexes)}`
          : 'Index building returned invalid structure',
        duration: Date.now() - startTime
      });
      
      await initializer.cleanup();
      
    } catch (error) {
      this.testResults.push({
        testName: 'Index Building',
        passed: false,
        message: `Index building failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        duration: Date.now() - startTime
      });
    }
  }

  /**
   * Test data validation
   */
  private async testDataValidation(): Promise<void> {
    const startTime = Date.now();
    
    try {
      const initializer = new DataInitializer();
      await initializer['initializeDatabase']();
      
      const documents = await initializer['loadSystemDocuments']();
      await initializer['processDocuments'](documents);
      const validationResults = await initializer['validateProcessedData']();
      
      // Check that validation results is an array
      const passed = Array.isArray(validationResults);
      
      this.testResults.push({
        testName: 'Data Validation',
        passed,
        message: passed 
          ? `Validation completed with ${validationResults.length} checks`
          : 'Data validation returned invalid result',
        duration: Date.now() - startTime
      });
      
      await initializer.cleanup();
      
    } catch (error) {
      this.testResults.push({
        testName: 'Data Validation',
        passed: false,
        message: `Data validation failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        duration: Date.now() - startTime
      });
    }
  }

  /**
   * Test full initialization process
   */
  private async testFullInitialization(): Promise<void> {
    const startTime = Date.now();
    
    try {
      const initializer = new DataInitializer();
      const result = await initializer.initialize();
      
      // Check that result has the expected structure
      const hasValidStructure = (
        typeof result === 'object' &&
        typeof result.success === 'boolean' &&
        typeof result.totalDocuments === 'number' &&
        typeof result.processedIndexes === 'object' &&
        typeof result.validationResults === 'object' &&
        typeof result.processingTime === 'number' &&
        Array.isArray(result.errors)
      );
      
      this.testResults.push({
        testName: 'Full Initialization',
        passed: hasValidStructure,
        message: hasValidStructure 
          ? `Full initialization completed: success=${result.success}, documents=${result.totalDocuments}`
          : 'Full initialization returned invalid result structure',
        duration: Date.now() - startTime
      });
      
      await initializer.cleanup();
      
    } catch (error) {
      this.testResults.push({
        testName: 'Full Initialization',
        passed: false,
        message: `Full initialization failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        duration: Date.now() - startTime
      });
    }
  }

  /**
   * Report test results
   */
  private reportResults(): void {
    const totalTests = this.testResults.length;
    const passedTests = this.testResults.filter(result => result.passed).length;
    const failedTests = totalTests - passedTests;
    
    logger.info('='.repeat(80));
    logger.info('Lightning-Fast Real Estate Tools - Initialization Test Results');
    logger.info('='.repeat(80));
    logger.info(`Total Tests: ${totalTests}`);
    logger.info(`Passed: ${passedTests}`);
    logger.info(`Failed: ${failedTests}`);
    logger.info('');
    
    this.testResults.forEach((result, index) => {
      const status = result.passed ? '✅ PASS' : '❌ FAIL';
      const duration = (result.duration / 1000).toFixed(2);
      logger.info(`${index + 1}. ${status} ${result.testName} (${duration}s)`);
      logger.info(`   ${result.message}`);
    });
    
    logger.info('='.repeat(80));
    
    if (failedTests === 0) {
      logger.info('🎉 All tests passed! The initialization script is ready for use.');
    } else {
      logger.error(`⚠️  ${failedTests} test(s) failed. Please review the errors above.`);
    }
  }
}

/**
 * Main test execution function
 */
async function main(): Promise<void> {
  const tester = new InitializationTester();
  
  try {
    const allTestsPassed = await tester.runTests();
    
    if (allTestsPassed) {
      logger.info('All initialization tests passed');
      process.exit(0);
    } else {
      logger.error('Some initialization tests failed');
      process.exit(1);
    }
  } catch (error) {
    logger.error('Test execution failed:', error);
    process.exit(1);
  }
}

// Export for external use
export { InitializationTester };

// Run if called directly
if (require.main === module) {
  main().catch(error => {
    console.error('Fatal test error:', error);
    process.exit(1);
  });
}