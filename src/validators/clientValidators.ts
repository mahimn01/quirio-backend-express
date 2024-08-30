import Joi from 'joi';

interface ClientValidators {
	createClientSchema: Joi.ObjectSchema;
	updateClientSchema: Joi.ObjectSchema;
	suggestedHomeSchema: Joi.ObjectSchema;
	finalPickedHomeSchema: Joi.ObjectSchema;
}

const clientValidators: ClientValidators = {
	createClientSchema: Joi.object({
		fullName: Joi.string().required(),
		email: Joi.string().email().required(),
		phoneNumber: Joi.string().required(),
		annualIncome: Joi.number().positive().allow(null),
		creditScore: Joi.number().integer().min(300).max(850).allow(null),
		employmentStatus: Joi.string().allow(null, ''),
		desiredPropertyType: Joi.string().allow(null, ''),
		budgetMin: Joi.number().positive().allow(null),
		budgetMax: Joi.number().positive().allow(null),
		preferredLocations: Joi.array().items(Joi.string()).allow(null),
		desiredBedrooms: Joi.number().integer().positive().allow(null),
		desiredBathrooms: Joi.number().positive().allow(null),
		otherPreferences: Joi.object().allow(null),
		currentStage: Joi.string().allow(null, ''),
	}),

	updateClientSchema: Joi.object({
		fullName: Joi.string(),
		email: Joi.string().email(),
		phoneNumber: Joi.string(),
		annualIncome: Joi.number().positive().allow(null),
		creditScore: Joi.number().integer().min(300).max(850).allow(null),
		employmentStatus: Joi.string().allow(null, ''),
		desiredPropertyType: Joi.string().allow(null, ''),
		budgetMin: Joi.number().positive().allow(null),
		budgetMax: Joi.number().positive().allow(null),
		preferredLocations: Joi.array().items(Joi.string()).allow(null),
		desiredBedrooms: Joi.number().integer().positive().allow(null),
		desiredBathrooms: Joi.number().positive().allow(null),
		otherPreferences: Joi.object().allow(null),
		currentStage: Joi.string().allow(null, ''),
	}),

	suggestedHomeSchema: Joi.object({
		clientId: Joi.string().uuid().required(),
		homeId: Joi.string().uuid().required(),
	}),

	finalPickedHomeSchema: Joi.object({
		clientId: Joi.string().uuid().required(),
		homeId: Joi.string().uuid().required(),
	}),
};

export default clientValidators;
