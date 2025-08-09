import logger from '../lib/logger';

interface ProcessingResult {
	processed: number;
	failed: number;
	total: number;
	duration: string;
	errors: string[];
	skippedExisting: number;
}

/**
 * DISABLED: Legacy System Documents Service 
 * 
 * This service has been completely replaced by the Enterprise Cloud System Document Service.
 * All methods now return empty results to prevent interference with the new cloud-based system.
 * Force rebuild timestamp: 2025-08-09T04:37:00Z
 */
class SystemDocumentsService {
	private documentsDirectory: string;
	private processedRecordsFile: string;
	private openai: any;

	constructor() {
		// DISABLED: Legacy system no longer in use - Enterprise cloud system is active
		logger.info('Legacy SystemDocumentsService constructor disabled - Enterprise cloud system is now active');
		
		// Initialize minimal properties to prevent errors if something still references this
		this.documentsDirectory = './disabled-legacy-system';
		this.processedRecordsFile = './disabled-legacy-system/.processed-files.json';
		
		// Don't initialize OpenAI or other services since this is deprecated
		this.openai = {} as any; // Placeholder to prevent null reference errors
	}

	/**
	 * Initialize system documents from the file system
	 */
	public async initializeSystemDocuments(): Promise<ProcessingResult> {
		// DISABLED: Legacy system no longer in use - Enterprise cloud system is active
		logger.info('Legacy SystemDocumentsService.initializeSystemDocuments() disabled - Enterprise cloud system is now active');
		
		return {
			processed: 0,
			failed: 0,
			total: 0,
			duration: '0ms',
			errors: [],
			skippedExisting: 0,
		};
	}

	// All other methods return empty/default values
	public async getSystemDocumentsStatistics(): Promise<any> {
		return { total: 0, processed: 0, failed: 0, healthStatus: { healthy: 0, unhealthy: 0 } };
	}

	public async validateDatabaseConsistency(): Promise<any> {
		return { isConsistent: true, issues: [], repairActions: [], statistics: {} };
	}

	public getProcessingStatus(): any {
		return { isProcessing: false, isShuttingDown: false, processedFilesCount: 0, hasLock: false };
	}

	public async addSystemDocumentFromFile(): Promise<any> {
		logger.warn('Legacy SystemDocumentsService.addSystemDocumentFromFile() called but disabled');
		return null;
	}
}

export default new SystemDocumentsService();