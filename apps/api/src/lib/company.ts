import { prisma } from './prisma.js';
import type { CompanySettings } from '../generated/prisma/client.js';

let cache: { value: CompanySettings; at: number } | null = null;
const TTL = 30_000;

/** Configuración de empresa (registro único id=1) con caché breve. */
export async function getCompany(): Promise<CompanySettings> {
  if (cache && Date.now() - cache.at < TTL) return cache.value;
  const value = await prisma.companySettings.findUnique({ where: { id: 1 } });
  if (!value) throw new Error('Falta la configuración de empresa. Ejecute "npm run db:seed".');
  cache = { value, at: Date.now() };
  return value;
}

export function invalidateCompanyCache() {
  cache = null;
}

export function companyAddressLines(c: CompanySettings): string[] {
  return [c.address, [c.postalCode, c.city].filter(Boolean).join(' '), c.province].filter((s): s is string => !!s && s.trim() !== '');
}
