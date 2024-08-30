import * as crypto from 'crypto';

const algorithm: crypto.CipherGCMTypes = 'aes-256-gcm';
const iterations = 2145;
const keylen = 32;
const digest = 'sha512';

function encrypt(data: string, secretKey: string): string {
	const inputEncoding = 'utf8';
	const outputEncoding = 'base64';

	const salt = crypto.randomBytes(64);
	const iv = crypto.randomBytes(12);

	const key: Buffer = crypto.pbkdf2Sync(
		secretKey,
		salt,
		iterations,
		keylen,
		digest,
	);
	const cipher = crypto.createCipheriv(algorithm, key, iv);

	const encrypted = Buffer.concat([
		cipher.update(data, inputEncoding),
		cipher.final(),
	]);

	const tag = cipher.getAuthTag();

	// Combine salt, iv, tag, and encrypted data
	return Buffer.concat([salt, iv, tag, encrypted]).toString(outputEncoding);
}

function decrypt(encryptedData: string, secretKey: string): string {
	const inputEncoding = 'base64';
	const outputEncoding = 'utf8';

	const buffer = Buffer.from(encryptedData, inputEncoding);

	const salt = buffer.subarray(0, 64);
	const iv = buffer.subarray(64, 76);
	const tag = buffer.subarray(76, 92);
	const encrypted = buffer.subarray(92);

	const key = crypto.pbkdf2Sync(secretKey, salt, iterations, keylen, digest);
	const decipher = crypto.createDecipheriv(algorithm, key, iv);

	decipher.setAuthTag(tag);

	const decrypted = Buffer.concat([
		decipher.update(encrypted),
		decipher.final(),
	]);

	return decrypted.toString(outputEncoding);
}

export { encrypt, decrypt };
