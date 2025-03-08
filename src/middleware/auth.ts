// middleware/auth.ts
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import environment from '../config/environment';

// Make user non-optional since we guarantee it will exist after middleware runs
export interface AuthenticatedRequest extends Request {
  user: { userId: string };
}

// Separate token verification function that can be used anywhere
export function verifyToken(token: string): Promise<{ userId: string }> {
  return new Promise((resolve, reject) => {
    try {
      const decoded = jwt.verify(token, environment.JWT_SECRET) as { id: string };
      resolve({ userId: decoded.id });
    } catch (error) {
      reject(error);
    }
  });
}

// Express middleware for authentication
const auth = (
  req: Request,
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

    // Use the verification function
    verifyToken(token)
      .then(user => {
        (req as AuthenticatedRequest).user = user;
        console.log('User authenticated:', user);
        next();
      })
      .catch(error => {
        console.log('Auth middleware error:', error);
        res.status(401).send({ error: 'Unauthorized' });
      });
  } catch (error) {
    console.log('Auth middleware error:', error);
    res.status(401).send({ error: 'Unauthorized' });
  }
};

export default auth;