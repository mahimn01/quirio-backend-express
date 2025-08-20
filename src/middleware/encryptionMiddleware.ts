import { Model } from 'sequelize-typescript';
import encryptionService from '../services/encryptionService';
import logger from '../lib/logger';

/**
 * Configuration for field-level encryption
 */
type EncryptionConfig = Record<string, {
        fields: string[];
        enabled: boolean;
    }>;

/**
 * Define which fields should be encrypted for each model
 */
export const encryptionConfig: EncryptionConfig = {
    User: {
        fields: ['phoneNumber'], // Encrypt PII - removed email for login compatibility
        enabled: true
    },
    Client: {
        fields: ['phoneNumber', 'fullName'], // Encrypt PII - removed email only due to corruption issues
        enabled: true
    }
};

/**
 * Sequelize hook to encrypt data before saving to database
 */
export const beforeCreateHook = async (instance: any, options: any) => {
    const modelName = instance.constructor.name;
    const config = encryptionConfig[modelName];
    
    if (!config || !config.enabled) {
        return;
    }
    
    try {
        for (const field of config.fields) {
            const value = instance.getDataValue(field);
            // Only encrypt non-empty, non-null values
            if (value && value.trim() !== '' && !encryptionService.isEncrypted(value)) {
                const encrypted = encryptionService.encrypt(value);
                instance.setDataValue(field, encrypted);
                logger.debug(`Encrypted field ${field} for ${modelName}`);
            } else if (value === '' || value === undefined) {
                // Set empty strings and undefined to null for proper database handling
                instance.setDataValue(field, null);
                logger.debug(`Set empty ${field} to null for ${modelName}`);
            }
        }
    } catch (error) {
        logger.error(`Encryption failed in beforeCreate for ${modelName}:`, error);
        throw error;
    }
};

/**
 * Sequelize hook to encrypt data before updating in database
 */
export const beforeUpdateHook = async (instance: any, options: any) => {
    const modelName = instance.constructor.name;
    const config = encryptionConfig[modelName];
    
    if (!config || !config.enabled) {
        return;
    }
    
    try {
        for (const field of config.fields) {
            if (instance.changed(field)) {
                const value = instance.getDataValue(field);
                // Only encrypt non-empty, non-null values
                if (value && value.trim() !== '' && !encryptionService.isEncrypted(value)) {
                    const encrypted = encryptionService.encrypt(value);
                    instance.setDataValue(field, encrypted);
                    logger.debug(`Encrypted field ${field} for ${modelName} update`);
                } else if (value === '' || value === undefined) {
                    // Set empty strings and undefined to null for proper database handling
                    instance.setDataValue(field, null);
                    logger.debug(`Set empty ${field} to null for ${modelName} update`);
                }
            }
        }
    } catch (error) {
        logger.error(`Encryption failed in beforeUpdate for ${modelName}:`, error);
        throw error;
    }
};

/**
 * Sequelize hook to decrypt data after reading from database
 */
export const afterFindHook = async (instances: any, options: any) => {
    if (!instances) return;
    
    const instanceArray = Array.isArray(instances) ? instances : [instances];
    
    for (const instance of instanceArray) {
        if (!instance || typeof instance.getDataValue !== 'function') continue;
        
        const modelName = instance.constructor.name;
        const config = encryptionConfig[modelName];
        
        if (!config || !config.enabled) {
            continue;
        }
        
        for (const field of config.fields) {
            try {
                const value = instance.getDataValue(field);
                if (value && encryptionService.isEncrypted(value)) {
                    const decrypted = encryptionService.decrypt(value);
                    instance.setDataValue(field, decrypted);
                    logger.debug(`Decrypted field ${field} for ${modelName}`);
                }
            } catch (error) {
                logger.error(`Decryption failed for field ${field} in ${modelName}:`, error);
                // CRITICAL: Never send encrypted data to frontend - use safe fallback
                instance.setDataValue(field, '[DECRYPTION_ERROR]');
                logger.warn(`Set ${field} to safe fallback value due to decryption failure`);
            }
        }
    }
};

/**
 * Express middleware to encrypt request data
 */
export const encryptRequestMiddleware = (fields: string[]) => {
    return (req: any, res: any, next: any) => {
        try {
            if (req.body && typeof req.body === 'object') {
                req.body = encryptionService.encryptFields(req.body, fields);
            }
            next();
        } catch (error) {
            logger.error('Request encryption middleware failed:', error);
            res.status(500).json({ error: 'Data processing error' });
        }
    };
};

/**
 * Express middleware to decrypt response data
 */
export const decryptResponseMiddleware = (fields: string[]) => {
    return (req: any, res: any, next: any) => {
        const originalJson = res.json;
        
        res.json = function(data: any) {
            try {
                if (data && typeof data === 'object') {
                    if (Array.isArray(data)) {
                        data = data.map(item => encryptionService.decryptFields(item, fields));
                    } else {
                        data = encryptionService.decryptFields(data, fields);
                    }
                }
            } catch (error) {
                logger.error('Response decryption middleware failed:', error);
                // Continue with original data if decryption fails
            }
            
            return originalJson.call(this, data);
        };
        
        next();
    };
};