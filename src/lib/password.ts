// No l, I, 1, O or 0, so the password can be read out over the phone.
const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const LOWER = "abcdefghijkmnpqrstuvwxyz";
const DIGITS = "23456789";

function pick(from: string): string {
  const limit = 256 - (256 % from.length);
  const byte = new Uint8Array(1);
  do crypto.getRandomValues(byte);
  while (byte[0] >= limit);
  return from[byte[0] % from.length];
}

/** Four groups of four, such as `Kf7m-Qx3t-Rb9w-Hn4d`. Always has every kind of character. */
export function generatePassword(): string {
  return Array.from({ length: 4 }, () => pick(UPPER) + pick(LOWER) + pick(DIGITS) + pick(LOWER)).join("-");
}
