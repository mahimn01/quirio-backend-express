import Joi from 'joi';

interface HomeValidators {
	createHomeSchema: Joi.ObjectSchema;
	updateHomeSchema: Joi.ObjectSchema;
	getHomesQuerySchema: Joi.ObjectSchema;
}

const homeValidators: HomeValidators = {
	createHomeSchema: Joi.object({
		street: Joi.string().required(),
		city: Joi.string().required(),
		state: Joi.string().required(),
		zipCode: Joi.string().required(),
		price: Joi.number().positive().required(),
		squareFootage: Joi.number().positive().required(),
		bedrooms: Joi.number().integer().min(0).required(),
		bathrooms: Joi.number().min(0).required(),
		propertyType: Joi.string().required(),
		yearBuilt: Joi.number()
			.integer()
			.min(1800)
			.max(new Date().getFullYear())
			.required(),
		lotSize: Joi.number().positive().allow(null),
		stories: Joi.number().integer().min(1).allow(null),
		garage: Joi.object().allow(null),
		heatingCooling: Joi.string().allow(null, ''),
		architecturalStyle: Joi.string().allow(null, ''),
		schoolDistrict: Joi.string().allow(null, ''),
		propertyTaxes: Joi.number().min(0).allow(null),
		hoaFees: Joi.number().min(0).allow(null),
		specialFeatures: Joi.array().items(Joi.string()).allow(null),
		description: Joi.string().allow(null, ''),
		virtualTourLink: Joi.string().uri().allow(null, ''),
		latitude: Joi.number().min(-90).max(90).allow(null),
		longitude: Joi.number().min(-180).max(180).allow(null),
	}),

	updateHomeSchema: Joi.object({
		street: Joi.string(),
		city: Joi.string(),
		state: Joi.string(),
		zipCode: Joi.string(),
		price: Joi.number().positive(),
		squareFootage: Joi.number().positive(),
		bedrooms: Joi.number().integer().min(0),
		bathrooms: Joi.number().min(0),
		propertyType: Joi.string(),
		yearBuilt: Joi.number()
			.integer()
			.min(1800)
			.max(new Date().getFullYear()),
		lotSize: Joi.number().positive().allow(null),
		stories: Joi.number().integer().min(1).allow(null),
		garage: Joi.object().allow(null),
		heatingCooling: Joi.string().allow(null, ''),
		architecturalStyle: Joi.string().allow(null, ''),
		schoolDistrict: Joi.string().allow(null, ''),
		propertyTaxes: Joi.number().min(0).allow(null),
		hoaFees: Joi.number().min(0).allow(null),
		specialFeatures: Joi.array().items(Joi.string()).allow(null),
		status: Joi.string().valid('active', 'pending', 'sold'),
		description: Joi.string().allow(null, ''),
		virtualTourLink: Joi.string().uri().allow(null, ''),
		latitude: Joi.number().min(-90).max(90).allow(null),
		longitude: Joi.number().min(-180).max(180).allow(null),
	}),

	getHomesQuerySchema: Joi.object({
		minPrice: Joi.number().min(0),
		maxPrice: Joi.number().min(0),
		minBedrooms: Joi.number().integer().min(0),
		minBathrooms: Joi.number().min(0),
		propertyType: Joi.string(),
		city: Joi.string(),
		state: Joi.string(),
	}),
};

export default homeValidators;
