import { SetMetadata } from '@nestjs/common';

export const SKIP_SERVICE_STATUS = 'kodary:skip-service-status';

/**
 * Excluye un controlador o una ruta del bloqueo por fuera de servicio (health checks, webhooks, callbacks de pago…).
 */
export const SkipServiceStatus = () => SetMetadata(SKIP_SERVICE_STATUS, true);
