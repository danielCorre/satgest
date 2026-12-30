import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';

/**
 * CORS para la web publicada en otro dominio (GitHub Pages). Solo se responde a los orígenes
 * autorizados (APP_URL y CORS_ORIGINS); al resto el navegador les bloquea la respuesta.
 */
export function cors(req: Request, res: Response, next: NextFunction) {
  const origin = req.get('origin');
  if (!origin || !env.corsOrigins.includes(origin)) return next();
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  res.vary('Origin');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE');
    res.setHeader('Access-Control-Allow-Headers', 'Accept,Authorization,Content-Type,X-CSRF-Token,X-Auth-Mode');
    res.setHeader('Access-Control-Max-Age', '600');
    return res.status(204).end();
  }
  next();
}
