import { hash, verify } from '@node-rs/argon2';
import { z } from 'zod';

// Argon2id con parámetros recomendados por OWASP (m=19 MiB, t=2, p=1).
const OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (plain: string) => hash(plain, OPTIONS);

export async function verifyPassword(hashValue: string | null | undefined, plain: string): Promise<boolean> {
  if (!hashValue) {
    // Igualar tiempos para no revelar si el usuario existe.
    await hash(plain, OPTIONS);
    return false;
  }
  try {
    return await verify(hashValue, plain);
  } catch {
    return false;
  }
}

export const passwordSchema = z
  .string()
  .min(10, 'La contraseña debe tener al menos 10 caracteres')
  .max(128)
  .refine((v) => /[A-Za-zÀ-ÿ]/.test(v) && /\d/.test(v), 'La contraseña debe incluir letras y números');
