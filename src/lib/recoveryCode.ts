import crypto from 'crypto';
import bcrypt from 'bcryptjs';

export function generateRecoveryCodes(count = 10): string[] {
  return Array.from({ length: count }, () =>
    crypto.randomBytes(4).toString('hex').toUpperCase()
  );
}

export async function hashRecoveryCodes(codes: string[]): Promise<string[]> {
  return Promise.all(codes.map(code => bcrypt.hash(code, 10)));
}

export async function verifyRecoveryCode(hashedCodes: string[], inputCode: string): Promise<boolean> {
  for (const hashedCode of hashedCodes) {
    if (await bcrypt.compare(inputCode, hashedCode)) {
      return true;
    }
  }
  return false;
}
