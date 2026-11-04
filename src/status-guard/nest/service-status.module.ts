import {
  type DynamicModule,
  type InjectionToken,
  Module,
  type ModuleMetadata,
  type OptionalFactoryDependency,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ServiceStatusClient } from './service-status.client.js';
import { ServiceStatusGuard } from './service-status.guard.js';
import {
  SERVICE_STATUS_OPTIONS,
  type ServiceStatusModuleOptions,
} from './service-status.options.js';

export interface ServiceStatusModuleAsyncOptions {
  imports?: ModuleMetadata['imports'];
  inject?: (InjectionToken | OptionalFactoryDependency)[];
  useFactory: (
    ...args: never[]
  ) => ServiceStatusModuleOptions | Promise<ServiceStatusModuleOptions>;
}

const providers = [
  ServiceStatusClient,
  { provide: APP_GUARD, useClass: ServiceStatusGuard },
];

/**
 * Bloquea toda la API con 503 cuando KODARY reporta el servicio fuera de servicio. Se importa una sola vez en el
 * módulo raíz:
 *
 *   ServiceStatusModule.forRoot({ url: process.env.KODARY_STATUS_URL })
 */
@Module({})
export class ServiceStatusModule {
  static forRoot(options: ServiceStatusModuleOptions): DynamicModule {
    return {
      module: ServiceStatusModule,
      global: true,
      providers: [{ provide: SERVICE_STATUS_OPTIONS, useValue: options }, ...providers],
      exports: [ServiceStatusClient],
    };
  }

  /** Igual que `forRoot`, pero con la configuración desde otro proveedor (p. ej. `ConfigService`). */
  static forRootAsync(options: ServiceStatusModuleAsyncOptions): DynamicModule {
    return {
      module: ServiceStatusModule,
      global: true,
      imports: options.imports ?? [],
      providers: [
        {
          provide: SERVICE_STATUS_OPTIONS,
          useFactory: options.useFactory,
          inject: options.inject ?? [],
        },
        ...providers,
      ],
      exports: [ServiceStatusClient],
    };
  }
}
