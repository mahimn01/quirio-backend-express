import Joi from 'joi';

const noteSchema = Joi.object({
  date: Joi.date().required(),
  content: Joi.string().required(),
  author: Joi.string().required(),
  category: Joi.string().allow(null, '').optional(), // Allow any string value for flexibility
});

const preferencesSchema = Joi.object({
  propertyTypes: Joi.array().items(
    Joi.object({
      type: Joi.string().valid(
        'Single Family',
        'Condo',
        'Townhouse',
        'Multi-Family',
        'Luxury Estate',
        'Vacant Land',
        'Commercial'
      ),
      importance: Joi.string().valid('Must Have', 'Nice to Have', 'Not Important'),
    })
  ).optional(),
  locations: Joi.array().items(
    Joi.object({
      area: Joi.string(),
      importance: Joi.string().valid('Must Have', 'Nice to Have', 'Not Important'),
    })
  ).optional(),
  features: Joi.object().pattern(
    Joi.string(),
    Joi.string().valid('Must Have', 'Nice to Have', 'Not Important')
  ).optional(),
  stylePreferences: Joi.array().items(Joi.string()).optional(),
  communityFeatures: Joi.array().items(Joi.string()).optional(),
  dealBreakers: Joi.array().items(Joi.string()).optional(),
});

const clientValidators = {
  createClientSchema: Joi.object({
    fullName: Joi.string().required(),
    email: Joi.string().email().required(),
    phoneNumber: Joi.string().optional().allow(null, ''),
    clientType: Joi.string()
      .valid('Current Buyer', 'Current Seller', 'Unactive', 'Past Client')
      .required(),
    birthDate: Joi.date().iso().optional().allow(null), // Allows 'YYYY-MM-DD' format, optional, and allows null
    annualIncome: Joi.number().precision(2).allow(null),
    creditScore: Joi.number().integer().min(300).max(850).allow(null),
    employmentStatus: Joi.string().allow(null, ''),
    desiredPropertyType: Joi.string().allow(null, ''),
    budgetMin: Joi.number().positive().allow(null),
    budgetMax: Joi.number().positive().allow(null),
    preferredLocations: Joi.array().items(Joi.string()).allow(null),
    desiredBedrooms: Joi.number().integer().positive().allow(null),
    desiredBathrooms: Joi.number().integer().positive().allow(null),
    desiredGarageSpaces: Joi.number().integer().positive().allow(null),
    desiredStories: Joi.number().integer().positive().allow(null),
    desiredLivingAreaMin: Joi.number().positive().allow(null),
    desiredLivingAreaMax: Joi.number().positive().allow(null),
    desiredLotSizeMin: Joi.number().positive().allow(null),
    desiredLotSizeMax: Joi.number().positive().allow(null),
    otherPreferences: Joi.object().allow(null),
    currentStage: Joi.string().allow(null, ''),
    buyerPreferences: preferencesSchema.optional(),
    notes: Joi.array().items(noteSchema).optional(),
    // New home-related properties
    // Can be UUID (homes in our system) or address string (external properties)
    homeBeingSold: Joi.string().allow(null, '').optional(),
    currentHome: Joi.string().allow(null, '').optional(),
    isSellingCurrentHome: Joi.boolean().allow(null).optional(),
  }),

  updateClientSchema: Joi.object({
    fullName: Joi.string(),
    email: Joi.string().email(),
    phoneNumber: Joi.string().optional().allow(null, ''),
    clientType: Joi.string().valid('Current Buyer', 'Current Seller', 'Unactive', 'Past Client'),
    birthDate: Joi.date().iso().optional().allow(null),
    annualIncome: Joi.number().precision(2).allow(null),
    creditScore: Joi.number().integer().min(300).max(850).allow(null),
    employmentStatus: Joi.string().allow(null, ''),
    desiredPropertyType: Joi.string().allow(null, ''),
    budgetMin: Joi.number().positive().allow(null),
    budgetMax: Joi.number().positive().allow(null),
    preferredLocations: Joi.array().items(Joi.string()).allow(null),
    desiredBedrooms: Joi.number().integer().positive().allow(null),
    desiredBathrooms: Joi.number().integer().positive().allow(null),
    desiredGarageSpaces: Joi.number().integer().positive().allow(null),
    desiredStories: Joi.number().integer().positive().allow(null),
    desiredLivingAreaMin: Joi.number().positive().allow(null),
    desiredLivingAreaMax: Joi.number().positive().allow(null),
    desiredLotSizeMin: Joi.number().positive().allow(null),
    desiredLotSizeMax: Joi.number().positive().allow(null),
    otherPreferences: Joi.object().allow(null),
    currentStage: Joi.string().allow(null, ''),
    buyerPreferences: preferencesSchema.optional(),
    notes: Joi.array().items(noteSchema).optional(),
    // New home-related properties
    // Can be UUID (homes in our system) or address string (external properties)
    homeBeingSold: Joi.string().allow(null, '').optional(),
    currentHome: Joi.string().allow(null, '').optional(),
    isSellingCurrentHome: Joi.boolean().allow(null).optional(),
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