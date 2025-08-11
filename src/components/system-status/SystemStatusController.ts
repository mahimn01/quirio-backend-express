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
import { getConnectionPoolStats } from '../../config/database';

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
				path: '/database',
				method: 'get',
				handler: this.getDatabaseHealth.bind(this),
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

	public getDatabaseHealth(
		req: Request,
		res: Response,
		next: NextFunction
	): void {
		try {
			const poolStats = getConnectionPoolStats();
			const environment = process.env.NODE_ENV || 'development';
			const maxConnections = environment === 'development' ? 300 : 250;
			const minConnections = environment === 'development' ? 20 : 15;
			
			const response = {
				health: poolStats.health,
				environment,
				connectionPool: {
					active: poolStats.using,
					available: poolStats.available,
					waiting: poolStats.waiting,
					total: poolStats.size,
					utilization: poolStats.utilization,
					configuration: {
						min: minConnections,
						max: maxConnections
					}
				},
				recommendations: this.getConnectionPoolRecommendations(poolStats),
				timestamp: new Date().toISOString()
			};

			res.locals.data = response;
			super.send(res);
		} catch (err) {
			next(err);
		}
	}

	private getConnectionPoolRecommendations(stats: ReturnType<typeof getConnectionPoolStats>): string[] {
		const recommendations: string[] = [];
		
		if (stats.health === 'critical') {
			recommendations.push('🔴 CRITICAL: High connection pool usage! Consider scaling or optimizing queries');
			if (stats.waiting > 10) {
				recommendations.push('⚠️ Many connections waiting - potential bottleneck detected');
			}
		} else if (stats.health === 'warning') {
			recommendations.push('🧡 WARNING: Elevated connection pool usage - monitor closely');
			if (stats.waiting > 5) {
				recommendations.push('💡 Some connections waiting - consider query optimization');
			}
		} else if (stats.health === 'good') {
			recommendations.push('💛 Connection pool usage is moderate - normal operations');
		} else {
			recommendations.push('💚 Excellent connection pool health - optimal performance');
		}
		
		const utilizationNum = parseInt(stats.utilization);
		if (utilizationNum > 80) {
			recommendations.push('📈 Consider increasing max pool size for better performance');
		} else if (utilizationNum < 20) {
			recommendations.push('📉 Pool may be oversized - consider reducing min connections');
		}
		
		return recommendations;
	}
}
