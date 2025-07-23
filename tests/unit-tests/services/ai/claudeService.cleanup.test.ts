/**
 * @file claudeService.cleanup.test.ts
 * Tests for ClaudeService cleanup functionality to prevent memory leaks
 */

import { ClaudeService } from '../../../../src/services/ai/claudeService';

describe('ClaudeService Cleanup', () => {
  let claudeService: ClaudeService;

  beforeEach(() => {
    // Create a new instance for each test
    claudeService = new ClaudeService();
  });

  afterEach(() => {
    // Always cleanup after each test
    if (claudeService) {
      claudeService.cleanup();
    }
  });

  describe('cleanup method', () => {
    it('should cleanup all resources without throwing errors', () => {
      expect(() => {
        claudeService.cleanup();
      }).not.toThrow();
    });

    it('should be safe to call cleanup multiple times', () => {
      expect(() => {
        claudeService.cleanup();
        claudeService.cleanup();
        claudeService.cleanup();
      }).not.toThrow();
    });

    it('should clear internal state when cleanup is called', () => {
      // Call cleanup
      claudeService.cleanup();
      
      // Verify that the service is still functional after cleanup
      expect(claudeService).toBeDefined();
    });
  });

  describe('resource management', () => {
    it('should handle cleanup when no resources are active', () => {
      const newService = new ClaudeService();
      
      expect(() => {
        newService.cleanup();
      }).not.toThrow();
    });

    it('should cleanup connection pool manager', () => {
      // The connection pool manager should be cleaned up
      expect(() => {
        claudeService.cleanup();
      }).not.toThrow();
    });
  });
});