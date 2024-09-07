import Joi from 'joi';

interface UserValidators {
	registerSchema: Joi.ObjectSchema;
	initiateLoginSchema: Joi.ObjectSchema;
	passwordLoginSchema: Joi.ObjectSchema;
	twoFALoginSchema: Joi.ObjectSchema;
	updateProfileSchema: Joi.ObjectSchema;
	changePasswordSchema: Joi.ObjectSchema;
	refreshTokenSchema: Joi.ObjectSchema;
	enable2FASchema: Joi.ObjectSchema;
	verify2FATokenSchema: Joi.ObjectSchema;
	requestPasswordResetSchema: Joi.ObjectSchema;
	resetPasswordSchema: Joi.ObjectSchema;
	verifyRecoveryCodeSchema: Joi.ObjectSchema;
}

const userValidators: UserValidators = {
	registerSchema: Joi.object({
		fullName: Joi.string().required(),
		email: Joi.string().email().required(),
		password: Joi.string().min(8).required(),
		phoneNumber: Joi.string().required(),
		licenseNumber: Joi.string().allow(''),
		agencyAffiliation: Joi.string().allow(''),
	}),

	initiateLoginSchema: Joi.object({
		email: Joi.string().email().required(),
	}),

	passwordLoginSchema: Joi.object({
		userId: Joi.string().uuid().required(),
		password: Joi.string().required(),
	}),

	twoFALoginSchema: Joi.object({
		userId: Joi.string().uuid().required(),
		twoFACode: Joi.string().required(),
	}),

	updateProfileSchema: Joi.object({
		fullName: Joi.string(),
		phoneNumber: Joi.string(),
		licenseNumber: Joi.string().allow(''),
		agencyAffiliation: Joi.string().allow(''),
	}),

	changePasswordSchema: Joi.object({
		currentPassword: Joi.string().required(),
		newPassword: Joi.string().min(8).required(),
	}),

	refreshTokenSchema: Joi.object({
		refreshToken: Joi.string().required(),
	}),

	verifyRecoveryCodeSchema: Joi.object({
		email: Joi.string().email().required(),
		recoveryCode: Joi.string().required(),
	}),

	// Update enable2FASchema to include recovery codes
	enable2FASchema: Joi.object({
  	// Empty object, as we're not sending any data from the frontend
	}),

	verify2FATokenSchema: Joi.object({
		token: Joi.string().required(),
	}),

	requestPasswordResetSchema: Joi.object({
		email: Joi.string().email().required(),
	}),

	resetPasswordSchema: Joi.object({
		token: Joi.string().required(),
		newPassword: Joi.string().min(8).required(),
	}),
};

export default userValidators;
