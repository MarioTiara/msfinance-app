import bcrypt from "bcryptjs";

function getBcryptRounds(): number {
  return process.env.NODE_ENV === "test" ? 8 : 12;
}

export async function hashPassword(plainPassword: string): Promise<string> {
  return bcrypt.hash(plainPassword, getBcryptRounds());
}

export async function verifyPassword(
  plainPassword: string,
  passwordHash: string,
): Promise<boolean> {
  return bcrypt.compare(plainPassword, passwordHash);
}
