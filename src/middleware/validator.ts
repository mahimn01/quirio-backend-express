import { Request, Response, NextFunction } from 'express';
import Joi from 'joi';

type ValidationType = 'body' | 'query';

const validate = (schema: Joi.ObjectSchema, type: ValidationType = 'body') => {
	return (req: Request, res: Response, next: NextFunction): void => {
		const toValidate = type === 'body' ? req.body : req.query;
		const { error } = schema.validate(toValidate, { abortEarly: false });
		if (error) {
			const errorMessages = error.details
				.map((detail) => detail.message)
				.join(', ');
			res.status(400).json({ error: errorMessages });
			return;
		}
		next();
	};
};

export default validate;
