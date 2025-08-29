/**
 * @file lightningFastRealEstateHandlers.ts
 * Handler functions for the lightning-fast real estate tools
 * Provides sub-100ms response times using pre-processed system documents
 */

import logger from '../../../lib/logger';
import systemDocumentLoadingState from '../../systemDocumentLoadingState';
import { createSystemMaintenanceError, safeStatusCheck } from './standardErrorResponses';
import {
	TrecFormLookupInput,
	TrecFormLookupOutput,
	ComplianceCheckerInput,
	ComplianceCheckerOutput,
	LegalRequirementInput,
	LegalRequirementOutput,
	PropertyDisclosureInput,
	PropertyDisclosureOutput,
} from '../../real-estate-tools/types';

// Import the actual tool implementations
import { TrecFormLookupTool } from '../../real-estate-tools/tools/TrecFormLookupTool';
import { ComplianceCheckerTool } from '../../real-estate-tools/tools/ComplianceCheckerTool';
import { LegalRequirementTool } from '../../real-estate-tools/tools/LegalRequirementTool';
import { PropertyDisclosureTool } from '../../real-estate-tools/tools/PropertyDisclosureTool';

// Import query processors
import { FormQueryProcessor } from '../../real-estate-tools/query-processing/FormQueryProcessor';
import { ComplianceQueryProcessor } from '../../real-estate-tools/query-processing/ComplianceQueryProcessor';
import { LegalQueryProcessor } from '../../real-estate-tools/query-processing/LegalQueryProcessor';
import { DisclosureQueryProcessor } from '../../real-estate-tools/query-processing/DisclosureQueryProcessor';

// Import database manager
import { databaseManager } from '../../real-estate-tools/database/DatabaseManager';

/**
 * Handler for TREC Form Lookup Tool
 * Provides sub-50ms form lookups with exact matching and related form suggestions
 */
export async function handleTrecFormLookupTool(
	toolCallId: string,
	input: TrecFormLookupInput,
): Promise<string> {
	const startTime = Date.now();

	// Retry guard: avoid repeating identical NO_RESULTS calls within a short window
	const staticRecentKey = '__recent_trec_calls__';
	const recent: Array<{ q: string; ts: number; outcome: 'NO_RESULTS'|'SUCCESS'|'ERROR' }>
		= (global as any)[staticRecentKey] || [];
	const now = Date.now();
	// prune entries older than 2 minutes
	while (recent.length && now - recent[0].ts > 120000) recent.shift();
	const normalizedQ = String(input?.query || '').trim().toLowerCase();
	const hadNoResults = recent.slice(-6).some(e => e.q === normalizedQ && e.outcome === 'NO_RESULTS');
	if (hadNoResults) {
		const guard: TrecFormLookupOutput = {
			success: false,
			forms: [],
			processingTime: 1,
			source: 'retry-guard',
			error: 'Previous attempt returned no results. Please refine your query before retrying.',
			errorType: 'NO_RESULTS',
			suggestions: [
				'Add form number or fewer words',
				'Remove prefixes like TREC/TXR/DOC',
				'Use webSearch as a fallback'
			],
		};
		return JSON.stringify(guard);
	}

	try {
		logger.info(`[TREC_FORM_LOOKUP:${toolCallId}] Processing query: "${input.query}"`);

		// Check if system documents are still loading (fail-safe)
		const statusError = await safeStatusCheck('TREC Form Lookup', 'system-documents-check', async () => {
			if (systemDocumentLoadingState.isSystemDocumentsLoading()) {
				const maintenanceMessage = systemDocumentLoadingState.getMaintenanceMessage();
				const estimatedWaitTime = systemDocumentLoadingState.getEstimatedTimeRemainingMs();
				return createSystemMaintenanceError('TREC Form Lookup Tool', maintenanceMessage, 'form lookup', estimatedWaitTime);
			}
			return null;
		});

		if (statusError) {
			logger.info(`[TREC_FORM_LOOKUP:${toolCallId}] System documents loading, returning standardized maintenance message`);
			return JSON.stringify(statusError);
		}

		// Initialize database if not already done
		await databaseManager.initialize();

		// Create query processor and tool
		const queryProcessor = new FormQueryProcessor();
		const tool = new TrecFormLookupTool(queryProcessor, databaseManager.formIndexDb);
		const result: TrecFormLookupOutput = await tool.lookup(input);

		const processingTime = Date.now() - startTime;
		result.processingTime = processingTime;

		logger.info(`[TREC_FORM_LOOKUP:${toolCallId}] Completed in ${processingTime}ms, found ${result.forms.length} forms, success: ${result.success}`);

		// Normalize: if success but zero forms, convert to NO_RESULTS for clarity to model
		if (result.success === true && Array.isArray(result.forms) && result.forms.length === 0) {
			const normalized: TrecFormLookupOutput = {
				success: false,
				forms: [],
				processingTime,
				source: String(result.source || 'handler-normalize'),
				error: result.error || 'No results found',
				errorType: 'NO_RESULTS',
				suggestions: result.suggestions || [
					'Try broader search terms',
					'Remove prefixes like TREC/TXR/DOC',
					'Use webSearch to find the official document',
				],
				similarForms: result.similarForms || [],
			};
			return JSON.stringify(normalized);
		}

		// Log if recovery was used
		if ('recoveryUsed' in result && result.recoveryUsed) {
			logger.warn(`[TREC_FORM_LOOKUP:${toolCallId}] Recovery mechanism used`);
		}

		// Track outcome for retry guard
		recent.push({ q: normalizedQ, ts: now, outcome: result.success && result.forms.length > 0 ? 'SUCCESS' : 'NO_RESULTS' });
		(global as any)[staticRecentKey] = recent;
		return JSON.stringify(result);
	} catch (error: any) {
		const processingTime = Date.now() - startTime;
		logger.error(`[TREC_FORM_LOOKUP:${toolCallId}] Unhandled error after ${processingTime}ms:`, error);

		// This should rarely happen now due to comprehensive error handling in the tool
		const errorResult: TrecFormLookupOutput = {
			success: false,
			forms: [],
			processingTime,
			source: 'handler-error',
			error: error.message || 'Unhandled error occurred during TREC form lookup',
		};

		// Track error outcome for retry guard
		recent.push({ q: normalizedQ, ts: now, outcome: 'ERROR' });
		(global as any)[staticRecentKey] = recent;
		return JSON.stringify(errorResult);
	}
}

