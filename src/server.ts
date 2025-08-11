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

// Start listening immediately so basic health endpoints are available for probes
app.express.set('port', process.env.PORT || 8080);
server.on('error', serverError);
server.on('listening', serverListening);
server.listen(process.env.PORT || 8080);

// Initialize the application asynchronously (DB connections, routes, services)
app.init().catch((err: Error) => {
	logger.info('app.init error');
	logger.error(err.name);
	logger.error(err.message);
	logger.error(err.stack);
});

process.on('unhandledRejection', (reason: Error) => {
	logger.error('Unhandled Promise Rejection: reason:', reason.message);
	logger.error(reason.stack);
	// application specific logging, throwing an error, or other logic here
});
