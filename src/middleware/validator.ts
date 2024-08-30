import { Request, Response, NextFunction } from 'express';
import Joi from 'joi';

type ValidationType = 'body' | 'query';

const validate = (schema: Joi.ObjectSchema, type: ValidationType = 'body') => {
	return (req: Request, res: Response, next: NextFunction): void => {
		const toValidate = type === 'body' ? req.body : req.query;
		const { error } = schema.validate(toValidate);
		if (error) {
			res.status(400).json({ error: error.details[0].message });
			return;
		}
		next();
	};
};

export default validate;