/**
 * Handler for Compliance Checker Tool
 * Provides sub-100ms regulatory compliance verification for transaction scenarios
 */
export async function handleComplianceCheckerTool(
	toolCallId: string,
	input: ComplianceCheckerInput,
): Promise<string> {
	const startTime = Date.now();

	try {
		logger.info(`[COMPLIANCE_CHECKER:${toolCallId}] Processing scenario: "${input.scenario}"`);

		// Check if system documents are still loading (fail-safe)
		const statusError = await safeStatusCheck('Compliance Checker', 'system-documents-check', async () => {
			if (systemDocumentLoadingState.isSystemDocumentsLoading()) {
				const maintenanceMessage = systemDocumentLoadingState.getMaintenanceMessage();
				const estimatedWaitTime = systemDocumentLoadingState.getEstimatedTimeRemainingMs();
				return createSystemMaintenanceError('Compliance Checker Tool', maintenanceMessage, 'compliance check', estimatedWaitTime);
			}
			return null;
		});

		if (statusError) {
			logger.info(`[COMPLIANCE_CHECKER:${toolCallId}] System documents loading, returning standardized maintenance message`);
			return JSON.stringify(statusError);
		}

		// Initialize database if not already done
		await databaseManager.initialize();

		// Create query processor and tool
		const queryProcessor = new ComplianceQueryProcessor();
		const tool = new ComplianceCheckerTool(queryProcessor, databaseManager.complianceRulesDb);
		const result: ComplianceCheckerOutput = await tool.checkCompliance(input);

		const processingTime = Date.now() - startTime;
		result.processingTime = processingTime;

		logger.info(`[COMPLIANCE_CHECKER:${toolCallId}] Completed in ${processingTime}ms, found ${result.requirements.length} requirements, success: ${result.success}`);

		// Log if recovery was used
		if ('recoveryUsed' in result && result.recoveryUsed) {
			logger.warn(`[COMPLIANCE_CHECKER:${toolCallId}] Recovery mechanism used`);
		}

		return JSON.stringify(result);
	} catch (error: any) {
		const processingTime = Date.now() - startTime;
		logger.error(`[COMPLIANCE_CHECKER:${toolCallId}] Unhandled error after ${processingTime}ms:`, error);

		// This should rarely happen now due to comprehensive error handling in the tool
		const errorResult: ComplianceCheckerOutput = {
			success: false,
			requirements: [],
			deadlines: [],
			recommendations: [],
			processingTime,
			error: error.message || 'Unhandled error occurred during compliance check',
		};

		return JSON.stringify(errorResult);
	}
}

/**
 * Handler for Legal Requirement Tool
 * Provides sub-75ms legal obligation lookup with penalty information
 */
