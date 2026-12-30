import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { useAuth } from './auth';

/** Consultas de catálogos compartidos por varias pantallas (se cachean 5 minutos). */
const STALE = 5 * 60_000;

export interface PublicCompany {
  name: string;
  legalName: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string;
  hasLogo: boolean;
  /** Logotipo como imagen (data URL), o null. */
  logo: string | null;
  privacyNotice: string;
  /** false mientras no se haya hecho la instalación inicial. */
  installed?: boolean;
}
export const useCompany = () => useQuery({ queryKey: ['public-company'], queryFn: () => api.get<PublicCompany>('/public/company'), staleTime: STALE });

export interface CompanySettings {
  [k: string]: unknown;
  name: string;
  legalName: string;
  taxId: string;
  defaultTaxRate: number;
  hourlyRate: number;
  quoteValidityDays: number;
  warrantyDays: number;
  defaultRepairDays: number;
  requireQualityControl: boolean;
  accessCodeRetentionDays: number;
  logoFileId: string | null;
}
export const useSettings = () => useQuery({ queryKey: ['settings-company'], queryFn: () => api.get<CompanySettings>('/settings/company'), staleTime: STALE });

export interface UserRef {
  id: string;
  name: string;
  role: string;
  color: string | null;
}
export const useTechnicians = () => {
  const { isStaff } = useAuth();
  return useQuery({ queryKey: ['technicians'], queryFn: () => api.get<UserRef[]>('/users/technicians'), staleTime: STALE, enabled: isStaff });
};
export const useStaff = () => useQuery({ queryKey: ['staff'], queryFn: () => api.get<UserRef[]>('/users/staff'), staleTime: STALE });

export interface TaxRate {
  id: string;
  name: string;
  rate: number;
  isDefault: boolean;
  active: boolean;
}
export const useTaxRates = () => useQuery({ queryKey: ['tax-rates'], queryFn: () => api.get<TaxRate[]>('/settings/tax-rates'), staleTime: STALE });

export interface Category {
  id: string;
  name: string;
  sortOrder: number;
  active: boolean;
  _count?: { devices: number };
}
export const useCategories = () => useQuery({ queryKey: ['device-categories'], queryFn: () => api.get<Category[]>('/settings/device-categories'), staleTime: STALE });

export interface Branch {
  id: string;
  code: string;
  name: string;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  active: boolean;
  _count?: { users: number; tickets: number };
}
export const useBranches = () => useQuery({ queryKey: ['branches'], queryFn: () => api.get<Branch[]>('/settings/branches'), staleTime: STALE });

export interface Department {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  _count?: { users: number; tickets: number };
}
export const useDepartments = () => useQuery({ queryKey: ['departments'], queryFn: () => api.get<Department[]>('/settings/departments'), staleTime: STALE });

export const toOptions = <T extends { id: string; name: string; active?: boolean }>(rows: T[] | undefined, includeInactive = false) =>
  (rows ?? []).filter((r) => includeInactive || r.active !== false).map((r) => ({ value: r.id, label: r.name }));
