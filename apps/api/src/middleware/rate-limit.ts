import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';

const handler = (_req: unknown, res: { status: (n: number) => { json: (b: unknown) => void } }) =>
  res.status(429).json({ error: { message: 'Demasiadas peticiones. Espere unos minutos.', code: 'TOO_MANY' } });

const make = (windowMs: number, limit: number, skipSuccessfulRequests = false) =>
  rateLimit({ windowMs, limit: env.isTest ? 10_000 : limit, standardHeaders: 'draft-8', legacyHeaders: false, skipSuccessfulRequests, handler });

/**
 * Inicio de sesión: 20 intentos fallidos por IP cada 15 minutos (además del bloqueo por cuenta).
 * Los accesos correctos no cuentan, para no bloquear a todo un taller que sale por la misma IP.
 */
export const loginLimiter = make(15 * 60_000, 20, true);
/** Recuperación de contraseña. */
export const passwordResetLimiter = make(60 * 60_000, 10);
/** Consulta pública de tickets por número + código. */
export const publicLimiter = make(15 * 60_000, 60);
/** Envíos del formulario público de entrada de tickets: 10 por IP y hora. */
export const intakeLimiter = make(60 * 60_000, 10);
/** Límite general de la API. */
export const apiLimiter = make(60_000, 600);