export async function handleLegalRequirementTool(
	toolCallId: string,
	input: LegalRequirementInput,
): Promise<string> {
	const startTime = Date.now();

	try {
		logger.info(`[LEGAL_REQUIREMENT:${toolCallId}] Processing query: "${input.query}"`);

		// Check if system documents are still loading (fail-safe)
		const statusError = await safeStatusCheck('Legal Requirement', 'system-documents-check', async () => {
			if (systemDocumentLoadingState.isSystemDocumentsLoading()) {
				const maintenanceMessage = systemDocumentLoadingState.getMaintenanceMessage();
				const estimatedWaitTime = systemDocumentLoadingState.getEstimatedTimeRemainingMs();
				return createSystemMaintenanceError('Legal Requirement Tool', maintenanceMessage, 'legal lookup', estimatedWaitTime);
			}
			return null;
		});

		if (statusError) {
			logger.info(`[LEGAL_REQUIREMENT:${toolCallId}] System documents loading, returning standardized maintenance message`);
			return JSON.stringify(statusError);
		}

		// Initialize database if not already done
		await databaseManager.initialize();

		// Create query processor and tool
		const queryProcessor = new LegalQueryProcessor();
		const tool = new LegalRequirementTool(queryProcessor, databaseManager.legalRequirementsDb);
		const result: LegalRequirementOutput = await tool.lookupRequirements(input);

		const processingTime = Date.now() - startTime;
		result.processingTime = processingTime;

		logger.info(`[LEGAL_REQUIREMENT:${toolCallId}] Completed in ${processingTime}ms, found ${result.requirements.length} requirements, success: ${result.success}`);

		// Log if recovery was used
		if ('recoveryUsed' in result && result.recoveryUsed) {
			logger.warn(`[LEGAL_REQUIREMENT:${toolCallId}] Recovery mechanism used`);
		}

		return JSON.stringify(result);
	} catch (error: any) {
		const processingTime = Date.now() - startTime;
		logger.error(`[LEGAL_REQUIREMENT:${toolCallId}] Unhandled error after ${processingTime}ms:`, error);

		// This should rarely happen now due to comprehensive error handling in the tool
		const errorResult: LegalRequirementOutput = {
			success: false,
			requirements: [],
			processingTime,
			error: error.message || 'Unhandled error occurred during legal requirement lookup',
		};

		return JSON.stringify(errorResult);
	}
}

/**
 * Handler for Property Disclosure Tool
 * Provides sub-100ms property disclosure requirement determination
 */
export async function handlePropertyDisclosureTool(
	toolCallId: string,
	input: PropertyDisclosureInput,
): Promise<string> {
	const startTime = Date.now();

	try {
		logger.info(`[PROPERTY_DISCLOSURE:${toolCallId}] Processing property characteristics`);

		// Check if system documents are still loading (fail-safe)
		const statusError = await safeStatusCheck('Property Disclosure', 'system-documents-check', async () => {
			if (systemDocumentLoadingState.isSystemDocumentsLoading()) {
				const maintenanceMessage = systemDocumentLoadingState.getMaintenanceMessage();
				const estimatedWaitTime = systemDocumentLoadingState.getEstimatedTimeRemainingMs();
				return createSystemMaintenanceError('Property Disclosure Tool', maintenanceMessage, 'disclosure lookup', estimatedWaitTime);
			}
			return null;
		});

		if (statusError) {
			logger.info(`[PROPERTY_DISCLOSURE:${toolCallId}] System documents loading, returning standardized maintenance message`);
			return JSON.stringify(statusError);
		}

		// Initialize database if not already done
		await databaseManager.initialize();

		// Create query processor and tool
		const queryProcessor = new DisclosureQueryProcessor();
		const tool = new PropertyDisclosureTool(queryProcessor, databaseManager.disclosureMatrixDb);
		const result: PropertyDisclosureOutput = await tool.analyzeDisclosures(input);

		const processingTime = Date.now() - startTime;
		result.processingTime = processingTime;

		logger.info(`[PROPERTY_DISCLOSURE:${toolCallId}] Completed in ${processingTime}ms, found ${result.disclosures.length} disclosures, success: ${result.success}`);

		// Log if recovery was used
		if ('recoveryUsed' in result && result.recoveryUsed) {
			logger.warn(`[PROPERTY_DISCLOSURE:${toolCallId}] Recovery mechanism used`);
		}

		return JSON.stringify(result);
	} catch (error: any) {
		const processingTime = Date.now() - startTime;
		logger.error(`[PROPERTY_DISCLOSURE:${toolCallId}] Unhandled error after ${processingTime}ms:`, error);

		// This should rarely happen now due to comprehensive error handling in the tool
		const errorResult: PropertyDisclosureOutput = {
			success: false,
			disclosures: [],
			processingTime,
			error: error.message || 'Unhandled error occurred during property disclosure lookup',
		};

		return JSON.stringify(errorResult);
	}
}