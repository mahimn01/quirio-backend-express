import Joi from 'joi';

interface DocumentValidators {
	uploadDocumentSchema: Joi.ObjectSchema;
	updateDocumentSchema: Joi.ObjectSchema;
	updatePermissionsSchema: Joi.ObjectSchema;
}

const documentValidators: DocumentValidators = {
	uploadDocumentSchema: Joi.object({
		name: Joi.string().required(),
		documentType: Joi.string().required(),
		clientId: Joi.string().uuid().allow(null),
		homeId: Joi.string().uuid().allow(null),
	}),

	updateDocumentSchema: Joi.object({
		name: Joi.string(),
		documentType: Joi.string(),
		clientId: Joi.string().uuid().allow(null),
		homeId: Joi.string().uuid().allow(null),
	}),

	updatePermissionsSchema: Joi.object({
		accessPermissions: Joi.object({
			read: Joi.array().items(Joi.string().uuid()),
			write: Joi.array().items(Joi.string().uuid()),
			delete: Joi.array().items(Joi.string().uuid()),
		}).required(),
	}),
};

export default documentValidators;
