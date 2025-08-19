import crypto from 'crypto';
import environment from '../config/environment';
import logger from '../lib/logger';

/**
 * AES-256-GCM encryption service for sensitive user data
 * Provides field-level encryption for PII and sensitive information
 */
class EncryptionService {
    private readonly algorithm = 'aes-256-gcm';
    private readonly keyLength = 32; // 256 bits
    private readonly ivLength = 16; // 128 bits
    private readonly tagLength = 16; // 128 bits

    /**
     * Derive encryption key from master secret using PBKDF2
     */
    private deriveKey(salt: Buffer): Buffer {
        return crypto.pbkdf2Sync(
            environment.ENCRYPTION_SECRET,
            salt,
            100000, // iterations
            this.keyLength,
            'sha512'
        );
    }

    /**
     * Encrypt sensitive data using AES-256-GCM
     */
    encrypt(plaintext: string | null): string | null {
        if (!plaintext || plaintext.trim() === '') {
            return plaintext;
        }

        try {
            // Generate random salt and IV
            const salt = crypto.randomBytes(32);
            const iv = crypto.randomBytes(this.ivLength);
            
            // Derive key from master secret and salt
            const key = this.deriveKey(salt);
            
            // Create cipher with correct API for GCM mode
            const cipher = crypto.createCipheriv(this.algorithm, key, iv);
            
            // Encrypt the data
            let encrypted = cipher.update(plaintext, 'utf8', 'hex');
            encrypted += cipher.final('hex');
            
            // Get authentication tag
            const tag = cipher.getAuthTag();
            
            // Combine salt + iv + tag + encrypted data
            const combined = Buffer.concat([
                salt,
                iv, 
                tag,
                Buffer.from(encrypted, 'hex')
            ]);
            
            return combined.toString('base64');
            
        } catch (error) {
            logger.error('Encryption failed:', error);
            throw new Error('Failed to encrypt sensitive data');
        }
    }

    /**
     * Decrypt sensitive data using AES-256-GCM
     */
    decrypt(encryptedData: string | null): string | null {
        if (!encryptedData || encryptedData.trim() === '') {
            return encryptedData;
        }

        try {
            // Parse the combined data
            const combined = Buffer.from(encryptedData, 'base64');
            
            // Extract components
            const salt = combined.subarray(0, 32);
            const iv = combined.subarray(32, 32 + this.ivLength);
            const tag = combined.subarray(32 + this.ivLength, 32 + this.ivLength + this.tagLength);
            const encrypted = combined.subarray(32 + this.ivLength + this.tagLength);
            
            // Derive key from master secret and salt
            const key = this.deriveKey(salt);
            
            // Create decipher with correct API for GCM mode
            const decipher = crypto.createDecipheriv(this.algorithm, key, iv);
            decipher.setAuthTag(tag);
            
            // Decrypt the data
            let decrypted = decipher.update(encrypted, undefined, 'utf8');
            decrypted += decipher.final('utf8');
            
            return decrypted;
            
        } catch (error) {
            logger.error('Decryption failed:', error);
            throw new Error('Failed to decrypt sensitive data');
        }
    }

    /**
     * Encrypt multiple fields in an object
     */
    encryptFields(data: any, fields: string[]): any {
        if (!data || typeof data !== 'object') {
            return data;
        }

        const encrypted = { ...data };
        
        for (const field of fields) {
            if (encrypted[field] !== undefined && encrypted[field] !== null) {
                encrypted[field] = this.encrypt(String(encrypted[field]));
            }
        }
        
        return encrypted;
    }

    /**
     * Decrypt multiple fields in an object
     */
    decryptFields(data: any, fields: string[]): any {
        if (!data || typeof data !== 'object') {
            return data;
        }

        const decrypted = { ...data };
        
        for (const field of fields) {
            if (decrypted[field] !== undefined && decrypted[field] !== null) {
                decrypted[field] = this.decrypt(String(decrypted[field]));
            }
        }
        
        return decrypted;
    }

    /**
     * Check if data appears to be encrypted (base64 format with sufficient length)
     */
    isEncrypted(data: string | null): boolean {
        if (!data || data.length < 64) { // Minimum length for encrypted data
            return false;
        }
        
        try {
            // Check if it's valid base64
            const decoded = Buffer.from(data, 'base64').toString('base64');
            return decoded === data;
        } catch {
            return false;
        }
    }

    /**
     * Securely compare two potentially encrypted values
     */
    secureCompare(value1: string | null, value2: string | null): boolean {
        if (!value1 && !value2) return true;
        if (!value1 || !value2) return false;
        
        try {
            // If both are encrypted, decrypt and compare
            if (this.isEncrypted(value1) && this.isEncrypted(value2)) {
                const decrypted1 = this.decrypt(value1);
                const decrypted2 = this.decrypt(value2);
                return decrypted1 === decrypted2;
            }
            
            // If one is encrypted and one is not, decrypt the encrypted one
            if (this.isEncrypted(value1)) {
                return this.decrypt(value1) === value2;
            }
            
            if (this.isEncrypted(value2)) {
                return value1 === this.decrypt(value2);
            }
            
            // Both are plaintext
            return value1 === value2;
            
        } catch (error) {
            logger.error('Secure compare failed:', error);
            return false;
        }
    }
}

// Export singleton instance
export const encryptionService = new EncryptionService();
export default encryptionService;