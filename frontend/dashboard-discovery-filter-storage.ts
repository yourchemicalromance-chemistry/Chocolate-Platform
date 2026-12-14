import type { DashboardDiscoveryFilters } from './auth-api';

export const DASHBOARD_DISCOVERY_FILTERS_KEY = 'chocolate.dashboard.discovery-filters.v1';

export type DashboardFilterStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

export function normalizeDashboardDiscoveryFilters(value: unknown): DashboardDiscoveryFilters {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const candidate = value as Record<string, unknown>;
  const filters: DashboardDiscoveryFilters = {};
  for (const ageKey of ['minAge', 'maxAge'] as const) {
    const age = candidate[ageKey];
    if (typeof age === 'number' && Number.isInteger(age) && age >= 18 && age <= 100) filters[ageKey] = age;
  }
  return filters;
}

export async function loadDashboardDiscoveryFilters(storage: DashboardFilterStorage): Promise<DashboardDiscoveryFilters> {
  const raw = await storage.getItem(DASHBOARD_DISCOVERY_FILTERS_KEY);
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  const normalized = normalizeDashboardDiscoveryFilters(parsed);
  const canonical = JSON.stringify(normalized);
  if (raw !== canonical) {
    try { await storage.setItem(DASHBOARD_DISCOVERY_FILTERS_KEY, canonical); } catch { /* Keep the in-memory age filters usable if migration storage fails. */ }
  }
  return normalized;
}

export async function saveDashboardDiscoveryFilters(storage: DashboardFilterStorage, filters: DashboardDiscoveryFilters): Promise<void> {
  const normalized = normalizeDashboardDiscoveryFilters(filters);
  await storage.setItem(DASHBOARD_DISCOVERY_FILTERS_KEY, JSON.stringify(normalized));
}

export async function clearDashboardDiscoveryFilters(storage: DashboardFilterStorage): Promise<void> {
  await storage.removeItem(DASHBOARD_DISCOVERY_FILTERS_KEY);
}
