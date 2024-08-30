import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import environment from '../config/environment';

interface AuthenticatedRequest extends Request {
	user?: {
		userId: string;
	};
}
const auth = (
	req: AuthenticatedRequest,
	res: Response,
	next: NextFunction,
): void => {
	try {
		const authHeader = req.header('Authorization');
		console.log('Auth Header:', authHeader);
		console.log('Auth middleware accessed for route:', req.path);

		const token = authHeader?.replace('Bearer ', '');

		if (!token) {
			console.log('No token provided');
			throw new Error('No token provided');
		}

		const decoded = jwt.verify(token, environment.JWT_SECRET) as {
			id: string;
		};
		req.user = { userId: decoded.id };
		console.log('User authenticated:', req.user);
		next();
	} catch (error) {
		console.log('Auth middleware error:', error);
		res.status(401).send({ error: 'Unauthorized' });
	}
};

export default auth;
