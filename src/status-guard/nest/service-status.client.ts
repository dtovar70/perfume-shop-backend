import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  parseServiceStatus,
  UNKNOWN_STATUS,
  type ServiceStatusResult,
} from './contract.js';
import {
  DEFAULT_CACHE_TTL_MS,
  DEFAULT_TIMEOUT_MS,
  ERROR_CACHE_TTL_MS,
  SERVICE_STATUS_OPTIONS,
  type ServiceStatusModuleOptions,
} from './service-status.options.js';

interface CacheEntry {
  value: ServiceStatusResult;
  expiresAt: number;
}

/**
 * Cliente del endpoint de estado de KODARY.
 *
 * - Cachea en memoria (`cacheTtlMs`, 60 s por defecto): no se consulta en cada request.
 * - Las consultas simultáneas comparten una sola petición.
 * - Fail-open: timeout, red caída, respuesta no 2xx o JSON inválido devuelven `unknown` (se trata como activo).
 */
@Injectable()
export class ServiceStatusClient {
  private readonly logger = new Logger('ServiceStatus');
  private cache?: CacheEntry;
  private inflight?: Promise<ServiceStatusResult>;
  private warnedNotFound = false;

  constructor(
    @Inject(SERVICE_STATUS_OPTIONS)
    private readonly options: ServiceStatusModuleOptions,
  ) {}

  /** Estado actual (desde la caché si sigue vigente). Nunca lanza. */
  async getStatus(): Promise<ServiceStatusResult> {
    if (!this.options.url) return UNKNOWN_STATUS;
    if (this.cache && this.cache.expiresAt > Date.now()) return this.cache.value;
    this.inflight ??= this.refresh(this.options.url).finally(() => {
      this.inflight = undefined;
    });
    return this.inflight;
  }

  private async refresh(url: string): Promise<ServiceStatusResult> {
    const value = await this.fetchStatus(url);
    const ttl =
      value.status === 'unknown'
        ? Math.min(ERROR_CACHE_TTL_MS, this.cacheTtl)
        : this.cacheTtl;
    this.cache = { value, expiresAt: Date.now() + ttl };
    return value;
  }

  private async fetchStatus(url: string): Promise<ServiceStatusResult> {
    try {
      const res = await fetch(url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });
      if (res.status === 404) this.warnNotFoundOnce(url);
      if (!res.ok) return UNKNOWN_STATUS;
      return parseServiceStatus(await res.json()) ?? UNKNOWN_STATUS;
    } catch (err) {
      this.logger.warn(
        `No se pudo consultar el estado (${(err as Error).message}); se sigue atendiendo (fail-open).`,
      );
      return UNKNOWN_STATUS;
    }
  }

  /** Un 404 casi siempre es una clave mal copiada: se avisa una sola vez. */
  private warnNotFoundOnce(url: string) {
    if (this.warnedNotFound) return;
    this.warnedNotFound = true;
    this.logger.warn(
      `${url} respondió 404: revisa KODARY_STATUS_URL. Se sigue atendiendo (fail-open).`,
    );
  }

  private get cacheTtl() {
    return this.options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  }
}
