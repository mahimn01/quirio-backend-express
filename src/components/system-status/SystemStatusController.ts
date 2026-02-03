import { NextFunction, Request, Response } from 'express';
import * as os from 'os';
import * as process from 'process';
import { StatusCodes } from 'http-status-codes';
import ApiError from '../../abstractions/ApiError';
import BaseController from '../BaseController';
import {
	IServerTimeResponse,
	IResourceUsageResponse,
	IProcessInfoResponse,
	ISystemInfoResponse,
} from './SystemStatusTypes';
import { RouteDefinition } from '../../types/RouteDefinition';
import { sequelize } from '../../config/database';

interface IHealthCheckResponse {
	status: 'UP' | 'DOWN' | 'DEGRADED';
	timestamp: string;
	message?: string;
	checks?: {
		database?: 'connected' | 'disconnected' | 'error';
		// Add other critical service checks here
	};
}

export default class SystemStatusController extends BaseController {
	public basePath = 'system';

	public routes(): RouteDefinition[] {
		return [
			{
				path: '/info',
				method: 'get',
				handler: this.getSystemInfo.bind(this),
			},
			{
				path: '/time',
				method: 'get',
				handler: this.getServerTime.bind(this),
			},
			{
				path: '/usage',
				method: 'get',
				handler: this.getResourceUsage.bind(this),
			},
			{
				path: '/process',
				method: 'get',
				handler: this.getProcessInfo.bind(this),
			},
			{
				// NEW HEALTH CHECK ROUTE
				path: '/health',
				method: 'get',
				handler: this.getHealthStatus.bind(this),
			},
			{
				path: '/error',
				method: 'get',
				handler: this.getError.bind(this),
			},
			{ path: '/', method: 'post', handler: this.getError.bind(this) },
			{ path: '/', method: 'put', handler: this.getError.bind(this) },
			{ path: '/', method: 'patch', handler: this.getError.bind(this) },
			{ path: '/', method: 'delete', handler: this.getError.bind(this) },
		];
	}

	// NEW HEALTH CHECK HANDLER
	public async getHealthStatus(
		req: Request,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			const healthResponse: IHealthCheckResponse = {
				// Use the interface
				status: 'UP',
				timestamp: new Date().toISOString(),
				checks: {},
			};

			// 1. Check Database Connectivity (Critical for most backends)
			try {
				await sequelize.authenticate(); // Attempt to connect to the database
				healthResponse.checks!.database = 'connected';
			} catch (dbError) {
				console.error(
					'[HealthCheck] Database connection failed:',
					dbError,
				);
				healthResponse.status = 'DEGRADED'; // Or 'DOWN' if DB is absolutely essential for any operation
				healthResponse.checks!.database = 'disconnected';
				// For Kubernetes probes, even if DB is down, you might want to return 200 OK
				// if the app can still serve some minimal functionality or report its status.
				// However, for readiness, if DB is required, a 503 might be more appropriate.
				// For liveness, as long as the process is running, a 200 might be fine.
				// Let's keep it simple for now and have the app itself report UP but with a degraded check.
			}

			// 2. Add other critical service checks here (e.g., Qdrant, external APIs if vital)
			// Example:
			// try {
			//   // const qdrantHealthy = await qdrantClient.healthCheck(); // Fictional method
			//   // if (!qdrantHealthy) throw new Error('Qdrant unhealthy');
			//   healthResponse.checks.qdrant = 'connected';
			// } catch (qdrantError) {
			//   console.error('[HealthCheck] Qdrant connection failed:', qdrantError);
			//   healthResponse.status = 'DEGRADED';
			//   healthResponse.checks.qdrant = 'disconnected';
			// }

			// Determine overall status and HTTP response code
			if (healthResponse.status === 'DOWN') {
				res.status(StatusCodes.SERVICE_UNAVAILABLE).json(
					healthResponse,
				);
			} else {
				// For DEGRADED or UP, we still return 200 OK for Kubernetes probes
				// The detailed 'checks' field gives more insight.
				res.status(StatusCodes.OK).json(healthResponse);
			}
			// No super.send(res) as we are directly sending the response.
		} catch (error) {
			// Catch any unexpected errors within the health check handler itself
			console.error('[HealthCheck] Unexpected error:', error);
			const errorResponse: IHealthCheckResponse = {
				status: 'DOWN',
				timestamp: new Date().toISOString(),
				message: 'Health check internal error',
			};
			res.status(StatusCodes.INTERNAL_SERVER_ERROR).json(errorResponse);
			// next(error); // Optionally pass to global error handler, but for health check, direct response is common.
		}
	}

	public getSystemInfo(
		req: Request,
		res: Response,
		next: NextFunction,
	): void {
		try {
			const response: ISystemInfoResponse = {
				cpus: os.cpus(),
				network: os.networkInterfaces(),
				os: {
					platform: process.platform,
					version: os.release(),
					totalMemory: os.totalmem(),
					uptime: os.uptime(),
				},
				currentUser: os.userInfo(),
			};
			res.locals.data = response;
			super.send(res);
		} catch (err) {
			next(err);
		}
	}

	public getError(req: Request, res: Response, next: NextFunction): void {
		try {
			throw new ApiError('Bad Request', StatusCodes.BAD_REQUEST);
		} catch (error) {
			next(error);
		}
	}

	public getServerTime(
		req: Request,
		res: Response,
		next: NextFunction,
	): void {
		try {
			const now: Date = new Date();
			const utc: Date = new Date(
				now.getTime() + now.getTimezoneOffset() * 60000,
			);
			const time: IServerTimeResponse = { utc, date: now };
			res.locals.data = time;
			super.send(res);
		} catch (error) {
			next(error);
		}
	}

	public getResourceUsage(
		req: Request,
		res: Response,
		next: NextFunction,
	): void {
		try {
			const totalMem: number = os.totalmem();
			const freeMem: number = os.freemem();
			const response: IResourceUsageResponse = {
				processMemory: process.memoryUsage(),
				systemMemory: {
					free: freeMem,
					total: totalMem,
					percentFree: Math.round((freeMem / totalMem) * 100),
				},
				processCpu: process.cpuUsage(),
				systemCpu: os.cpus(),
			};
			res.locals.data = response;
			super.send(res);
		} catch (err) {
			next(err);
		}
	}

	public getProcessInfo(
		req: Request,
		res: Response,
		next: NextFunction,
	): void {
		try {
			const response: IProcessInfoResponse = {
				procCpu: process.cpuUsage(),
				memUsage: process.memoryUsage(),
				env: process.env,
				pid: process.pid,
				uptime: process.uptime(),
				applicationVersion: process.version,
				nodeDependencyVersions: process.versions,
			};
			res.locals.data = response;
			super.send(res);
		} catch (err) {
			next(err);
		}
	}
}
