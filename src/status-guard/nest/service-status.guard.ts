import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isOutOfService, outOfServiceMessage } from './contract.js';
import { ServiceStatusClient } from './service-status.client.js';
import { SKIP_SERVICE_STATUS } from './skip-service-status.decorator.js';

/**
 * Guard global: si KODARY reporta el servicio suspendido o inactivo, responde 503 con `{ status, message }`.
 * Activo o desconocido (fail-open) deja pasar. Las rutas con `@SkipServiceStatus()` nunca se bloquean.
 */
@Injectable()
export class ServiceStatusGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ServiceStatusClient) private readonly client: ServiceStatusClient,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http' || this.isSkipped(context)) return true;
    const result = await this.client.getStatus();
    if (!isOutOfService(result)) return true;
    throw new ServiceUnavailableException({
      status: result.status,
      message: outOfServiceMessage(result.status, result.message),
    });
  }

  private isSkipped(context: ExecutionContext): boolean {
    return Boolean(
      this.reflector.getAllAndOverride<boolean>(SKIP_SERVICE_STATUS, [
        context.getHandler(),
        context.getClass(),
      ]),
    );
  }
}
