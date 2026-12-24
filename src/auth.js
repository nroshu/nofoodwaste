// Passwords are stored only as salted scrypt hashes. Session tokens are stored only as SHA-256 hashes.
import { scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';

export function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(String(password), salt, 64).toString('hex')}`;
}

export function checkPassword(password, stored) {
  // Always do the work, so a missing account takes as long as a wrong password.
  const [saltHex, hashHex] = (stored || `${'00'.repeat(16)}:${'00'.repeat(64)}`).split(':');
  const got = scryptSync(String(password), Buffer.from(saltHex, 'hex'), 64);
  return timingSafeEqual(got, Buffer.from(hashHex, 'hex')) && Boolean(stored);
}

export const newToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256 = (s) => createHash('sha256').update(String(s)).digest('hex');

export const normalizeVehicle = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function driverPassword(vehicleNumber) {
  const m = /(\d{4})$/.exec(normalizeVehicle(vehicleNumber));
  return m ? m[1] : null;
}
