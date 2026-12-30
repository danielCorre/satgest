import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { HttpError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { Prisma } from '../lib/prisma.js';

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({ error: { message: `Ruta no encontrada: ${req.method} ${req.path}`, code: 'NOT_FOUND' } });
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: { message: err.message, code: err.code, details: err.details } });
  }
  if (err instanceof multer.MulterError) {
    const message = err.code === 'LIMIT_FILE_SIZE' ? 'El archivo supera el tamaño máximo permitido' : err.message;
    return res.status(400).json({ error: { message, code: 'UPLOAD' } });
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      const target = (err.meta?.target as string[] | string | undefined) ?? '';
      return res.status(409).json({ error: { message: `Ya existe un registro con ese valor (${String(target)})`, code: 'DUPLICATE' } });
    }
    if (err.code === 'P2025') return res.status(404).json({ error: { message: 'Registro no encontrado', code: 'NOT_FOUND' } });
    if (err.code === 'P2003') {
      return res.status(409).json({ error: { message: 'El registro está relacionado con otros datos y no puede modificarse', code: 'FK' } });
    }
  }
  if (err && typeof err === 'object' && 'type' in err && (err as { type: string }).type === 'entity.parse.failed') {
    return res.status(400).json({ error: { message: 'JSON mal formado', code: 'BAD_JSON' } });
  }
  if (err && typeof err === 'object' && 'type' in err && (err as { type: string }).type === 'entity.too.large') {
    return res.status(413).json({ error: { message: 'La petición es demasiado grande', code: 'TOO_LARGE' } });
  }
  logger.error({ err, path: req.path, method: req.method }, 'Error no controlado');
  res.status(500).json({ error: { message: 'Error interno del servidor', code: 'INTERNAL' } });
}
