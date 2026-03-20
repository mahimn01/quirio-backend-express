import * as http from 'http';
import { AddressInfo } from 'net';
import App from './App';
import logger from './lib/logger';

const app: App = new App();
const server: http.Server = app.httpServer;

function serverError(error: NodeJS.ErrnoException): void {
	if (error.syscall !== 'listen') {
		throw error;
	}
	// handle specific error codes here.
	throw error;
}

function serverListening(): void {
	const addressInfo: AddressInfo = server.address() as AddressInfo;
	logger.info(
		`Listening on ${addressInfo.address}:${process.env.PORT || 8080}`,
	);
}

// Readiness gate: return 503 for non-health routes until init() completes.
// Health endpoints (/health/basic, /api/health/basic) are mounted in the App
// constructor and matched BEFORE this middleware, so probes always pass.
let appReady = false;
app.express.use((_req: any, res: any, next: any) => {
	if (appReady) return next();
	res.status(503).json({ error: 'Service is starting up, please retry in a few seconds' });
});

// Start listening immediately so Cloud Run health probes pass
app.express.set('port', process.env.PORT || 8080);
server.on('error', serverError);
server.on('listening', serverListening);
server.listen(process.env.PORT || 8080);

// Initialize the application asynchronously (DB connections, routes, services)
app.init()
	.then(() => {
		appReady = true;
		logger.info('Application fully initialized and ready to serve traffic');
	})
	.catch((err: Error) => {
		logger.error('Application initialization failed:', err);
		// Exit so Cloud Run restarts the container
		process.exit(1);
	});

process.on('unhandledRejection', (reason: Error) => {
	logger.error('Unhandled Promise Rejection: reason:', reason.message);
	logger.error(reason.stack);
	// application specific logging, throwing an error, or other logic here
});
