import { Request, Response, NextFunction } from 'express';
import db from '../models';
import logger from '../lib/logger';

interface AuthenticatedRequest extends Request {
	user?: {
		userId: string;
		role?: string;
		isAdmin?: boolean;
	};
}

/**
 * Middleware to check if the authenticated user has admin permissions
 */
export const adminOnly = async (
	req: AuthenticatedRequest,
	res: Response,
	next: NextFunction
): Promise<void> => {
	try {
		// Check if user is authenticated
		if (!req.user || !req.user.userId) {
			res.status(401).json({ 
				error: 'Authentication required' 
			});
			return;
		}

		// Check if user has admin privileges
		const isAdmin = await checkUserAdminStatus(req.user.userId);
		
		if (!isAdmin) {
			logger.warn(`Non-admin user ${req.user.userId} attempted to access admin endpoint: ${req.path}`);
			res.status(403).json({ 
				error: 'Administrator privileges required' 
			});
			return;
		}

		// User is admin, proceed
		req.user.isAdmin = true;
		next();

	} catch (error) {
		logger.error('Error checking admin permissions:', error);
		res.status(500).json({ 
			error: 'Error verifying admin permissions' 
		});
	}
};

/**
 * Helper function to check if a user has admin status
 */
async function checkUserAdminStatus(userId: string): Promise<boolean> {
	try {
		const user = await db.User.findOne({
			where: { id: userId },
			attributes: ['id', 'role', 'isAdmin']
		});

		if (!user) {
			logger.warn(`User not found when checking admin status: ${userId}`);
			return false;
		}

		// Check both role-based and flag-based admin status
		const isRoleAdmin = user.role === 'admin' || user.role === 'administrator';
		const isFlagAdmin = user.isAdmin === true;

		return isRoleAdmin || isFlagAdmin;

	} catch (error) {
		logger.error(`Error checking admin status for user ${userId}:`, error);
		return false;
	}
}

/**
 * Middleware to check if user has super admin permissions (optional higher level)
 */
export const superAdminOnly = async (
	req: AuthenticatedRequest,
	res: Response,
	next: NextFunction
): Promise<void> => {
	try {
		if (!req.user || !req.user.userId) {
			res.status(401).json({ 
				error: 'Authentication required' 
			});
			return;
		}

		const isSuperAdmin = await checkUserSuperAdminStatus(req.user.userId);
		
		if (!isSuperAdmin) {
			logger.warn(`Non-super-admin user ${req.user.userId} attempted to access super admin endpoint: ${req.path}`);
			res.status(403).json({ 
				error: 'Super administrator privileges required' 
			});
			return;
		}

		req.user.isAdmin = true;
		next();

	} catch (error) {
		logger.error('Error checking super admin permissions:', error);
		res.status(500).json({ 
			error: 'Error verifying super admin permissions' 
		});
	}
};

/**
 * Helper function to check super admin status
 */
async function checkUserSuperAdminStatus(userId: string): Promise<boolean> {
	try {
		const user = await db.User.findOne({
			where: { id: userId },
			attributes: ['id', 'role']
		});

		if (!user) {
			return false;
		}

		// Only users with 'super_admin' role have super admin access
		return user.role === 'super_admin';

	} catch (error) {
		logger.error(`Error checking super admin status for user ${userId}:`, error);
		return false;
	}
}

/**
 * Middleware to check if user has admin OR owner permissions for a resource
 * Useful for endpoints where resource owners should also have access
 */
export const adminOrOwner = (resourceOwnerIdField: string = 'userId') => {
	return async (
		req: AuthenticatedRequest,
		res: Response,
		next: NextFunction
	): Promise<void> => {
		try {
			if (!req.user || !req.user.userId) {
				res.status(401).json({ 
					error: 'Authentication required' 
				});
				return;
			}

			// Check if user is admin
			const isAdmin = await checkUserAdminStatus(req.user.userId);
			
			if (isAdmin) {
				req.user.isAdmin = true;
				next();
				return;
			}

			// Check if user is the owner of the resource
			const resourceOwnerId = req.params[resourceOwnerIdField] || req.body[resourceOwnerIdField];
			
			if (resourceOwnerId === req.user.userId) {
				next();
				return;
			}

			// Neither admin nor owner
			res.status(403).json({ 
				error: 'Administrator privileges or resource ownership required' 
			});

		} catch (error) {
			logger.error('Error checking admin or owner permissions:', error);
			res.status(500).json({ 
				error: 'Error verifying permissions' 
			});
		}
	};
};

/**
 * Utility function to check admin status without middleware (for use in controllers)
 */
export async function isUserAdmin(userId: string): Promise<boolean> {
	return await checkUserAdminStatus(userId);
}

/**
 * Utility function to check super admin status without middleware
 */
export async function isUserSuperAdmin(userId: string): Promise<boolean> {
	return await checkUserSuperAdminStatus(userId);
}

export default {
	adminOnly,
	superAdminOnly,
	adminOrOwner,
	isUserAdmin,
	isUserSuperAdmin
};