// services/ai/tools/standardErrorResponses.ts
// Standardized error response formats for all AI tools

import logger from '../../../lib/logger';
import { cachedStatusCheck, statusCheckCache, type CacheStats } from './statusCheckCache';

export interface StandardErrorResponse {
    success: false;
    error_type: 'SYSTEM_MAINTENANCE' | 'DOCUMENT_PROCESSING' | 'SERVICE_ERROR' | 'INVALID_INPUT';
    error: string;
    userFriendlyMessage: string;
    technicalDetails?: {
        toolType: string;
        operation?: string;
        systemStatus?: string;
        documentId?: string;
    };
    statusInfo?: {
        isLoading?: boolean;
        estimatedWaitTime?: number | null;
        canRetryLater?: boolean;
        message?: string;
        details?: any;
    };
    suggestions?: string[];
    retryGuidance?: {
        shouldRetry: boolean;
        retryAfterMs?: number;
        retryMessage?: string;
    };
}

/**
 * Create standardized system maintenance error response
 */
export function createSystemMaintenanceError(
    toolType: string,
    maintenanceMessage: string,
    operation?: string,
    estimatedWaitTime?: number | null
): StandardErrorResponse {
    // Enhanced logging for monitoring and debugging
    logger.warn(`[AI_TOOL_MAINTENANCE] ${toolType} unavailable during system maintenance`, {
        toolType,
        operation,
        estimatedWaitTimeMs: estimatedWaitTime,
        maintenanceMessage: maintenanceMessage.substring(0, 100), // Truncate for logging
        timestamp: new Date().toISOString(),
        errorCategory: 'SYSTEM_MAINTENANCE'
    });

    return {
        success: false,
        error_type: 'SYSTEM_MAINTENANCE',
        error: `${toolType} temporarily unavailable while system documents are loading. ${maintenanceMessage}`,
        userFriendlyMessage: `I'm currently updating the system knowledge base which affects ${toolType.toLowerCase()}. ${maintenanceMessage} Please try again in a few minutes.`,
        technicalDetails: {
            toolType,
            operation,
            systemStatus: 'loading'
        },
        statusInfo: {
            isLoading: true,
            estimatedWaitTime,
            canRetryLater: true,
            message: maintenanceMessage
        },
        suggestions: [
            'Wait for the system update to complete',
            'Try again in a few minutes',
            'Some basic operations may still work'
        ],
        retryGuidance: {
            shouldRetry: true,
            retryAfterMs: estimatedWaitTime || 60000,
            retryMessage: 'System updates typically complete within 30 minutes'
        }
    };
}

/**
 * Create standardized document processing error response
 */
export function createDocumentProcessingError(
    documentId: string,
    documentName: string,
    ragStatus: any,
    toolType: string = 'document access'
): StandardErrorResponse {
    // Enhanced logging for monitoring and debugging
    logger.warn(`[AI_TOOL_DOCUMENT_PROCESSING] Document processing issue in ${toolType}`, {
        documentId,
        documentName: documentName.substring(0, 50), // Truncate for logging
        ragStatus: ragStatus.status,
        ragMessage: ragStatus.message?.substring(0, 100), // Truncate for logging
        toolType,
        retryCount: ragStatus.details?.retryCount,
        timestamp: new Date().toISOString(),
        errorCategory: 'DOCUMENT_PROCESSING'
    });

    const suggestions: string[] = [];
    let retryGuidance: StandardErrorResponse['retryGuidance'];

    switch (ragStatus.status) {
        case 'in_queue':
            suggestions.push(
                'The document is currently being processed for AI access',
                'Please wait a few moments and try again',
                'You can still access basic document information'
            );
            retryGuidance = {
                shouldRetry: true,
                retryAfterMs: 30000,
                retryMessage: 'Document processing usually completes within a few minutes'
            };
            break;
        case 'error':
            suggestions.push(
                'Try re-uploading the document if the issue persists',
                'Contact support if this document should be accessible',
                'Check if the document format is supported'
            );
            retryGuidance = {
                shouldRetry: false,
                retryMessage: 'Document processing failed - manual intervention may be required'
            };
            break;
        case 'not_in_rag':
            suggestions.push(
                'Enable RAG processing for this document in the document settings',
                'Wait for the document to be processed after enabling RAG',
                'Try accessing other documents that have been processed'
            );
            retryGuidance = {
                shouldRetry: false,
                retryMessage: 'Document needs to be enabled for AI processing first'
            };
            break;
        default:
            suggestions.push('Please try again later or contact support if the issue persists');
            retryGuidance = {
                shouldRetry: true,
                retryAfterMs: 60000
            };
    }

    return {
        success: false,
        error_type: 'DOCUMENT_PROCESSING',
        error: `Document content access limited. ${ragStatus.message}`,
        userFriendlyMessage: `I'm having trouble accessing the full content of "${documentName}". ${ragStatus.message}`,
        technicalDetails: {
            toolType,
            documentId,
            systemStatus: ragStatus.status
        },
        statusInfo: {
            canRetryLater: ragStatus.status === 'in_queue' || ragStatus.status === 'not_in_rag',
            message: ragStatus.message,
            details: ragStatus.details
        },
        suggestions,
        retryGuidance
    };
}

/**
 * Create standardized service error response (for when status checkers fail)
 */
