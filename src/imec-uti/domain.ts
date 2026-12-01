export const BUSINESS_TZ = 'America/Sao_Paulo' as const;
export const PRIVATE_NO_VENT = 7000;
export const PRIVATE_VENT = 10000;
export const HOTEL_SIMPLE = 400;
export const HOTEL_SUITE = 500;

export type AdmissionEstimateInput = { value: number; half: boolean };

export type BalanceMeta =
  | { label: 'Crédito a devolver' | 'Crédito em conta'; amount: number; kind: 'credit' }
  | { label: 'Saldo a receber'; amount: number; kind: 'debt' }
  | { label: 'Saldo'; amount: 0; kind: 'paid' };

export const money = (value: unknown): string =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value || 0));

export const businessParts = (date: Date | string | number) =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: BUSINESS_TZ,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(date))
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, Number(part.value)]),
  ) as Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', number>;

export function zonedLocalToDate(value: string): Date {
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return new Date(value);
  const [, ys, mos, ds, hs, mis, ss = '0'] = match;
  const y = +ys, mo = +mos, d = +ds, h = +hs, mi = +mis, s = +ss;
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  let guess = wall;
  for (let i = 0; i < 3; i++) {
    const p = businessParts(new Date(guess));
    const represented = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    guess = wall - (represented - guess);
  }
  return new Date(guess);
}

export const fmtDT = (iso: Date | string | number): string =>
  new Intl.DateTimeFormat('pt-BR', {
    timeZone: BUSINESS_TZ, day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  }).format(new Date(iso));

export const fmtDM = (iso: Date | string | number): string =>
  new Intl.DateTimeFormat('pt-BR', { timeZone: BUSINESS_TZ, day: '2-digit', month: '2-digit' }).format(new Date(iso));

export function toLocalInput(date: Date): string {
  const p = businessParts(date);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

export const nowLocalInput = (): string => toLocalInput(new Date());
export const parseLocal = (value: string): string => zonedLocalToDate(value).toISOString();
export const cpfNorm = (value: unknown): string => String(value || '').replace(/\D/g, '').slice(0, 11);

export function cpfMask(value: unknown): string {
  const normalized = cpfNorm(value);
  return normalized ? normalized.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : 'Não informado';
}

export function matchesPatientSearch(patient: {name?: string; cpf?: string} | null | undefined, query: string): boolean {
  const normalize=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR').trim();
  const term=normalize(query);
  if(!term)return true;
  if(normalize(patient?.name||'').includes(term))return true;
  const digits=cpfNorm(query);
  return digits.length>0 && /^[\d\s.\-]+$/.test(query) && cpfNorm(patient?.cpf).includes(digits);
}

export const dayKey = (value: Date | string | number): string => {
  const p = businessParts(value);
  return `${p.year}-${p.month}-${p.day}`;
};
export const monthKey = (value: Date | string | number): string => {
  const p = businessParts(value);
  return `${p.year}-${p.month}`;
};
export const sameDay = (a: Date | string | number, b: Date | string | number = new Date()): boolean => dayKey(a) === dayKey(b);
export const sameMonth = (a: Date | string | number, b: Date | string | number = new Date()): boolean => monthKey(a) === monthKey(b);
export const bedRate = (bed: number): number => bed >= 17 ? HOTEL_SUITE : HOTEL_SIMPLE;
export const bedLabel = (bed: number): string => bed >= 17 ? 'Hotelaria com suíte' : 'Hotelaria individual';
export const late = (value: string): boolean => {
  const match = String(value).match(/T(\d{2}):/);
  return match ? Number(match[1]) >= 18 : businessParts(value).hour >= 18;
};

export function spParts(value: Date | string | number) {
  const p = businessParts(value);
  return { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute };
}

export function newAdmissionEstimate(entryValue: string, input: AdmissionEstimateInput, now: Date = new Date()) {
  if (!entryValue || !input?.value || input.value <= 0) return { additional: 0, units: 0, total: 0, retro: false };
  const ep = spParts(parseLocal(entryValue));
  const np = spParts(now);
  const entryDay = Date.UTC(ep.year, ep.month - 1, ep.day);
  const today = Date.UTC(np.year, np.month - 1, np.day);
  const limit = today - (np.hour < 7 ? 86_400_000 : 0);
  const diff = Math.floor((limit - entryDay) / 86_400_000);
  const additional = Math.max(0, diff - 1);
  const initialUnits = input.half ? 0.5 : 1;
  return { additional, units: initialUnits + additional, total: input.value * (initialUnits + additional), retro: additional > 0 };
}

export function roleLabel(role: string | null | undefined): string {
  return role === 'admin' ? 'Administrador' : role === 'commercial' ? 'Comercial' : 'Operacional';
}

export function balanceMeta(value: unknown, inProgress = false): BalanceMeta {
  const n = Number(value || 0);
  if (n < -0.009) return { label: inProgress ? 'Crédito em conta' : 'Crédito a devolver', amount: -n, kind: 'credit' };
  if (n > 0.009) return { label: 'Saldo a receber', amount: n, kind: 'debt' };
  return { label: 'Saldo', amount: 0, kind: 'paid' };
}


export type HealthStatusMeta = {
  label: string;
  tone: 'good' | 'warn' | 'bad';
  stale: boolean;
};

export function healthStatusMeta(
  status: string | null | undefined,
  checkedAt: Date | string | number | null | undefined,
  now: Date | string | number = new Date(),
): HealthStatusMeta {
  const checkedMs = checkedAt == null ? NaN : new Date(checkedAt).getTime();
  const nowMs = new Date(now).getTime();
  const stale = !Number.isFinite(checkedMs) || !Number.isFinite(nowMs) || nowMs - checkedMs > 45 * 60 * 1000;
  if (stale) return { label: 'Monitor atrasado', tone: 'warn', stale: true };
  if (status === 'critical') return { label: 'Crítico', tone: 'bad', stale: false };
  if (status === 'warn') return { label: 'Atenção', tone: 'warn', stale: false };
  return { label: 'Saudável', tone: 'good', stale: false };
}


export type AlertStatusMeta = {
  label: string;
  tone: 'bad' | 'warn' | 'neutral';
  needsAction: boolean;
};

export function alertStatusMeta(
  severity: string | null | undefined,
  status: string | null | undefined,
): AlertStatusMeta {
  if (status === 'resolved') return { label: 'Resolvido', tone: 'neutral', needsAction: false };
  if (status === 'acknowledged') {
    return { label: 'Reconhecido', tone: severity === 'critical' ? 'bad' : 'warn', needsAction: false };
  }
  if (severity === 'critical') return { label: 'Crítico', tone: 'bad', needsAction: true };
  return { label: 'Atenção', tone: 'warn', needsAction: true };
}

export type HealthWindowSummary = {
  total: number;
  ok: number;
  warn: number;
  critical: number;
  healthyPct: number;
};

export function healthWindowSummary(rows: Array<{ status?: string | null }> | null | undefined): HealthWindowSummary {
  const values = Array.isArray(rows) ? rows : [];
  const ok = values.filter((row) => row?.status === 'ok').length;
  const warn = values.filter((row) => row?.status === 'warn').length;
  const critical = values.filter((row) => row?.status === 'critical').length;
  const total = values.length;
  return {
    total,
    ok,
    warn,
    critical,
    healthyPct: total ? Math.round((ok / total) * 1000) / 10 : 0,
  };
}
