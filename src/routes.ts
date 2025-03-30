import { Router } from 'express';
import SystemStatusController from './components/system-status/SystemStatusController';
import { RouteDefinition } from './types/RouteDefinition';
import logger from './lib/logger';

// Import new controllers
import clientController from './controllers/clientController';
import documentController from './controllers/documentController';
import homeController from './controllers/homeController';
import userController from './controllers/userController';
import settingsController from './controllers/settingsController';
import { createHandler } from './utils/routeHandler';

// Import middleware
import auth from './middleware/auth';
import validate from './middleware/validator';
// import rateLimit from './middleware/rateLimiter';
import upload from './middleware/uploadMiddleware';

// Import validators
import clientValidators from './validators/clientValidators';
import documentValidators from './validators/documentValidators';
import homeValidators from './validators/homeValidators';
import userValidators from './validators/userValidators';
import chatController from './controllers/chatController'; // Add this import

function registerControllerRoutes(routes: RouteDefinition[]): Router {
	const controllerRouter = Router();
	routes.forEach((route, index) => {
		const middlewares = route.middleware
			? Array.isArray(route.middleware)
				? route.middleware
				: [route.middleware]
			: [];

		const method = route.method.toLowerCase();

		console.log(`Processing route ${index + 1}: ${method} ${route.path}`);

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

export default function registerRoutes(): Router {
	try {
		const router = Router();

		// Apply rate limiting to all routes, Not adding in Testing, may be added in future
		// router.use(rateLimit);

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
		router.put('/documents/:documentId/mark-system', documentController.markDocumentAsSystemDocument);

		// RAG-specific routes
		documentRouter.get('/rag', documentController.getRagDocuments);
		documentRouter.post('/rag/:documentId/enable', documentController.enableRagForDocument);
		documentRouter.post('/rag/:documentId/disable', documentController.disableRagForDocument);
		documentRouter.get('/rag/status/:documentId', documentController.getRagStatus);
		
		router.use('/v1/documents', documentRouter);

		// Register home routes
		const homeRouter = Router();
		homeRouter.get(
			'/',
			validate(homeValidators.getHomesQuerySchema, 'query'),
			homeController.getHomes,
		);
		homeRouter.get('/:homeId', homeController.getHome);
		homeRouter.use(auth);
		homeRouter.post(
			'/',
			auth,
			validate(homeValidators.createHomeSchema),
			homeController.createHome,
		);
		homeRouter.put(
			'/:homeId',
			auth,
			validate(homeValidators.updateHomeSchema),
			homeController.updateHome,
		);
		homeRouter.delete('/:homeId', auth, homeController.deleteHome);
		homeRouter.post(
			'/:homeId/images',
			auth,
			homeController.uploadHomeImages,
		);
		homeRouter.get(
			'/:homeId/market-analysis',
			auth,
			homeController.getHomeMarketAnalysis,
		);
		homeRouter.get(
			'/search/:clientId',
			auth,
			homeController.searchHomesForClient,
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

		// Register chat routes
		const chatRouter = Router();
		chatRouter.use(auth);
		
		// Apply the wrapper function to each controller method
		chatRouter.post('/', createHandler(chatController.createChat));
		chatRouter.get('/', createHandler(chatController.getChats));
		chatRouter.get('/search', createHandler(chatController.searchChats));
		chatRouter.get('/:chatId', createHandler(chatController.getChat)); // Fixed syntax error
		chatRouter.put('/:chatId', createHandler(chatController.updateChat));
		chatRouter.delete('/:chatId', createHandler(chatController.deleteChat));
		chatRouter.post('/:chatId/messages', createHandler(chatController.addMessage));
		chatRouter.get('/:chatId/messages', createHandler(chatController.getMessages));
		chatRouter.put('/:chatId/client', createHandler(chatController.updateChatClient));
		chatRouter.post('/:chatId/sync-thread', createHandler(chatController.syncChatThread));
		chatRouter.put('/:chatId/settings', createHandler(chatController.updateChatSettings));
		chatRouter.put('/:chatId/tools', createHandler(chatController.updateChatTools));
		chatRouter.post('/:chatId/refresh-client-context', createHandler(chatController.refreshClientContext));
		
		router.use('/v1/chats', chatRouter);
		
		// Register Routes for Settings
		// Register settings routes
		const settingsRouter = Router();
		settingsRouter.use(auth);
		settingsRouter.get('/', settingsController.getSettings);
		settingsRouter.put('/', settingsController.updateSettings);
		settingsRouter.post('/', settingsController.createSettings);
		settingsRouter.delete('/', settingsController.deleteSettings);
		router.use('/v1/settings', settingsRouter);

		return router;
	} catch (error) {
		logger.error('Unable to register the routes:', error);
		throw error;
	}
}