export function createServiceError(
    toolType: string,
    operation: string,
    originalError: any
): StandardErrorResponse {
    // Enhanced logging for monitoring and debugging
    logger.error(`[AI_TOOL_SERVICE_ERROR] Service error in ${toolType}`, {
        toolType,
        operation,
        errorMessage: originalError?.message?.substring(0, 100), // Truncate for logging
        errorName: originalError?.name,
        timestamp: new Date().toISOString(),
        errorCategory: 'SERVICE_ERROR'
    });

    return {
        success: false,
        error_type: 'SERVICE_ERROR',
        error: `${toolType} is temporarily experiencing issues. Please try again.`,
        userFriendlyMessage: `I'm having trouble with ${toolType.toLowerCase()} right now. Please try again in a moment.`,
        technicalDetails: {
            toolType,
            operation,
            systemStatus: 'error'
        },
        statusInfo: {
            canRetryLater: true,
            message: 'Service temporarily unavailable'
        },
        suggestions: [
            'Try again in a few moments',
            'If the issue persists, contact support',
            'Some other tools may still work normally'
        ],
        retryGuidance: {
            shouldRetry: true,
            retryAfterMs: 10000,
            retryMessage: 'Temporary service issues usually resolve quickly'
        }
    };
}

/**
 * Create standardized input validation error response
 */
export function createInputError(
    toolType: string,
    validationMessage: string
): StandardErrorResponse {
    // Enhanced logging for monitoring and debugging
    logger.warn(`[AI_TOOL_INPUT_ERROR] Input validation error in ${toolType}`, {
        toolType,
        validationMessage: validationMessage.substring(0, 100), // Truncate for logging
        timestamp: new Date().toISOString(),
        errorCategory: 'INVALID_INPUT'
    });

    return {
        success: false,
        error_type: 'INVALID_INPUT',
        error: validationMessage,
        userFriendlyMessage: `There's an issue with the request parameters. ${validationMessage}`,
        technicalDetails: {
            toolType,
            systemStatus: 'normal'
        },
        suggestions: [
            'Check the required parameters',
            'Ensure all values are properly formatted',
            'Refer to the tool documentation for correct usage'
        ],
        retryGuidance: {
            shouldRetry: false,
            retryMessage: 'Fix the input parameters before retrying'
        }
    };
}

/**
 * Safe wrapper for status checking operations with intelligent caching
 * Returns null if status check succeeds (no error), or StandardErrorResponse if there's an issue
 * 
 * PERFORMANCE OPTIMIZATION:
 * - Uses intelligent caching to reduce database queries
 * - Dynamic TTL based on status type (system loading: 10s, document status: 30s)
 * - Fail-safe behavior maintained - cache errors don't block tools
 */
export async function safeStatusCheck(
    toolType: string,
    operation: string,
    statusCheckFn: () => Promise<any>
): Promise<StandardErrorResponse | null> {
    const cacheKey = `${toolType}:${operation}:${Date.now() - (Date.now() % 5000)}`; // 5-second cache windows
    const startTime = Date.now();
    
    try {
        // Use cached status check with intelligent TTL
        const result = await cachedStatusCheck(cacheKey, statusCheckFn);
        const duration = Date.now() - startTime;
        
        // Log successful status checks for performance monitoring
        if (result) {
            logger.debug(`[AI_TOOL_STATUS_CHECK] Status check returned error for ${toolType}.${operation}`, {
                toolType,
                operation,
                hasError: true,
                duration,
                timestamp: new Date().toISOString(),
                cached: duration < 2 // Likely cached if very fast
            });
        } else {
            logger.debug(`[AI_TOOL_STATUS_CHECK] Status check passed for ${toolType}.${operation}`, {
                toolType,
                operation,
                hasError: false,
                duration,
                timestamp: new Date().toISOString(),
                cached: duration < 2 // Likely cached if very fast
            });
        }
        
        return result; // Returns null if no error, or error object if there's an issue
    } catch (error) {
        const duration = Date.now() - startTime;
        
        // Enhanced logging for status check failures
        logger.error(`[AI_TOOL_STATUS_CHECK_FAILURE] Status check failed for ${toolType}.${operation}`, {
            toolType,
            operation,
            errorMessage: error instanceof Error ? error.message : String(error),
            errorName: error instanceof Error ? error.name : 'Unknown',
            duration,
            timestamp: new Date().toISOString(),
            errorCategory: 'STATUS_CHECK_FAILURE'
        });
        
        // Return null to allow tool to continue despite status check failure
        // This is fail-safe behavior - if we can't check status, we don't block the tool
        return null;
    }
}

/**
 * Invalidate status check cache when system state changes
 * Call this when system loading state or document RAG status changes
 */
export function invalidateStatusCache(pattern: string): void {
    try {
        const deletedCount = statusCheckCache.invalidate(pattern);
        logger.info(`[AI_TOOL_CACHE_INVALIDATION] Cache invalidated`, {
            pattern,
            deletedCount,
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        logger.error(`[AI_TOOL_CACHE_INVALIDATION] Cache invalidation failed`, {
            pattern,
            error: error instanceof Error ? error.message : String(error)
        });
    }
}

/**
 * Get cache performance statistics
 */
export function getStatusCacheStats(): CacheStats {
    try {
        return statusCheckCache.getStats();
    } catch (error) {
        logger.error(`[AI_TOOL_CACHE_STATS] Error getting cache stats`, {
            error: error instanceof Error ? error.message : String(error)
        });
        return {
            totalRequests: 0,
            cacheHits: 0,
            cacheMisses: 0,
            hitRate: 0,
            entries: 0,
            memoryUsage: 0
        };
    }
}