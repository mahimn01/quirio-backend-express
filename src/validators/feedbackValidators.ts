import Joi from 'joi';

const createFeedbackSchema = Joi.object({
  subject: Joi.string().max(200).allow('', null),
  message: Joi.string().min(5).max(5000).required(),
  category: Joi.string().valid('bug', 'feature', 'ui', 'performance', 'data', 'other').allow(null),
  contactEmail: Joi.string().email().allow('', null),
  contactPhone: Joi.string().max(50).allow('', null),
  metadata: Joi.object().unknown(true).optional(),
});

const createSupportSchema = Joi.object({
  subject: Joi.string().max(200).required(),
  message: Joi.string().min(5).max(5000).required(),
  urgency: Joi.string().valid('low', 'medium', 'high').default('low'),
  contactEmail: Joi.string().email().allow('', null),
  contactPhone: Joi.string().max(50).allow('', null),
  metadata: Joi.object().unknown(true).optional(),
});

export default {
  createFeedbackSchema,
  createSupportSchema,
};
