import Joi from 'joi';

interface SettingsValidators {
  updateSettingsSchema: Joi.ObjectSchema;
  createSettingsSchema: Joi.ObjectSchema;
}

const settingsValidators: SettingsValidators = {
  updateSettingsSchema: Joi.object({
    appearanceSettings: Joi.object({
      theme: Joi.string().valid('light', 'dark').required(),
    }).optional(),

    notificationSettings: Joi.object({
      generalNotifications: Joi.string().valid('all', 'direct', 'none').required(),
      emailNotifications: Joi.object({
        communicationEmails: Joi.boolean().required(),
        marketingEmails: Joi.boolean().required(),
        socialEmails: Joi.boolean().required(),
        securityEmails: Joi.boolean().required(),
      }).required(),
      mobileNotifications: Joi.object({
        notifyForAll: Joi.boolean().required(),
        notifyForDirect: Joi.boolean().required(),
        notifyForNone: Joi.boolean().required(),
      }).required(),
    }).min(1),

    emailPreferences: Joi.object({
      communicationEmails: Joi.boolean().required(),
      marketingEmails: Joi.boolean().required(),
      socialEmails: Joi.boolean().required(),
      securityEmails: Joi.boolean().required(),
    }).optional(),

    mobileSettings: Joi.object({
      theme: Joi.string().valid('light', 'dark').required(),
      notificationPreferences: Joi.string().valid('all', 'direct', 'none').required(),
    }).optional(),
  }).min(1),

  createSettingsSchema: Joi.object({
    userId: Joi.string().uuid().required(),
    appearanceSettings: Joi.object({
      theme: Joi.string().valid('light', 'dark').required(),
    }).optional(),

    notificationSettings: Joi.object({
      generalNotifications: Joi.string().valid('all', 'direct', 'none').required(),
      emailNotifications: Joi.object({
        communicationEmails: Joi.boolean().required(),
        marketingEmails: Joi.boolean().required(),
        socialEmails: Joi.boolean().required(),
        securityEmails: Joi.boolean().required(),
      }).required(),
      mobileNotifications: Joi.object({
        notifyForAll: Joi.boolean().required(),
        notifyForDirect: Joi.boolean().required(),
        notifyForNone: Joi.boolean().required(),
      }).required(),
    }).optional(),

    emailPreferences: Joi.object({
      communicationEmails: Joi.boolean().required(),
      marketingEmails: Joi.boolean().required(),
      socialEmails: Joi.boolean().required(),
      securityEmails: Joi.boolean().required(),
    }).optional(),

    mobileSettings: Joi.object({
      theme: Joi.string().valid('light', 'dark').required(),
      notificationPreferences: Joi.string().valid('all', 'direct', 'none').required(),
    }).optional(),
  }),
};

export default settingsValidators;