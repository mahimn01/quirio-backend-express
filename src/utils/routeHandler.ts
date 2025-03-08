// utils/routeHandler.ts
import { Request, Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';

/**
 * Creates a properly typed Express route handler from authenticated controller methods
 */
export function createHandler(
  handler: (req: AuthenticatedRequest, res: Response, next?: NextFunction) => Promise<void> | void
) {
  return (req: Request, res: Response, next: NextFunction) => {
    // Auth middleware guarantees req.user exists, so casting is safe
    return handler(req as AuthenticatedRequest, res, next);
  };
}