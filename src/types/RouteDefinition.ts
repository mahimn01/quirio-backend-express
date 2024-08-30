import { Request, Response, NextFunction, RequestHandler } from 'express';
import { Home } from '../models/home.model';

export interface RouteDefinition {
	path: string;
	method: 'get' | 'post' | 'put' | 'patch' | 'delete' | 'options';
	handler: (req: Request, res: Response, next: NextFunction) => void;
	middleware?: RequestHandler | RequestHandler[];
}

export interface FormattedHome
	extends Omit<
		Home,
		| 'price'
		| 'bathrooms'
		| 'lotSize'
		| 'propertyTaxes'
		| 'hoaFees'
		| 'latitude'
		| 'longitude'
	> {
	price: string;
	bathrooms: string;
	lotSize?: string;
	propertyTaxes?: string;
	hoaFees?: string;
	latitude?: string;
	longitude?: string;
}
