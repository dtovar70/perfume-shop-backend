/** Configuración del kit. */
export interface ServiceStatusModuleOptions {
  /** URL completa del endpoint de estado (p. ej. `process.env.KODARY_STATUS_URL`). Sin URL no se bloquea nada. */
  url: string | undefined;
  /** Cuánto se reutiliza una respuesta válida, en ms. Por defecto 60 s (igual que la caché del endpoint). */
  cacheTtlMs?: number;
  /** Tiempo máximo de espera de la consulta, en ms. Por defecto 3 s. */
  timeoutMs?: number;
}

export const SERVICE_STATUS_OPTIONS = Symbol('SERVICE_STATUS_OPTIONS');

export const DEFAULT_CACHE_TTL_MS = 60_000;
export const DEFAULT_TIMEOUT_MS = 3_000;
/** Tras una falla se reintenta antes que con una respuesta válida, para recuperar el estado real pronto. */
export const ERROR_CACHE_TTL_MS = 10_000;
