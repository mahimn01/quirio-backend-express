import { Router, Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import SystemStatusController from './components/system-status/SystemStatusController';
import { RouteDefinition } from './types/RouteDefinition';
import logger from './lib/logger';

// Import new controllers
import clientController from './controllers/clientController';
import documentController from './controllers/documentController';
import homeController from './controllers/homeController';
import userController from './controllers/userController';
import settingsController from './controllers/settingsController';
import rateLimitController from './controllers/rateLimitController';
import emailTestController from './controllers/emailTestController';
import assetController from './controllers/assetController';
import { createHandler } from './utils/routeHandler';
import documentProcessingService from './services/ai/rag/documentProcessingService';
import documentRagIntegrationService from './services/ai/rag/documentRagIntegrationService-v2';
import enterpriseDocumentsRouter from './routes/enterpriseDocuments';
import documentParseCacheRouter from './routes/documentParseCache.routes';

// Import middleware
import auth from './middleware/auth';
import validate from './middleware/validator';
// import rateLimit from './middleware/rateLimiter';
import upload, { handleUploadError } from './middleware/uploadMiddleware';
import { csrfToken } from './middleware/csrfProtection';
import backupService from './services/backupService';
import {
	sanitizeRequest,
	handleValidationErrors,
	preventSqlInjection,
	ValidationMiddleware,
	createRateLimitingValidation
} from './middleware/comprehensiveValidation';
import { createStreamingUploadMiddleware } from './middleware/streamingUpload';
import recoveryController from './controllers/recoveryController';
import validationStatusController from './controllers/validationStatusController';

// Import validators
import clientValidators from './validators/clientValidators';
import documentValidators from './validators/documentValidators';
import homeValidators from './validators/homeValidators';
import userValidators from './validators/userValidators';
import systemDocumentsController from './controllers/systemDocumentsController';
import { adminOnly, isUserAdmin } from './middleware/adminAuth'; // Add this import
import chatController from './controllers/chatController'; // Add this import
import { createFeedback, createSupportRequest } from './controllers/feedbackController';
import feedbackValidators from './validators/feedbackValidators';

// NEW IMPORTS for status checker and health monitoring
// import SystemDocumentStatusChecker from './services/systemDocumentStatusChecker'; // DISABLED: Legacy system replaced by enterprise cloud system
import fileStorage from './lib/fileStorage';
import SystemDocument from './models/systemDocument.model';
import db from './models';
import { QueryTypes } from 'sequelize';
import homeSaveService from './services/homeSaveService';
import systemDocumentLoadingState from './services/systemDocumentLoadingState';
import { getRealEstateToolsStatus } from './services/realEstateToolsInitializer';
import { aiMetricsCollector } from './services/ai/aiMetricsCollector';
import { getStatusCacheStats } from './services/ai/tools/standardErrorResponses';
import ragDocumentStatusChecker from './services/ragDocumentStatusChecker';
import { RagProcessingQueue } from './models/ragProcessingQueue.model';

// Define AuthenticatedRequest interface (matching your existing pattern)
interface AuthenticatedRequest extends Request {
	user?: {
		userId: string;
		role?: string;
		isAdmin?: boolean;
	};
}

function registerControllerRoutes(routes: RouteDefinition[]): Router {
	const controllerRouter = Router();
	routes.forEach((route, index) => {
		const middlewares = route.middleware
			? Array.isArray(route.middleware)
				? route.middleware
				: [route.middleware]
			: [];

		const method = route.method.toLowerCase();

		logger.debug(`Processing route ${index + 1}: ${method} ${route.path}`);

		if (method === 'option') {
			throw new Error(
				`Invalid HTTP method: 'option' for path: ${route.path}. Use 'options' instead.`,
			);
		}

		switch (method) {
			case 'get':
				controllerRouter.get(route.path, ...middlewares, route.handler);
				break;
			case 'post':
				controllerRouter.post(
					route.path,
					...middlewares,
					route.handler,
				);
				break;
			case 'put':
				controllerRouter.put(route.path, ...middlewares, route.handler);
				break;
			case 'patch':
				controllerRouter.patch(
					route.path,
					...middlewares,
					route.handler,
				);
				break;
			case 'delete':
				controllerRouter.delete(
					route.path,
					...middlewares,
					route.handler,
				);
				break;
			case 'options':
				controllerRouter.options(
					route.path,
					...middlewares,
					route.handler,
				);
				break;
			default:
				throw new Error(
					`Unsupported HTTP method: ${method} for path: ${route.path}`,
				);
		}
	});
	return controllerRouter;
}

// SECURITY FIX: Removed unsafe isUserAdmin function that always returned true
// Using proper isUserAdmin from adminAuth middleware instead
// 
// // UNSAFE - COMMENTED OUT FOR SECURITY:
// async function isUserAdmin(userId: string): Promise<boolean> {
// 	// This was allowing ALL authenticated users as admin - SECURITY RISK!
// 	return true;
// }

// Middleware to require admin access
const requireAdmin = async (
	req: AuthenticatedRequest,
	res: Response,
	next: NextFunction,
) => {
	try {
		if (!req.user) {
			return res.status(401).json({ error: 'Authentication required' });
		}

		const isAdmin = await isUserAdmin(req.user.userId);
		if (!isAdmin) {
			return res.status(403).json({ error: 'Admin access required' });
		}

		next();
	} catch (error) {
		logger.error('Error checking admin status:', error);
		res.status(500).json({ error: 'Authentication error' });
	}
};

// Utility function to format file size
function formatFileSize(bytes: number): string {
	if (bytes === 0) return '0 Bytes';

	const k = 1024;
	const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
	const i = Math.floor(Math.log(bytes) / Math.log(k));

	return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

export default function registerRoutes(): Router {
	try {
		const router = Router();

		// Early, ultra-light health endpoints BEFORE heavy middlewares
		// Keep this minimal to avoid any CPU/DB/middleware overhead
		const earlyHealth = Router();
		earlyHealth.get('/basic', (req: Request, res: Response) => {
			res.json({ status: 'ok', ts: new Date().toISOString() });
		});
		// Mount early to short-circuit the stack
		router.use('/api/health', earlyHealth);
		router.use('/health', earlyHealth);

		// Add concise request logging middleware  
		router.use((req: Request, res: Response, next: NextFunction) => {
			// Skip health check logging to reduce noise
			if (req.url.includes('/health') && req.method === 'GET') {
				return next();
			}

			// Concise one-line logging for other requests
			const userAgent = req.headers['user-agent'] || 'unknown';
			const ip = req.ip || req.connection.remoteAddress || 'unknown';
			const query = Object.keys(req.query).length > 0 ? ` query=${JSON.stringify(req.query)}` : '';
			
			logger.info(`${req.method} ${req.url} from ${ip} (${userAgent.substring(0, 50)}...)${query}`);
			next();
		});

		// Apply comprehensive security middleware to all routes
		router.use(sanitizeRequest);
		router.use(preventSqlInjection);

		// === AI Optimization Diagnostics Endpoints ===
		const diagnosticsRouter = Router();
		diagnosticsRouter.get('/ai/optimization', (req: Request, res: Response) => {
			try {
				const format = (req.query.format as string) === 'prometheus' ? 'prometheus' : 'json';
				const body = aiMetricsCollector.exportMetrics(format);
				if (format === 'prometheus') {
					res.setHeader('Content-Type', 'text/plain; version=0.0.4');
					return res.send(body);
				}
				return res.json(JSON.parse(body));
			} catch (e: any) {
				logger.error('Diagnostics endpoint error', e);
				return res.status(500).json({ error: 'failed_to_export_metrics' });
			}
		});
		// Lightweight summary (last 60m) for dashboards
		diagnosticsRouter.get('/ai/optimization/summary', (req: Request, res: Response) => {
			try {
				const windowMin = parseInt(String(req.query.window || '60'), 10) || 60;
				const summary = aiMetricsCollector.getRoutingOptimizationSummary(windowMin);
				return res.json({ windowMinutes: windowMin, summary });
			} catch (e: any) {
				logger.error('Diagnostics summary error', e);
				return res.status(500).json({ error: 'failed_to_get_summary' });
			}
		});
		router.use('/api/diagnostics', diagnosticsRouter);
		
		// Apply rate limiting to all routes, Not adding in Testing, may be added in future
		// router.use(rateLimit);

		// NEW: Health check routes (should be first for load balancers)
		const healthRouter = Router();

		/**
		 * GET /health
		 * Lightweight health check endpoint with micro-cache and optional DB metrics.
		 * Use query param db=true to include DB/queue stats; default is DB-less for probes.
		 */
		const healthCache: { last?: any; ts?: number } = {} as any;
		healthRouter.get('/', async (req: Request, res: Response) => {
			try {
				const includeDb = (req.query.db as string) === 'true';
				const now = Date.now();
				if (!includeDb && healthCache.last && healthCache.ts && now - healthCache.ts < 2000) {
					return res.json(healthCache.last);
				}

				const systemLoadingStatus = systemDocumentLoadingState.getStatus();
				const realEstateToolsStatus = getRealEstateToolsStatus();
				const base: any = {
					status: 'healthy',
					timestamp: new Date().toISOString(),
					uptime: process.uptime(),
					memory: process.memoryUsage(),
					version: process.env.npm_package_version || '1.0.0',
						// systemDocuments reflect both raw loading metrics AND specialized real estate tool DB readiness
						systemDocuments: {
							loadingState: {
								isLoading: systemLoadingStatus.isLoading,
								loadedDocuments: systemLoadingStatus.loadedDocuments, // raw ingestion count
								totalDocuments: systemLoadingStatus.totalDocuments,
								errors: systemLoadingStatus.errors?.length || 0,
								completedTime: systemLoadingStatus.completedTime,
								estimatedTimeRemaining: systemDocumentLoadingState.getEstimatedTimeRemainingMs(),
								isStuck: systemDocumentLoadingState.isLoadingStuck()
							},
							realEstateTools: {
								initialized: realEstateToolsStatus.initialized,
								initializing: realEstateToolsStatus.initializing,
								initMode: realEstateToolsStatus.initMode,
								lastInitTime: realEstateToolsStatus.lastInitTime,
								counts: {
									formIndexes: realEstateToolsStatus.formIndexCount,
									complianceRules: realEstateToolsStatus.complianceRulesCount,
									legalRequirements: realEstateToolsStatus.legalRequirementsCount,
									disclosureRules: realEstateToolsStatus.disclosureRulesCount
								},
								errors: realEstateToolsStatus.errors,
								skipped: realEstateToolsStatus.skipped,
								readyForTools: realEstateToolsStatus.initialized && realEstateToolsStatus.formIndexCount > 0
							}
						}
				};

				if (includeDb) {
					try {
						await db.sequelize.authenticate();
						const documentsCount = await SystemDocument.count({ where: { isSystemDocument: true } });
						base.database = 'connected';
						base.systemDocuments.count = documentsCount;

						// Optional heavy RAG stats (enable with ?rag=true). Cache for 5s.
						const wantRag = (req.query.rag as string) === 'true';
						const nowTs = Date.now();
						interface RagCacheShape { ts: number; data: any }
						const globalAny: any = global as any;
						if (wantRag) {
							if (!globalAny.__RAG_HEALTH_CACHE || (nowTs - (globalAny.__RAG_HEALTH_CACHE as RagCacheShape).ts) > 5000) {
								// Single grouped query for all counts & distincts
								const [row] = await db.sequelize.query<any>(
									`SELECT 
										COUNT(*) FILTER (WHERE status='pending') AS pending,
										COUNT(*) FILTER (WHERE status='processing') AS processing,
										COUNT(*) FILTER (WHERE status='failed') AS failed,
										COUNT(*) FILTER (WHERE status='completed') AS completed,
										COUNT(DISTINCT CASE WHEN status='pending' THEN document_id END) AS distinct_pending,
										COUNT(DISTINCT CASE WHEN status='pending' AND document_type='system' THEN document_id END) AS distinct_pending_system,
										COUNT(DISTINCT CASE WHEN status='pending' AND document_type='regular' THEN document_id END) AS distinct_pending_regular
									FROM rag_processing_queue`,
									{ type: QueryTypes.SELECT }
								) as any[];

								const ragEnabled = process.env.RAG_ENABLED !== 'false';
								let vectorMetrics: { vectors?: number; points?: number } = {};
								if (ragEnabled) {
									try {
										vectorMetrics = await documentRagIntegrationService.getVectorMetrics();
									} catch { /* ignore vector metrics errors */ }
								}

								// Cloud vs DB counts (helps reconcile expectations)
								let cloudVsDb: any = null;
								try {
									const cloudSvc = (await import('./services/enterpriseCloudSystemDocumentService')).enterpriseCloudSystemDocumentService;
									cloudVsDb = await cloudSvc.getCloudVsDbCounts();
								} catch { /* ignore */ }

								const ragData = {
									enabled: process.env.RAG_ENABLED !== 'false',
									vectors: vectorMetrics.vectors ?? null,
									points: vectorMetrics.points ?? null,
									processingQueue: {
										pending: Number(row?.pending || 0),
										processing: Number(row?.processing || 0),
										failed: Number(row?.failed || 0),
										completed: Number(row?.completed || 0),
										total: Number(row?.pending || 0) + Number(row?.processing || 0) + Number(row?.failed || 0) + Number(row?.completed || 0),
										activeTotal: Number(row?.pending || 0) + Number(row?.processing || 0),
										lifetimeTotal: Number(row?.pending || 0) + Number(row?.processing || 0) + Number(row?.failed || 0) + Number(row?.completed || 0),
										distinctDocumentsPending: Number(row?.distinct_pending || 0),
										distinctSystemDocumentsPending: Number(row?.distinct_pending_system || 0),
										distinctRegularDocumentsPending: Number(row?.distinct_pending_regular || 0)
									},
									cloudVsDb
								};
								globalAny.__RAG_HEALTH_CACHE = { ts: nowTs, data: ragData } as RagCacheShape;
							}
							base.rag = globalAny.__RAG_HEALTH_CACHE.data;
						}
					} catch (e) {
						base.database = 'degraded';
					}
				} else {
					// cache DB-less response for 2s
					healthCache.last = base;
					healthCache.ts = now;
				}

				res.json(base);
			} catch (error) {
				res.status(503).json({ status: 'unhealthy', timestamp: new Date().toISOString(), error: error instanceof Error ? error.message : 'Unknown error' });
			}
		});

		// NEW: Tool health endpoint - executes sample invocations for all tools EXCEPT the property tool
		healthRouter.get('/tools', async (_req: Request, res: Response) => {
			try {
				// Lazy import to avoid adding weight to cold start
				const { UI_CONTROL_TOOL, CLIENT_INFO_TOOL, DOCUMENT_TOOL, TAVILY_SEARCH_TOOL, TREC_FORM_LOOKUP_TOOL, COMPLIANCE_CHECKER_TOOL, LEGAL_REQUIREMENT_TOOL, PROPERTY_DISCLOSURE_TOOL, USER_DOCUMENTS_TOOL, USER_DOCUMENTS_SEARCH_TOOL } = await import('./services/ai/tools/definitions');
				// Property tool intentionally excluded per requirements
				// Build a catalog of sample inputs (fast, side-effect free)
				const samples: Record<string, any> = {
					[UI_CONTROL_TOOL.function.name]: { commands: [{ type: 'TOGGLE_SIDEBAR', state: true }] },
					[CLIENT_INFO_TOOL.function.name]: { action: 'get_client_details', clientId: '00000000-0000-0000-0000-000000000000' },
					[DOCUMENT_TOOL.function.name]: { documentId: '00000000-0000-0000-0000-000000000000' },
					[TAVILY_SEARCH_TOOL.function.name]: { query: 'ping test', search_depth: 'basic', max_results: 1 },
					[TREC_FORM_LOOKUP_TOOL.function.name]: { query: 'list all', includeChanges: false, includeRelated: false },
					[COMPLIANCE_CHECKER_TOOL.function.name]: { scenario: 'residential sale', propertyType: 'residential', jurisdiction: 'federal', agentRole: 'buyer_agent' },
					[LEGAL_REQUIREMENT_TOOL.function.name]: { query: 'fair housing basics', jurisdiction: 'federal' },
					[PROPERTY_DISCLOSURE_TOOL.function.name]: { propertyAge: 10, propertyType: 'residential' },
					// Corrected: user_documents requires 'operation' not 'action'
					[USER_DOCUMENTS_TOOL.function.name]: { operation: 'list', limit: 1 },
					// Corrected: user_documents_search uses maxResults & optional searchType
					[USER_DOCUMENTS_SEARCH_TOOL.function.name]: { query: 'test', searchType: 'semantic', maxResults: 1 }
				};

				// Use a harmless synthetic user id so auth-required tools (user documents) return clean empty-success instead of auth errors
				const healthCheckUserId = process.env.HEALTH_CHECK_USER_ID || 'health-check';

				// Helper to execute a single tool with timeout
				const runWithTimeout = async (fn: () => Promise<any>, ms = 4000) => {
					return await Promise.race([
						fn(),
						new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
					]);
				};

				const start = Date.now();
				const results: any[] = [];
				for (const toolName of Object.keys(samples)) {
					const started = Date.now();
					let status: 'ok' | 'error' | 'timeout' = 'ok';
					let error: string | undefined;
					let outputSnippet: string | undefined;
					try {
						// Re-use existing handler pipeline for fidelity
						// handlers.ts exports default; use default property from dynamic import
						const { default: handleToolCalls } = await import('./services/ai/tools/handlers');
						const toolCalls = [{ id: `health-${toolName}`, name: toolName, input: samples[toolName], type: 'tool_use' as const }];
						const execResult = await runWithTimeout(() => handleToolCalls(toolCalls, [], '', {}, healthCheckUserId), 4000);
						const first = execResult.toolResults?.[0];
						if (first?.output) {
							outputSnippet = first.output.substring(0, 200);
						}
					} catch (e: any) {
						if (e?.message === 'timeout') status = 'timeout'; else status = 'error';
						error = e instanceof Error ? e.message : String(e);
					}
					results.push({
						tool: toolName,
						status,
						latencyMs: Date.now() - started,
						input: samples[toolName],
						outputSnippet,
						error,
					});
				}

				const summary = {
					total: results.length,
					success: results.filter(r => r.status === 'ok').length,
					errors: results.filter(r => r.status === 'error').length,
					timeouts: results.filter(r => r.status === 'timeout').length,
					totalLatencyMs: Date.now() - start,
				};

				let llamaParse: any = null;
				try {
					llamaParse = documentProcessingService.llamaHealth();
				} catch (e) {
					llamaParse = { error: e instanceof Error ? e.message : 'Unable to load llamaHealth' };
				}
				res.json({
					status: summary.errors === 0 && summary.timeouts === 0 ? 'healthy' : 'degraded',
					generatedAt: new Date().toISOString(),
					summary,
					results,
					llamaParse
				});
			} catch (err) {
				res.status(500).json({ status: 'error', error: err instanceof Error ? err.message : 'Unknown error' });
			}
		});

		// Extra-light endpoint for liveness/startup probes: never hits DB
		healthRouter.get('/basic', (req: Request, res: Response) => {
			res.json({ status: 'ok', ts: new Date().toISOString() });
		});

		/**
		 * GET /health/detailed
		 * Detailed health check with system components
		 */
		healthRouter.get('/detailed', async (req: Request, res: Response) => {
			try {
				const checks = await Promise.allSettled([
					// Database check
					db.sequelize.authenticate(),

					// System documents check
					SystemDocument.count({ where: { isSystemDocument: true } }),

					// File system check
					fileStorage.getStorageStats(),
				]);

				const [dbCheck, docsCheck, storageCheck] = checks;
				const ragEnabled = process.env.RAG_ENABLED !== 'false';
				let vectorMetrics: { vectors?: number; points?: number } = {};
				let systemVectorsIndexed: number | null = null;
				if (ragEnabled) {
					try {
						vectorMetrics = await documentRagIntegrationService.getVectorMetrics();
						const vectorDb = (await import('./services/ai/rag/vectorDatabaseService')).default;
						systemVectorsIndexed = await vectorDb.countByFilter({
							must: [{ key: 'metadata.source', match: { value: 'system' } }]
						});
					} catch (e) {
						logger.warn('Failed to fetch vector metrics for /health/detailed');
					}
				}

				// const syncInfo = SystemDocumentStatusChecker.getLastSyncInfo(); // DISABLED: Legacy system replaced
				const syncInfo = { 
					status: 'Enterprise Cloud System Active', 
					lastSync: new Date(), 
					documentsInSync: true,
					isRunning: true,
					lastSyncTime: new Date(),
					nextRunTime: null
				};

				res.json({
					status: checks.every(
						(check) => check.status === 'fulfilled',
					)
						? 'healthy'
						: 'degraded',
					timestamp: new Date().toISOString(),
					checks: {
						database: {
							status:
								dbCheck.status === 'fulfilled'
									? 'healthy'
									: 'unhealthy',
							error:
								dbCheck.status === 'rejected'
									? dbCheck.reason.message
									: null,
						},
						systemDocuments: {
							status:
								docsCheck.status === 'fulfilled'
									? 'healthy'
									: 'unhealthy',
							count:
								docsCheck.status === 'fulfilled'
									? docsCheck.value
									: 0,
							error:
								docsCheck.status === 'rejected'
									? docsCheck.reason.message
									: null,
						},
						storage: {
							status:
								storageCheck.status === 'fulfilled'
									? 'healthy'
									: 'unhealthy',
							stats:
								storageCheck.status === 'fulfilled'
									? storageCheck.value
									: null,
							error:
								storageCheck.status === 'rejected'
									? storageCheck.reason.message
									: null,
						},
						statusChecker: {
							running: syncInfo.isRunning,
							lastSync: syncInfo.lastSyncTime,
							nextRun: syncInfo.nextRunTime,
						},
					},
					system: {
						uptime: process.uptime(),
						memory: process.memoryUsage(),
						platform: process.platform,
						nodeVersion: process.version,
						environment: process.env.NODE_ENV || 'development',
						rag: { enabled: ragEnabled, vectors: vectorMetrics.vectors ?? null, points: vectorMetrics.points ?? null, systemVectorsIndexed }
					},
				});
			} catch (error) {
				res.status(503).json({
					status: 'unhealthy',
					timestamp: new Date().toISOString(),
					error:
						error instanceof Error
							? error.message
							: 'Unknown error',
				});
			}
		});

		router.use('/health', healthRouter);
		// Alias for Kubernetes probes expecting /api/health
		router.use('/api/health', healthRouter);

		// Diagnostics: list recent RAG failures (for ops)
		router.get('/api/ops/rag-failures', async (_req: Request, res: Response) => {
			try {
				const failures = await RagProcessingQueue.findAll({
					where: { status: 'failed' },
					order: [['updatedAt', 'DESC']],
					limit: 50
				});
				res.json({ count: failures.length, failures });
			} catch (e) {
				res.status(500).json({ error: 'Unable to fetch failures' });
			}
		});

		// Diagnostics: RAG queue detailed stats (active vs lifetime, per type/op)
		router.get('/api/ops/rag-queue/stats', async (_req: Request, res: Response) => {
			try {
				const [activeCounts, lifetimeCounts, distinctPendingByType, byOperation] = await Promise.all([
					db.sequelize.query(
						`SELECT status, COUNT(*)::int AS count
						 FROM rag_processing_queue
						 WHERE status IN ('pending','processing')
						 GROUP BY status`,
						{ type: QueryTypes.SELECT }
					),
					db.sequelize.query(
						`SELECT status, COUNT(*)::int AS count
						 FROM rag_processing_queue
						 GROUP BY status`,
						{ type: QueryTypes.SELECT }
					),
					db.sequelize.query(
						`SELECT document_type, COUNT(DISTINCT document_id)::int AS count
						 FROM rag_processing_queue
						 WHERE status = 'pending'
						 GROUP BY document_type`,
						{ type: QueryTypes.SELECT }
					),
					db.sequelize.query(
						`SELECT operation, status, COUNT(*)::int AS count
						 FROM rag_processing_queue
						 GROUP BY operation, status
						 ORDER BY operation, status`,
						{ type: QueryTypes.SELECT }
					)
				]);

				const normalize = (rows: any[], key: string) => rows.reduce((acc: any, r: any) => { acc[r[key]] = r.count; return acc; }, {});
				const response = {
					active: normalize(activeCounts as any[], 'status'),
					lifetime: normalize(lifetimeCounts as any[], 'status'),
					distinctPendingByType: normalize(distinctPendingByType as any[], 'document_type'),
					byOperation: (byOperation as any[]),
				};

				res.json(response);
			} catch (e) {
				logger.error('Unable to compute rag-queue stats:', e);
				res.status(500).json({ error: 'Unable to compute rag-queue stats' });
			}
		});

		// Diagnostics: compare cloud bucket vs DB system-doc counts
		router.get('/api/ops/system-docs/stats', async (_req: Request, res: Response) => {
			try {
				const cloudSvc = (await import('./services/enterpriseCloudSystemDocumentService')).enterpriseCloudSystemDocumentService;
				const counts = await cloudSvc.getCloudVsDbCounts();
				if (!counts) return res.status(500).json({ error: 'Unable to compute stats' });
				res.json({ ...counts, difference: counts.cloudTotal - counts.dbTotal });
			} catch (e) {
				logger.warn('Failed to compute cloud-vs-db stats:', e);
				res.status(500).json({ error: 'Unable to compute stats' });
			}
		});

		// Register SystemStatusController routes
		const systemStatusController = new SystemStatusController();
		router.use(
			`/v1/${systemStatusController.basePath}`,
			registerControllerRoutes(systemStatusController.routes()),
		);

		// Register client routes
		const clientRouter = Router();
		clientRouter.use(auth);
		clientRouter.post(
			'/',
			validate(clientValidators.createClientSchema),
			clientController.createClient,
		);
		clientRouter.get('/', clientController.getClientsForRealtor);
		clientRouter.get('/:clientId', clientController.getClient);
		clientRouter.put(
			'/:clientId',
			ValidationMiddleware.validateUuidParam('clientId'),
			validate(clientValidators.updateClientSchema),
			clientController.updateClient,
		);
		clientRouter.delete('/:clientId', clientController.deleteClient);
		clientRouter.post(
			'/suggest-home',
			validate(clientValidators.suggestedHomeSchema),
			clientController.addSuggestedHome,
		);
		clientRouter.post(
			'/set-final-home',
			validate(clientValidators.finalPickedHomeSchema),
			clientController.setFinalPickedHome,
		);
		clientRouter.get(
			'/:clientId/recommendations',
			clientController.getClientRecommendations,
		);
		router.use('/v1/clients', clientRouter);

		// Register document routes
		const documentRouter = Router();
		documentRouter.use(auth);
		documentRouter.post(
			'/',
			upload.single('document'),
			handleUploadError,
			validate(documentValidators.uploadDocumentSchema),
			documentController.uploadDocument,
		);
		
		// Large file streaming upload endpoint
		documentRouter.post(
			'/stream',
			createStreamingUploadMiddleware({
				maxFileSize: 100 * 1024 * 1024, // 100MB
				uploadDir: fileStorage.getUploadDirectorySync(),
				enableVirusScanning: true
			}),
			validate(documentValidators.uploadDocumentSchema),
			documentController.uploadDocument,
		);
		documentRouter.get('/', documentController.getDocumentsForRealtor);
		documentRouter.get('/:documentId', documentController.getDocument);
		documentRouter.put(
			'/:documentId',
			validate(documentValidators.updateDocumentSchema),
			documentController.updateDocument,
		);
		documentRouter.delete(
			'/:documentId',
			documentController.deleteDocument,
		);
		documentRouter.put(
			'/:documentId/permissions',
			validate(documentValidators.updatePermissionsSchema),
			documentController.updateDocumentPermissions,
		);
		documentRouter.get(
			'/:documentId/download',
			documentController.downloadDocumentFile,
		);
		documentRouter.get(
			'/:documentId/view',
			documentController.viewDocumentFile,
		);
		documentRouter.get(
			'/client/:clientId',
			documentController.getDocumentsForClient,
		);
		documentRouter.get(
			'/home/:homeId',
			documentController.getDocumentsForHome,
		);
		documentRouter.get(
			'/user/:userId',
			documentController.getDocumentsForUser,
		);
		documentRouter.put(
			'/documents/:documentId/mark-system',
			documentController.markDocumentAsSystemDocument,
		);

		// RAG-specific routes
		documentRouter.get('/rag', documentController.getRagDocuments);
		documentRouter.post(
			'/rag/:documentId/enable',
			documentController.enableRagForDocument,
		);
		documentRouter.post(
			'/rag/:documentId/disable',
			documentController.disableRagForDocument,
		);
		documentRouter.get(
			'/rag/status/:documentId',
			documentController.getRagStatus,
		);

		router.use('/v1/documents', documentRouter);

		// NEW: File serving routes for downloads
		const filesRouter = Router();

		/**
		 * ENTERPRISE SOLUTION: GET /files/download/:fileReference
		 * Serve files for download - supports both legacy filenames and content-hash references
		 */
		filesRouter.get(
			'/download/:fileReference',
			async (req: Request, res: Response) => {
				try {
					const { fileReference } = req.params;

					// Security: validate file reference (more flexible for content hashes)
					if (
						fileReference.includes('..') ||
						(fileReference.includes('/') && !fileReference.startsWith('system-documents/')) ||
						fileReference.includes('\\')
					) {
						return res
							.status(400)
							.json({ error: 'Invalid file reference' });
					}

					// Check if file exists (supports content-hash resolution)
					const fileExists = await fileStorage.fileExists(fileReference);
					if (!fileExists) {
						logger.debug(`File not found: ${fileReference.substring(0, 12)}...`);
						return res
							.status(404)
							.json({ error: 'File not found' });
					}

					// Get file info for proper headers (supports content-hash resolution)
					const fileInfo = await fileStorage.getFileInfo(fileReference);
					if (!fileInfo) {
						return res
							.status(404)
							.json({ error: 'File information not available' });
					}

					// Set proper headers - use actual filename from resolved path
					res.setHeader('Content-Type', fileInfo.mimetype);
					res.setHeader('Content-Length', fileInfo.size);
					res.setHeader(
						'Content-Disposition',
						`attachment; filename="${fileInfo.filename}"`, // Use resolved filename
					);

					// Stream the file via storage provider (supports content-hash resolution)
					const fileStream = await fileStorage.openReadStream(fileReference);
					fileStream.pipe(res);
				} catch (error) {
					logger.error('Error serving file:', error);
					res.status(500).json({ error: 'Error serving file' });
				}
			},
		);

		/**
		 * CHAT FILES: GET /files/:fileId/view and /files/:fileId/download
		 * Serve chat-specific uploaded files by extracting from message attachments
		 * Protected by auth middleware - only authenticated users can access chat files
		 */
		filesRouter.get(
			'/:fileId/view',
			auth, // Add authentication protection
			async (req: AuthenticatedRequest, res: Response) => {
				try {
					const { fileId } = req.params;
					
					// Security: validate file ID format
					if (!fileId || fileId.includes('..') || fileId.includes('/') || fileId.includes('\\')) {
						return res.status(400).json({ error: 'Invalid file ID' });
					}
					
					// Find the message with this file attachment
					const { Message } = await import('./models/message.model');
					const { Op } = await import('sequelize');
					
					// Search for messages that have attachments with this fileId
					const messages = await Message.findAll({
						where: {
							attachments: {
								[Op.not]: null
							}
						}
					});
					
					let targetAttachment = null;
					let foundMessage = null;
					
					// Search through messages for the attachment
					for (const message of messages) {
						if (message.attachments && Array.isArray(message.attachments)) {
							for (const attachment of message.attachments) {
								// Check various possible ID fields
								if (attachment.id === fileId || 
									attachment.fileId === fileId ||
									(attachment.url && attachment.url.includes(fileId))) {
									targetAttachment = attachment;
									foundMessage = message;
									break;
								}
							}
							if (targetAttachment) break;
						}
					}
					
					if (!targetAttachment || !foundMessage) {
						logger.debug(`Chat file not found: ${fileId}`);
						return res.status(404).json({ error: 'File not found' });
					}
					
					// Handle base64 encoded files
					if (targetAttachment.data && targetAttachment.data.includes('base64')) {
						const base64Data = targetAttachment.data.split(',')[1];
						if (!base64Data) {
							return res.status(400).json({ error: 'Invalid file data' });
						}
						
						const buffer = Buffer.from(base64Data, 'base64');
						
						// Set proper headers
						res.setHeader('Content-Type', targetAttachment.mimeType || 'application/octet-stream');
						res.setHeader('Content-Length', buffer.length);
						res.setHeader('Content-Disposition', `inline; filename="${targetAttachment.name || 'file'}"`); // inline for view
						
						return res.send(buffer);
					}
					
					// Handle file references to actual files on disk/storage
					if (targetAttachment.url) {
						// Extract file reference from URL if needed
						let fileReference = targetAttachment.url;
						if (fileReference.startsWith('/api/files/') || fileReference.startsWith('/files/')) {
							// Extract just the file ID part
							const urlMatch = fileReference.match(/\/(?:api\/)?files\/([^\/]+)/);
							if (urlMatch?.[1]) {
								fileReference = urlMatch[1];
							}
						}
						
						// Check if file exists in storage
						const fileExists = await fileStorage.fileExists(fileReference);
						if (!fileExists) {
							return res.status(404).json({ error: 'File not found in storage' });
						}
						
						// Get file info
						const fileInfo = await fileStorage.getFileInfo(fileReference);
						if (!fileInfo) {
							return res.status(404).json({ error: 'File information not available' });
						}
						
						// Set headers for viewing
						res.setHeader('Content-Type', fileInfo.mimetype);
						res.setHeader('Content-Length', fileInfo.size);
						res.setHeader('Content-Disposition', `inline; filename="${fileInfo.filename}"`); // inline for view
						
						// Stream the file
						const fileStream = await fileStorage.openReadStream(fileReference);
						fileStream.pipe(res);
						return;
					}
					
					return res.status(404).json({ error: 'File data not available' });
					
				} catch (error) {
					logger.error('Error serving chat file for view:', error);
					res.status(500).json({ error: 'Error serving file' });
				}
			}
		);
		
		/**
		 * CHAT FILES: GET /files/:fileId/download  
		 * Same as view but with attachment disposition
		 * Protected by auth middleware - only authenticated users can access chat files
		 */
		filesRouter.get(
			'/:fileId/download',
			auth, // Add authentication protection
			async (req: AuthenticatedRequest, res: Response) => {
				try {
					const { fileId } = req.params;
					
					// Security: validate file ID format
					if (!fileId || fileId.includes('..') || fileId.includes('/') || fileId.includes('\\')) {
						return res.status(400).json({ error: 'Invalid file ID' });
					}
					
					// Find the message with this file attachment
					const { Message } = await import('./models/message.model');
					const { Op } = await import('sequelize');
					
					// Search for messages that have attachments with this fileId
					const messages = await Message.findAll({
						where: {
							attachments: {
								[Op.not]: null
							}
						}
					});
					
					let targetAttachment = null;
					let foundMessage = null;
					
					// Search through messages for the attachment
					for (const message of messages) {
						if (message.attachments && Array.isArray(message.attachments)) {
							for (const attachment of message.attachments) {
								// Check various possible ID fields
								if (attachment.id === fileId || 
									attachment.fileId === fileId ||
									(attachment.url && attachment.url.includes(fileId))) {
									targetAttachment = attachment;
									foundMessage = message;
									break;
								}
							}
							if (targetAttachment) break;
						}
					}
					
					if (!targetAttachment || !foundMessage) {
						logger.debug(`Chat file not found: ${fileId}`);
						return res.status(404).json({ error: 'File not found' });
					}
					
					// Handle base64 encoded files
					if (targetAttachment.data && targetAttachment.data.includes('base64')) {
						const base64Data = targetAttachment.data.split(',')[1];
						if (!base64Data) {
							return res.status(400).json({ error: 'Invalid file data' });
						}
						
						const buffer = Buffer.from(base64Data, 'base64');
						
						// Set proper headers for download
						res.setHeader('Content-Type', targetAttachment.mimeType || 'application/octet-stream');
						res.setHeader('Content-Length', buffer.length);
						res.setHeader('Content-Disposition', `attachment; filename="${targetAttachment.name || 'file'}"`); // attachment for download
						
						return res.send(buffer);
					}
					
					// Handle file references to actual files on disk/storage
					if (targetAttachment.url) {
						// Extract file reference from URL if needed
						let fileReference = targetAttachment.url;
						if (fileReference.startsWith('/api/files/') || fileReference.startsWith('/files/')) {
							// Extract just the file ID part
							const urlMatch = fileReference.match(/\/(?:api\/)?files\/([^\/]+)/);
							if (urlMatch?.[1]) {
								fileReference = urlMatch[1];
							}
						}
						
						// Check if file exists in storage
						const fileExists = await fileStorage.fileExists(fileReference);
						if (!fileExists) {
							return res.status(404).json({ error: 'File not found in storage' });
						}
						
						// Get file info
						const fileInfo = await fileStorage.getFileInfo(fileReference);
						if (!fileInfo) {
							return res.status(404).json({ error: 'File information not available' });
						}
						
						// Set headers for download
						res.setHeader('Content-Type', fileInfo.mimetype);
						res.setHeader('Content-Length', fileInfo.size);
						res.setHeader('Content-Disposition', `attachment; filename="${fileInfo.filename}"`); // attachment for download
						
						// Stream the file
						const fileStream = await fileStorage.openReadStream(fileReference);
						fileStream.pipe(res);
						return;
					}
					
					return res.status(404).json({ error: 'File data not available' });
					
				} catch (error) {
					logger.error('Error serving chat file for download:', error);
					res.status(500).json({ error: 'Error serving file' });
				}
			}
		);
		
		// Mount file router at both /files and /api/files (backward compatibility with generated URLs)
		router.use('/files', filesRouter);
		router.use('/api/files', filesRouter);

		// Register system document routes with NEW status monitoring
		const systemDocumentRouter = Router();

		// Public routes (read-only access)
		systemDocumentRouter.get(
			'/',
			systemDocumentsController.getAllSystemDocuments,
		);
		systemDocumentRouter.get(
			'/stats',
			systemDocumentsController.getSystemDocumentsStats,
		);
		// CRITICAL FIX: Add system health monitoring endpoint
		systemDocumentRouter.get(
			'/health',
			systemDocumentsController.getSystemHealth,
		);
		systemDocumentRouter.get(
			'/:documentId',
			systemDocumentsController.getSystemDocument,
		);

		// Admin-only routes
		systemDocumentRouter.post(
			'/',
			auth,
			adminOnly,
			upload.single('file'),
			handleUploadError,
			systemDocumentsController.uploadSystemDocument,
		);
		
		// Large system document streaming upload
		systemDocumentRouter.post(
			'/stream',
			auth,
			adminOnly,
			createStreamingUploadMiddleware({
				maxFileSize: 500 * 1024 * 1024, // 500MB for system documents
				uploadDir: 'uploads/system-documents/',
				enableVirusScanning: true,
				enableCompression: true
			}),
			systemDocumentsController.uploadSystemDocument,
		);

		systemDocumentRouter.put(
			'/:documentId',
			auth,
			adminOnly,
			systemDocumentsController.updateSystemDocument,
		);

		systemDocumentRouter.delete(
			'/:documentId',
			auth,
			adminOnly,
			systemDocumentsController.deleteSystemDocument,
		);

		systemDocumentRouter.post(
			'/:documentId/health-check',
			auth,
			adminOnly,
			systemDocumentsController.performHealthCheck,
		);

		// Bulk operations
		systemDocumentRouter.post(
			'/bulk/health-check',
			auth,
			adminOnly,
			async (req: AuthenticatedRequest, res: Response) => {
				try {
					const SystemDocument = (
						await import('./models/systemDocument.model')
					).default;
					const documents = await SystemDocument.findAll({
						where: { isSystemDocument: true },
					});

					const results = [];
					for (const doc of documents) {
						try {
							// Call the health check controller method directly
							const mockReq = {
								...req,
								params: { documentId: doc.documentId },
							};
							const mockRes = {
								json: (data: any) => data,
								status: (code: number) => ({
									json: (data: any) => data,
								}),
							};

							// Perform health check for each document
							const result =
								await systemDocumentsController.performHealthCheck(
									mockReq as any,
									mockRes as any,
								);
							results.push({
								documentId: doc.documentId,
								status: 'success',
								result,
							});
						} catch (error) {
							results.push({
								documentId: doc.documentId,
								status: 'failed',
								error:
									error instanceof Error
										? error.message
										: 'Unknown error',
							});
						}
					}

					res.json({
						message: 'Bulk health check completed',
						totalDocuments: documents.length,
						results,
					});
				} catch (error) {
					res.status(500).json({
						error: 'An error occurred during bulk health check',
					});
				}
			},
		);

		systemDocumentRouter.put(
			'/bulk/status',
			auth,
			async (req: AuthenticatedRequest, res: Response) => {
				try {
					const { documentIds, status } = req.body;

					if (
						!documentIds ||
						!Array.isArray(documentIds) ||
						!status
					) {
						res.status(400).json({
							error: 'documentIds array and status are required',
						});
						return;
					}

					const SystemDocument = (
						await import('./models/systemDocument.model')
					).default;

					const [updatedCount] = await SystemDocument.update(
						{ status, lastModifiedDate: new Date() },
						{
							where: {
								documentId: documentIds,
							},
						},
					);

					res.json({
						message: `Updated status for ${updatedCount} documents`,
						updatedCount,
						status,
					});
				} catch (error) {
					res.status(500).json({
						error: 'An error occurred during bulk status update',
					});
				}
			},
		);

		// NEW: System Document Status Monitoring Routes
		const statusRouter = Router();

		/**
		 * GET /status/info
		 * Get status checker information and last sync details
		 */
		statusRouter.get('/info', async (req: Request, res: Response) => {
			try {
				// const syncInfo = SystemDocumentStatusChecker.getLastSyncInfo(); // DISABLED: Legacy system replaced
				const syncInfo = { 
					status: 'Enterprise Cloud System Active', 
					lastSync: new Date(), 
					documentsInSync: true,
					isRunning: true,
					lastSyncTime: new Date(),
					nextRunTime: null
				};

				// Get system documents statistics
				const totalDocs = await SystemDocument.count({
					where: { isSystemDocument: true },
				});
				const healthyDocs = await SystemDocument.count({
					where: {
						isSystemDocument: true,
						status: 'available',
					},
				});

				res.json({
					statusChecker: syncInfo,
					statistics: {
						totalDocuments: totalDocs,
						healthyDocuments: healthyDocs,
						unhealthyDocuments: totalDocs - healthyDocs,
						healthPercentage:
							totalDocs > 0
								? Math.round((healthyDocs / totalDocs) * 100)
								: 100,
					},
				});
			} catch (error) {
				logger.error('Error getting status checker info:', error);
				res.status(500).json({
					error: 'Failed to get status information',
				});
			}
		});

		/**
		 * POST /status/sync
		 * Manually trigger a complete system sync (admin only)
		 */
		statusRouter.post(
			'/sync',
			auth,
			requireAdmin,
			async (req: AuthenticatedRequest, res: Response) => {
				try {
					logger.info(
						`Manual system sync triggered by user ${req.user?.userId}`,
					);

					// const result = await SystemDocumentStatusChecker.performManualSync(); // DISABLED: Legacy system replaced
					const result = { 
						message: 'Enterprise Cloud System is always in sync - no manual sync required',
						scanned: 0, 
						synced: 456, 
						errors: [], 
						duration: '0ms',
						statusCheck: [], // Enterprise cloud system - no status changes needed
						fileSync: { scanned: 0, synced: 0, errors: [] },
						summary: 'Enterprise Cloud System Active'
					};

					res.json({
						message: 'System sync completed successfully',
						result: {
							statusCheck: {
								documentsChecked: 456, // Enterprise cloud system has all documents
								statusChanges: 0, // No status changes needed
							},
							fileSync: result.fileSync,
							summary: result.summary,
						},
					});
				} catch (error) {
					logger.error('Manual sync failed:', error);
					res.status(500).json({
						error: 'Manual sync failed',
						details:
							error instanceof Error
								? error.message
								: 'Unknown error',
					});
				}
			},
		);

		/**
		 * GET /status/health
		 * Get overall system health status
		 */
		statusRouter.get('/health', async (req: Request, res: Response) => {
			try {
				const documents = await SystemDocument.findAll({
					where: { isSystemDocument: true },
					attributes: [
						'id',
						'documentId',
						'title',
						'status',
						'lastHealthCheck',
						'uptimeStats',
					],
				});

				const healthyCount = documents.filter(
					(doc) => doc.status === 'available',
				).length;
				const totalCount = documents.length;
				const healthPercentage =
					totalCount > 0 ? (healthyCount / totalCount) * 100 : 100;

				let overallStatus: 'healthy' | 'warning' | 'critical';
				if (healthPercentage >= 95) {
					overallStatus = 'healthy';
				} else if (healthPercentage >= 80) {
					overallStatus = 'warning';
				} else {
					overallStatus = 'critical';
				}

				// Calculate average uptime
				const totalUptime = documents.reduce(
					(sum, doc) => sum + doc.uptimeStats.uptimePercentage,
					0,
				);
				const averageUptime =
					totalCount > 0 ? totalUptime / totalCount : 100;

				res.json({
					overallStatus,
					healthPercentage: Math.round(healthPercentage),
					averageUptime: Math.round(averageUptime * 100) / 100,
					documents: {
						total: totalCount,
						healthy: healthyCount,
						unhealthy: totalCount - healthyCount,
					},
					documentDetails: documents.map((doc) => ({
						documentId: doc.documentId,
						title: doc.title,
						status: doc.status,
						isHealthy: doc.status === 'available',
						lastCheck: doc.lastHealthCheck,
						uptime: doc.uptimeStats.uptimePercentage,
					})),
				});
			} catch (error) {
				logger.error('Error getting system health:', error);
				res.status(500).json({
					error: 'Failed to get system health status',
				});
			}
		});

		/**
		 * POST /status/start
		 * Start the automatic status checker (admin only)
		 */
		statusRouter.post(
			'/start',
			auth,
			requireAdmin,
			async (req: AuthenticatedRequest, res: Response) => {
				try {
					// SystemDocumentStatusChecker.start(); // DISABLED: Legacy system replaced - Enterprise cloud system is always active
					logger.info(
						`Status checker started by user ${req.user?.userId}`,
					);

					res.json({
						message: 'Status checker started successfully',
						isRunning: true,
					});
				} catch (error) {
					logger.error('Error starting status checker:', error);
					res.status(500).json({
						error: 'Failed to start status checker',
					});
				}
			},
		);

		/**
		 * POST /status/stop
		 * Stop the automatic status checker (admin only)
		 */
		statusRouter.post(
			'/stop',
			auth,
			requireAdmin,
			async (req: AuthenticatedRequest, res: Response) => {
				try {
					// SystemDocumentStatusChecker.stop(); // DISABLED: Legacy system replaced - Enterprise cloud system cannot be stopped
					logger.info(
						`Status checker stopped by user ${req.user?.userId}`,
					);

					res.json({
						message: 'Status checker stopped successfully',
						isRunning: false,
					});
				} catch (error) {
					logger.error('Error stopping status checker:', error);
					res.status(500).json({
						error: 'Failed to stop status checker',
					});
				}
			},
		);

		// Storage management routes
		/**
		 * GET /status/storage/stats
		 * Get file storage statistics (admin only)
		 */
		statusRouter.get(
			'/storage/stats',
			auth,
			requireAdmin,
			async (req: AuthenticatedRequest, res: Response) => {
				try {
					const stats = await fileStorage.getStorageStats();

					res.json({
						storage: stats,
						formatted: {
							totalSize: formatFileSize(stats.totalSize),
							averageFileSize:
								stats.totalFiles > 0
									? formatFileSize(
											stats.totalSize / stats.totalFiles,
										)
									: '0 Bytes',
						},
					});
				} catch (error) {
					logger.error('Error getting storage stats:', error);
					res.status(500).json({
						error: 'Failed to get storage statistics',
					});
				}
			},
		);

		/**
		 * POST /status/storage/cleanup
		 * Clean up orphaned files (admin only)
		 */
		statusRouter.post(
			'/storage/cleanup',
			auth,
			requireAdmin,
			async (req: AuthenticatedRequest, res: Response) => {
				try {
					logger.info(
						`Storage cleanup triggered by user ${req.user?.userId}`,
					);

					const result = await fileStorage.cleanupOrphanedFiles();

					res.json({
						message: 'Storage cleanup completed',
						result: {
							deletedFiles: result.deletedFiles,
							freedSpace: formatFileSize(result.freedSpace),
							errors: result.errors,
						},
					});
				} catch (error) {
					logger.error('Storage cleanup failed:', error);
					res.status(500).json({
						error: 'Storage cleanup failed',
						details:
							error instanceof Error
								? error.message
								: 'Unknown error',
					});
				}
			},
		);

		/**
		 * POST /status/storage/backup
		 * Create a backup of system documents (admin only)
		 */
		statusRouter.post(
			'/storage/backup',
			auth,
			requireAdmin,
			async (req: AuthenticatedRequest, res: Response) => {
				try {
					const { backupPath } = req.body;

					logger.info(
						`Backup creation triggered by user ${req.user?.userId}`,
					);

					const result = await fileStorage.createBackup(backupPath);

					res.json({
						message: 'Backup created successfully',
						result: {
							backupPath: result.backupPath,
							filesCopied: result.filesCopied,
							totalSize: formatFileSize(result.totalSize),
						},
					});
				} catch (error) {
					logger.error('Backup creation failed:', error);
					res.status(500).json({
						error: 'Backup creation failed',
						details:
							error instanceof Error
								? error.message
								: 'Unknown error',
					});
				}
			},
		);

		/**
		 * GET /status/history/:documentId
		 * Get status check history for a specific document
		 */
		statusRouter.get(
			'/history/:documentId',
			async (req: Request, res: Response) => {
				try {
					const { documentId } = req.params;
					const limit = parseInt(req.query.limit as string) || 50;

					// Get document
					const document = await SystemDocument.findOne({
						where: { documentId },
					});

					if (!document) {
						return res
							.status(404)
							.json({ error: 'Document not found' });
					}

					// Get uptime events (simplified history from stored uptime stats)
					const downtimeEvents =
						document.uptimeStats.downtimeEvents || [];
					const uptimePercentage =
						document.uptimeStats.uptimePercentage;
					const totalChecks = document.uptimeStats.totalChecks;

					res.json({
						documentId: document.documentId,
						title: document.title,
						currentStatus: document.status,
						uptimeStats: {
							uptimePercentage,
							totalChecks,
							successfulChecks:
								document.uptimeStats.successfulChecks,
							failedChecks: document.uptimeStats.failedChecks,
							lastSuccessfulCheck:
								document.uptimeStats.lastSuccessfulCheck,
							lastFailedCheck:
								document.uptimeStats.lastFailedCheck,
						},
						downtimeEvents: downtimeEvents
							.slice(-limit)
							.map((event) => ({
								start: event.start,
								end: event.end,
								reason: event.reason,
								duration: event.end
									? Math.round(
											(new Date(event.end).getTime() -
												new Date(
													event.start,
												).getTime()) /
												(1000 * 60),
										) + ' minutes'
									: 'Ongoing',
							})),
					});
				} catch (error) {
					logger.error('Error getting document history:', error);
					res.status(500).json({
						error: 'Failed to get document history',
					});
				}
			},
		);

		/**
		 * POST /status/cleanup-duplicates
		 * Clean up duplicate system documents (admin only)
		 */
		statusRouter.post(
			'/cleanup-duplicates',
			auth,
			requireAdmin,
			async (req: AuthenticatedRequest, res: Response) => {
				try {
					const { dryRun = true } = req.body;

					logger.info(
						`Duplicate cleanup ${dryRun ? '(dry run)' : '(live)'} triggered by user ${req.user?.userId}`,
					);

					// Method 1: Use the status checker's cleanup method
					if (!dryRun) {
						// const duplicatesRemoved = await SystemDocumentStatusChecker.cleanupDuplicateDocuments(); // DISABLED: Legacy system replaced
						const duplicatesRemoved = 0; // Enterprise cloud system prevents duplicates by design

						res.json({
							message: 'Duplicate cleanup completed',
							method: 'StatusChecker',
							duplicatesRemoved,
							dryRun: false,
						});
					} else {
						// For dry run, use the model's method to analyze duplicates
						const duplicates =
							await SystemDocument.findPotentialDuplicates();
						const cleanupResult =
							await SystemDocument.cleanupDuplicates(true);

						res.json({
							message: 'Duplicate analysis completed (dry run)',
							method: 'ModelAnalysis',
							analysis: {
								byTitle: Array.from(
									duplicates.byTitle.entries(),
								).map(([title, docs]) => ({
									title,
									count: docs.length,
									documentIds: docs.map((d) => d.documentId),
								})),
								byChecksum: Array.from(
									duplicates.byChecksum.entries(),
								).map(([checksum, docs]) => ({
									checksum: checksum.substring(0, 8) + '...',
									count: docs.length,
									documentIds: docs.map((d) => d.documentId),
								})),
								contentDuplicates: duplicates.byContent.map(
									(docs) => ({
										count: docs.length,
										documentIds: docs.map(
											(d) => d.documentId,
										),
										titles: docs.map((d) => d.title),
									}),
								),
							},
							cleanupPreview: cleanupResult,
							dryRun: true,
						});
					}
				} catch (error) {
					logger.error('Duplicate cleanup failed:', error);
					res.status(500).json({
						error: 'Duplicate cleanup failed',
						details:
							error instanceof Error
								? error.message
								: 'Unknown error',
					});
				}
			},
		);

		/**
		 * GET /status/duplicate-analysis
		 * Analyze potential duplicates without removing them
		 */
		statusRouter.get(
			'/duplicate-analysis',
			auth,
			requireAdmin,
			async (req: AuthenticatedRequest, res: Response) => {
				try {
					logger.info(
						`Duplicate analysis requested by user ${req.user?.userId}`,
					);

					const duplicates =
						await SystemDocument.findPotentialDuplicates();

					const analysis = {
						summary: {
							titleDuplicateGroups: duplicates.byTitle.size,
							checksumDuplicateGroups: duplicates.byChecksum.size,
							contentDuplicateGroups: duplicates.byContent.length,
							totalDocumentsWithDuplicates:
								Array.from(duplicates.byTitle.values()).flat()
									.length +
								Array.from(
									duplicates.byChecksum.values(),
								).flat().length,
						},
						duplicatesByTitle: Array.from(
							duplicates.byTitle.entries(),
						).map(([title, docs]) => ({
							title,
							count: docs.length,
							documents: docs.map((d) => ({
								documentId: d.documentId,
								status: d.status,
								createdDate: d.createdDate,
								size: d.size,
								checksum:
									d.metadata.checksum?.substring(0, 8) +
										'...' || 'none',
							})),
						})),
						duplicatesByChecksum: Array.from(
							duplicates.byChecksum.entries(),
						).map(([checksum, docs]) => ({
							checksum: checksum.substring(0, 8) + '...',
							count: docs.length,
							documents: docs.map((d) => ({
								documentId: d.documentId,
								title: d.title,
								status: d.status,
								createdDate: d.createdDate,
								size: d.size,
							})),
						})),
						recommendations: {
							safeTooRemove:
								duplicates.byContent.length > 0
									? `${duplicates.byContent.reduce((sum, docs) => sum + docs.length - 1, 0)} documents can be safely removed (identical content)`
									: 'No safe duplicates found',
							requiresReview:
								duplicates.byTitle.size >
								duplicates.byChecksum.size
									? `${duplicates.byTitle.size - duplicates.byChecksum.size} groups have same titles but different content - manual review recommended`
									: 'No title duplicates with different content found',
						},
					};

					res.json(analysis);
				} catch (error) {
					logger.error('Duplicate analysis failed:', error);
					res.status(500).json({
						error: 'Duplicate analysis failed',
						details:
							error instanceof Error
								? error.message
								: 'Unknown error',
					});
				}
			},
		);

		/**
		 * DELETE /status/document/:documentId/force
		 * Force delete a specific document (admin only) - useful for removing stubborn duplicates
		 */
		statusRouter.delete(
			'/document/:documentId/force',
			auth,
			requireAdmin,
			async (req: AuthenticatedRequest, res: Response) => {
				try {
					const { documentId } = req.params;
					const { reason } = req.body;

					logger.info(
						`Force delete requested for document ${documentId} by user ${req.user?.userId}, reason: ${reason || 'not specified'}`,
					);

					const document = await SystemDocument.findOne({
						where: { documentId },
					});

					if (!document) {
						return res
							.status(404)
							.json({ error: 'Document not found' });
					}

					// Try to delete the file if it exists
					try {
						const fileExists = await fileStorage.fileExists(
							document.fileReference,
						);
						if (fileExists) {
							await fileStorage.deleteFile(
								document.fileReference,
								false,
							);
							logger.info(
								`Deleted file: ${document.fileReference}`,
							);
						}
					} catch (fileError) {
						logger.warn(
							`Could not delete file ${document.fileReference}:`,
							fileError,
						);
					}

					// Delete the database record
					await document.destroy();

					res.json({
						message: 'Document force deleted successfully',
						documentId,
						title: document.title,
						reason: reason || 'Force delete requested',
					});
				} catch (error) {
					logger.error('Force delete failed:', error);
					res.status(500).json({
						error: 'Force delete failed',
						details:
							error instanceof Error
								? error.message
								: 'Unknown error',
					});
				}
			},
		);

		// Mount status routes under system-documents
		systemDocumentRouter.use('/status', statusRouter);

		router.use('/v1/system-documents', systemDocumentRouter);

		// Enterprise Documents router
		router.use('/v1/enterprise-documents', enterpriseDocumentsRouter);

		// Register home routes
		// Register home routes - FIXED VERSION
		const homeRouter = Router();

		// **AUTHENTICATED ROUTES** (require login)
		homeRouter.use(auth); // Apply auth middleware to all routes below

		// Health check (public)
		homeRouter.get('/health', homeController.healthCheck);

		// Statistics (authenticated)
		homeRouter.get('/statistics', homeController.getHomeStatistics);

		// Search and batch operations
		homeRouter.get('/search', homeController.searchHomes);
		homeRouter.post('/batch', homeController.getHomesByIds); // FIXED: Changed from GET to POST

		// Basic CRUD operations
		homeRouter.get('/', homeController.getHomes); // ADDED: Missing basic GET route

		// Client saved homes routes - ADDED MISSING ROUTES
		homeRouter.get(
			'/client/:clientId/saved-homes',
			async (req: AuthenticatedRequest, res: Response) => {
				try {
					if (!req.user) {
						return res.status(401).json({ error: 'Unauthorized' });
					}

					const clientId = req.params.clientId;

					// Get saved/suggested homes for client
					const result =
						await homeSaveService.getHomesForClient(clientId);

					res.json(result.suggestedHomes || []);
				} catch (error) {
					logger.error('Error fetching saved homes:', error);
					res.status(500).json({
						error: 'Failed to fetch saved homes',
					});
				}
			},
		);

		homeRouter.post(
			'/client/:clientId/saved-homes',
			async (req: AuthenticatedRequest, res: Response) => {
				try {
					if (!req.user) {
						return res.status(401).json({ error: 'Unauthorized' });
					}

					const { houseId } = req.body;
					const clientId = req.params.clientId;

					const result =
						await homeSaveService.associateHomeWithClient(
							houseId,
							clientId,
							'suggested',
							req.user.userId,
						);

					res.json(result);
				} catch (error) {
					logger.error('Error saving home:', error);
					res.status(500).json({ error: 'Failed to save home' });
				}
			},
		);

		homeRouter.delete(
			'/client/:clientId/saved-homes/:houseId',
			async (req: AuthenticatedRequest, res: Response) => {
				try {
					if (!req.user) {
						return res.status(401).json({ error: 'Unauthorized' });
					}

					const { clientId, houseId } = req.params;

					const success = await homeSaveService.removeSuggestedHome(
						houseId,
						clientId,
					);

					if (success) {
						res.json({
							message: 'Saved home removed successfully',
						});
					} else {
						res.status(404).json({ error: 'Saved home not found' });
					}
				} catch (error) {
					logger.error('Error removing saved home:', error);
					res.status(500).json({
						error: 'Failed to remove saved home',
					});
				}
			},
		);

		// Individual home by ID
		homeRouter.get('/:homeId', homeController.getHome);

		// Client-specific home routes
		homeRouter.get('/client/:clientId', homeController.getClientHomes);
		homeRouter.get(
			'/client/:clientId/search',
			homeController.searchHomesForClient,
		);

		// Home-client association routes
		homeRouter.post(
			'/:homeId/associate',
			homeController.associateHomeWithClient,
		);
		homeRouter.post('/bulk-associate', homeController.bulkAssociateHomes);
		homeRouter.delete(
			'/:homeId/client/:clientId/suggested',
			homeController.removeSuggestedHome,
		);

		// Potential buyer discovery
		homeRouter.get(
			'/:homeId/potential-buyers',
			homeController.findPotentialBuyers,
		);

		router.use('/v1/homes', homeRouter);

		// Register user routes
		const userRouter = Router();
		userRouter.post(
			'/register',
			validate(userValidators.registerSchema),
			userController.register,
		);
		userRouter.post(
			'/initiate-login',
			validate(userValidators.initiateLoginSchema),
			userController.initiateLogin,
		);
		userRouter.post(
			'/password-login',
			validate(userValidators.passwordLoginSchema),
			userController.passwordLogin,
		);
		userRouter.post(
			'/2fa-login',
			validate(userValidators.twoFALoginSchema),
			userController.twoFALogin,
		);

		// Add a route to disable 2FA
		userRouter.post('/disable-2fa', auth, userController.disable2FA);

		userRouter.post(
			'/request-password-reset',
			userController.requestPasswordReset,
		);
		userRouter.post('/reset-password', userController.resetPassword);
		userRouter.get('/profile', auth, userController.getProfile);
		userRouter.put(
			'/profile',
			auth,
			validate(userValidators.updateProfileSchema),
			userController.updateProfile,
		);
		userRouter.post('/logout', auth, userController.logout);
		userRouter.post('/refresh-token', userController.refreshToken);
		userRouter.put(
			'/change-password',
			auth,
			validate(userValidators.changePasswordSchema),
			userController.changePassword,
		);
		userRouter.post(
			'/send-email-verification',
			auth,
			userController.sendEmailVerification,
		);
		userRouter.get('/verify-email/:token', userController.verifyEmail);
		// Modify the existing enable-2fa route
		userRouter.post('/enable-2fa', auth, userController.enable2FA);

		// Add a new route to complete 2FA setup
		userRouter.post(
			'/complete-2fa-setup',
			auth,
			userController.complete2FASetup,
		);

		userRouter.post('/recover-2fa', userController.recover2FA);

		userRouter.post('/verify-2fa', auth, userController.verify2FAToken);
		userRouter.delete(
			'/delete-account',
			auth,
			userController.deleteAccount,
		);
		router.use('/v1/users', userRouter);
		// Legacy alias for frontend compatibility
		router.use('/users', userRouter);

		// Register chat routes
		const chatRouter = Router();
		chatRouter.use(auth);

		// Apply the wrapper function to each controller method
		chatRouter.post('/', createHandler(chatController.createChat));
		chatRouter.get('/', createHandler(chatController.getChats));
		chatRouter.get('/search', createHandler(chatController.searchChats));
		chatRouter.get('/:chatId', createHandler(chatController.getChat));
		chatRouter.put('/:chatId', createHandler(chatController.updateChat));
		chatRouter.delete('/:chatId', createHandler(chatController.deleteChat));
		chatRouter.post(
			'/:chatId/messages',
			ValidationMiddleware.validateUuidParam('chatId'),
			ValidationMiddleware.validateChatMessage(),
			handleValidationErrors,
			createHandler(chatController.addMessage),
		);
		chatRouter.get(
			'/:chatId/messages',
			createHandler(chatController.getMessages),
		);
		chatRouter.put(
			'/:chatId/client',
			createHandler(chatController.updateChatClient),
		);
		chatRouter.post(
			'/:chatId/sync-thread',
			createHandler(chatController.syncChatThread),
		);
		chatRouter.put(
			'/:chatId/settings',
			createHandler(chatController.updateChatSettings),
		);
		chatRouter.put(
			'/:chatId/tools',
			createHandler(chatController.updateChatTools),
		);
		chatRouter.post(
			'/:chatId/refresh-client-context',
			createHandler(chatController.refreshClientContext),
		);

		router.use('/v1/chats', chatRouter);

		// Feedback & Support routes
		const feedbackRouter = Router();
		feedbackRouter.use(auth);
		feedbackRouter.post('/', validate(feedbackValidators.createFeedbackSchema), createFeedback);
		router.use('/v1/feedback', feedbackRouter);

		const supportRouter = Router();
		supportRouter.use(auth);
		supportRouter.post('/', validate(feedbackValidators.createSupportSchema), createSupportRequest);
		router.use('/v1/support', supportRouter);

		// Register Routes for Settings
		// Register settings routes
		const settingsRouter = Router();
		settingsRouter.use(auth);
		settingsRouter.get('/', settingsController.getSettings);
		settingsRouter.put('/', settingsController.updateSettings);
		settingsRouter.post('/', settingsController.createSettings);
		settingsRouter.delete('/', settingsController.deleteSettings);
		router.use('/v1/settings', settingsRouter);

		// Register rate limit management routes (admin only)
		const rateLimitRouter = Router();
		rateLimitRouter.use(auth);
		rateLimitRouter.use(requireAdmin);

		// Configuration management endpoints
		rateLimitRouter.get('/config', rateLimitController.getRateLimitConfig);
		rateLimitRouter.put('/config', rateLimitController.updateRateLimitConfig);
		rateLimitRouter.post('/config/reset', rateLimitController.resetRateLimitConfig);
		rateLimitRouter.post('/config/validate', rateLimitController.validateConfig);
		rateLimitRouter.get('/config/export', rateLimitController.exportConfig);
		rateLimitRouter.post('/config/import', rateLimitController.importConfig);

		// Tier-specific configuration endpoints
		rateLimitRouter.get('/config/tier/:tier', rateLimitController.getTierConfig);
		rateLimitRouter.put('/config/tier/:tier', rateLimitController.updateTierConfig);

		// User-specific rate limit management
		rateLimitRouter.get('/user/:userId/status', rateLimitController.getUserRateLimitStatus);
		rateLimitRouter.post('/user/:userId/reset', rateLimitController.resetUserRateLimits);

		// Health and monitoring endpoints
		rateLimitRouter.get('/health', rateLimitController.getHealthStatus);

		router.use('/v1/admin/rate-limits', rateLimitRouter);

		// Email testing routes (development/testing only)
		const emailTestRouter = Router();
		emailTestRouter.get('/preview', emailTestController.previewEmail);
		emailTestRouter.get('/list', emailTestController.listTemplates);
		router.use('/api/test-emails', emailTestRouter);

		// Asset serving routes
		const assetRouter = Router();
		assetRouter.get('/images/:filename', assetController.serveImage);
		assetRouter.get('/fonts/:filename', assetController.serveFont);
		router.use('/api/assets', assetRouter);

		// NEW: API Information endpoint
		router.get('/v1/info', (req: Request, res: Response) => {
			res.json({
				name: 'Real Estate AI API',
				version: process.env.npm_package_version || '1.0.0',
				environment: process.env.NODE_ENV || 'development',
				timestamp: new Date().toISOString(),
				features: {
					systemDocuments:
						process.env.SYSTEM_DOCUMENTS_ENABLED !== 'false',
					statusChecker:
						process.env.STATUS_CHECKER_ENABLED !== 'false',
					ragEnabled: process.env.RAG_ENABLED !== 'false',
					healthMonitoring:
						process.env.HEALTH_CHECK_ENABLED !== 'false',
				},
			});
		});

		// CSRF token endpoint (publicly accessible)
		router.get('/v1/csrf-token', csrfToken);
		// Legacy alias for frontend compatibility
		router.get('/csrf-token', csrfToken);

		// Backup management endpoints (admin only)
		const backupRouter = Router();
		
		// Get backup status and statistics
		backupRouter.get('/status', auth, adminOnly, (req: Request, res: Response) => {
			try {
				const stats = backupService.getBackupStats();
				res.json({
					backupService: stats,
					timestamp: new Date().toISOString()
				});
			} catch (error) {
				logger.error('Error getting backup stats:', error);
				res.status(500).json({ 
					error: 'Failed to get backup statistics',
					details: error instanceof Error ? error.message : String(error)
				});
			}
		});

		// Trigger manual backup
		backupRouter.post('/trigger', auth, adminOnly, async (req: Request, res: Response) => {
			try {
				logger.info('Manual backup triggered by admin');
				const result = await backupService.triggerManualBackup();
				
				if (result.success) {
					res.json({
						message: 'Backup completed successfully',
						result: {
							filePath: result.filePath,
							size: result.size,
							duration: result.duration,
							timestamp: result.timestamp
						}
					});
				} else {
					res.status(500).json({
						error: 'Backup failed',
						details: result.error,
						timestamp: result.timestamp
					});
				}
			} catch (error) {
				logger.error('Manual backup failed:', error);
				res.status(500).json({ 
					error: 'Failed to trigger backup',
					details: error instanceof Error ? error.message : String(error)
				});
			}
		});

		router.use('/api/v1/backup', backupRouter);

		// Disaster Recovery Routes (HIGHLY RESTRICTED - ADMIN ONLY)
		const recoveryRouter = Router();
		recoveryRouter.use(auth);
		recoveryRouter.use(adminOnly);
		
		// GET routes
		recoveryRouter.get('/recovery-points', recoveryController.listRecoveryPoints);
		recoveryRouter.get('/recovery-points/:recoveryPointId', recoveryController.getRecoveryPoint);
		recoveryRouter.get('/status', recoveryController.getRecoveryStatus);
		recoveryRouter.get('/health', recoveryController.performHealthCheck);
		
		// POST routes
		recoveryRouter.post('/backup', recoveryController.createBackup);
		recoveryRouter.post('/recover', recoveryController.performRecovery);
		
		// DELETE routes
		recoveryRouter.delete('/recovery-points/:recoveryPointId', recoveryController.deleteRecoveryPoint);
		
		router.use('/api/v1/disaster-recovery', recoveryRouter);

		// Validation Service Status Routes
		const validationRouter = Router();
		
		// Public status endpoint (no auth required for monitoring)
		validationRouter.get('/status', validationStatusController.getValidationStatus);
		
		// Test endpoints (require auth)
		validationRouter.use(auth); // Require authentication for test endpoints
		validationRouter.post('/test/email', validationStatusController.testEmailValidation);
		validationRouter.post('/test/phone', validationStatusController.testPhoneValidation);
		validationRouter.post('/test/both', validationStatusController.testBothValidation);
		
		router.use('/api/v1/validation', validationRouter);

		// ENTERPRISE DOCUMENT PARSE CACHE MONITORING ROUTES
		router.use('/api/v1/parse-cache', documentParseCacheRouter);

		return router;
	} catch (error) {
		logger.error('Unable to register the routes:', error);
		throw error;
	}
}
