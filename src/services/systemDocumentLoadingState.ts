// services/systemDocumentLoadingState.ts
// Manages the state of system document loading (NOT RAG processing)

import logger from '../lib/logger';

export interface SystemDocumentLoadingStatus {
    isLoading: boolean;
    startTime: number;
    completedTime?: number;
    totalDocuments?: number;
    loadedDocuments: number;
    errors: string[];
}

/**
 * ENTERPRISE SYSTEM DOCUMENT LOADING STATE MANAGER
 * 
 * Tracks the initial loading of system documents from GCS (discovery phase)
 * This is SEPARATE from RAG processing - this is about finding and cataloging documents
 */
class SystemDocumentLoadingStateManager {
    private status: SystemDocumentLoadingStatus = {
        isLoading: false,
        startTime: 0,
        loadedDocuments: 0,
        errors: []
    };

    /**
     * Mark system document loading as started
     */
    startLoading(): void {
        this.status = {
            isLoading: true,
            startTime: Date.now(),
            loadedDocuments: 0,
            errors: []
        };
        
        logger.info('🔄 System document loading started');
    }

    /**
     * Update loading progress
     */
    updateProgress(loadedCount: number, totalCount?: number): void {
        this.status.loadedDocuments = loadedCount;
        if (totalCount !== undefined) {
            this.status.totalDocuments = totalCount;
        }
        
        const progress = this.status.totalDocuments 
            ? `${loadedCount}/${this.status.totalDocuments}`
            : `${loadedCount}`;
            
        logger.info(`📊 System document loading progress: ${progress}`);
    }

    /**
     * Add loading error
     */
    addError(error: string): void {
        this.status.errors.push(error);
        logger.error(`❌ System document loading error: ${error}`);
    }

    /**
     * Mark system document loading as completed
     */
    markCompleted(): void {
        this.status.isLoading = false;
        this.status.completedTime = Date.now();
        
        const duration = this.getLoadingDurationMs();
        const durationSec = Math.round(duration / 1000);
        
        logger.info(`✅ System document loading completed in ${durationSec}s (${this.status.loadedDocuments} documents)`);
    }

    /**
     * Check if system documents are currently loading
     */
    isSystemDocumentsLoading(): boolean {
        return this.status.isLoading;
    }

    /**
     * Get current loading status
     */
    getStatus(): SystemDocumentLoadingStatus {
        return { ...this.status };
    }

    /**
     * Get loading duration in milliseconds
     */
    getLoadingDurationMs(): number {
        if (!this.status.startTime) return 0;
        
        const endTime = this.status.completedTime || Date.now();
        return endTime - this.status.startTime;
    }

    /**
     * Get estimated time remaining (rough estimate based on current progress)
     */
    getEstimatedTimeRemainingMs(): number | null {
        if (!this.status.isLoading || !this.status.totalDocuments) return null;
        if (this.status.loadedDocuments === 0) return null;
        
        const elapsed = this.getLoadingDurationMs();
        const rate = elapsed / this.status.loadedDocuments;
        const remaining = this.status.totalDocuments - this.status.loadedDocuments;
        
        return remaining * rate;
    }

    /**
     * Get user-friendly error message for Real Estate Tools
     */
    getMaintenanceMessage(): string {
        const durationMin = Math.ceil(this.getLoadingDurationMs() / 60000);
        const estimatedMin = this.getEstimatedTimeRemainingMs();
        
        let message = `System documents are currently under maintenance. Started ${durationMin} minutes ago.`;
        
        if (estimatedMin) {
            const remainingMin = Math.ceil(estimatedMin / 60000);
            message += ` Estimated completion in ${remainingMin} minutes.`;
        } else {
            message += ' Please wait around 30 minutes and try again.';
        }
        
        return message;
    }

    /**
     * Check if loading has been going on too long (over 45 minutes)
     */
    isLoadingStuck(): boolean {
        if (!this.status.isLoading) return false;
        
        const duration = this.getLoadingDurationMs();
        return duration > 45 * 60 * 1000; // 45 minutes
    }

    /**
     * Reset state (for testing or error recovery)
     */
    reset(): void {
        this.status = {
            isLoading: false,
            startTime: 0,
            loadedDocuments: 0,
            errors: []
        };
        
        logger.info('🔄 System document loading state reset');
    }
}

// Create singleton instance
const systemDocumentLoadingState = new SystemDocumentLoadingStateManager();

export default systemDocumentLoadingState;