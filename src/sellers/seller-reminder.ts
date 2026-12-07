import { Injectable, type OnModuleInit } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Cron } from '@nestjs/schedule'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'
import { User } from '../auth/entities/user.entity.js'
import { Role } from '../auth/role.enum.js'
import { addDays, caracasDay, CARACAS_UTC_OFFSET, formatDay } from '../common/utils/caracas-date.js'
import type { Env } from '../config/env.schema.js'
import { scheduledJobsEnabled } from '../config/jobs.js'
import { MailService } from '../mail/mail.service.js'
import { OutboxRegistry } from '../outbox/outbox-handler.js'
import { OutboxService } from '../outbox/outbox.service.js'
import { AppSetting } from '../settings/entities/app-setting.entity.js'

const REMINDER = 'seller.fortnightly-email'
const CUTOFF_KEY = 'seller_reminder_cutoff'

interface Reminder {
    adminId: string
    cutoff: string
    sellersOwed: number
}

/** Latest 15th or last calendar day whose 09:00 Caracas cutoff has passed. */
export function latestSellerCutoff(now: Date): string {
    const day = caracasDay(now)
    const todayAtCutoff = new Date(`${day}T09:00:00${CARACAS_UTC_OFFSET}`)
    const eligibleDay = now < todayAtCutoff ? addDays(day, -1) : day
    const month = eligibleDay.slice(0, 7)
    if (addDays(eligibleDay, 1).slice(0, 7) !== month) return eligibleDay
    if (eligibleDay.slice(8) >= '15') return `${month}-15`
    return addDays(`${month}-01`, -1)
}

@Injectable()
export class SellerReminder implements OnModuleInit {
    constructor(
        @InjectDataSource() private readonly dataSource: DataSource,
        private readonly mail: MailService,
        private readonly registry: OutboxRegistry,
        private readonly outbox: OutboxService,
        private readonly config: ConfigService<Env, true>,
    ) {}

    onModuleInit(): void {
        this.registry.register<Reminder>({
            type: REMINDER,
            event: REMINDER,
            wants: () => this.mail.delivers,
            handle: async (payload) => {
                const admin = await this.dataSource.manager.findOneBy(User, {
                    id: payload.adminId,
                    isActive: true,
                    role: Role.ADMIN,
                })
                if (!admin) return

                const date = formatDay(payload.cutoff)
                const summary =
                    payload.sellersOwed === 0
                        ? 'Estás al día. Al generar este aviso, no había ganancias aprobadas pendientes de pago.'
                        : `Al generar este aviso había ${payload.sellersOwed} cuenta(s) con ganancias pendientes de pago. Revisa el saldo actual en Administración → Vendedores.`
                const subject = `Corte quincenal de vendedores · ${date}`
                const sent = await this.mail.send(
                    {
                        to: admin.email,
                        subject,
                        text: `${subject}\n\n${summary}`,
                        html: `<h1>${subject}</h1><p>${summary}</p>`,
                    },
                    'corte quincenal de vendedores',
                )
                if (!sent) throw new Error('No se pudo enviar el correo del corte quincenal.')
            },
        })
    }

    @Cron('0 */10 * * * *', { waitForCompletion: true })
    async scheduledCutoff(): Promise<void> {
        if (scheduledJobsEnabled(this.config)) await this.enqueueCutoff()
    }

    /** The persisted cutoff and outbox writes commit together across restarts and replicas. */
    async enqueueCutoff(): Promise<void> {
        if (!this.mail.delivers) return
        const cutoff = latestSellerCutoff(new Date())
        await this.dataSource.transaction(async (manager) => {
            const setting = await manager.findOne(AppSetting, {
                where: { key: CUTOFF_KEY },
                lock: { mode: 'pessimistic_write' },
            })
            if (!setting || (typeof setting.value === 'string' && setting.value >= cutoff)) return
            const [row] = await manager.query<{ sellersOwed: number }[]>(`
                SELECT COUNT(DISTINCT seller_id)::int AS "sellersOwed"
                FROM seller_sales WHERE status = 'approved' AND payout_id IS NULL
            `)
            const admins = await manager.findBy(User, { role: Role.ADMIN, isActive: true })
            await this.outbox.enqueue(
                manager,
                admins.map(({ id }) => ({
                    name: REMINDER,
                    payload: { adminId: id, cutoff, sellersOwed: row?.sellersOwed ?? 0 },
                })),
            )
            await manager.update(
                AppSetting,
                { key: CUTOFF_KEY },
                { value: cutoff, updatedAt: new Date() },
            )
        })
    }
}
