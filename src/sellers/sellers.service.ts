import { createHash } from 'node:crypto'
import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    NotFoundException,
} from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource, In, IsNull, LessThanOrEqual, Not, type EntityManager } from 'typeorm'
import { User } from '../auth/entities/user.entity.js'
import { Role } from '../auth/role.enum.js'
import { CacheInvalidator } from '../cache/cache-invalidator.js'
import { BanksService } from '../catalogs/banks.service.js'
import { MobilePrefixesService } from '../catalogs/mobile-prefixes.service.js'
import { caracasDay, isDateOnly } from '../common/utils/caracas-date.js'
import { ContentService } from '../content/content.service.js'
import { isPaymentConfigured } from '../content/content.types.js'
import { ExchangeRateService } from '../exchange-rate/exchange-rate.service.js'
import { bolivarsFromUsd, fromCents, unitPriceCents } from '../orders/order-pricing.js'
import { ProductVariant } from '../products/entities/product-variant.entity.js'
import { Product } from '../products/entities/product.entity.js'
import {
    changeStock,
    lockStock,
    resolveStockUnit,
    stockItemName,
} from '../products/product-stock.js'
import {
    SellerOffer,
    SellerPayout,
    SellerProfile,
    SellerSale,
    type SellerPayment,
} from './seller.entities.js'
import type {
    CopySellerOffersDto,
    EditSalePaymentDto,
    ReviewSaleDto,
    SalePaymentDto,
    SalesQueryDto,
    SellerOfferDto,
    SellerOfferCopyQueryDto,
    SellerPaymentDto,
    SellerPayoutDto,
    SellerReportDto,
} from './sellers.dto.js'

const PAGE_SIZE = 20
const OFFER_COPY_BATCH_SIZE = 500
const OFFER_RETAIL_CENTS = 'ROUND((product.price + COALESCE(variant.priceDelta, 0)) * 100)'
const OFFER_HAS_STOCK_UNIT = `(variant.id IS NOT NULL OR (offer.variantId = '' AND NOT EXISTS (
    SELECT 1 FROM product_variants v WHERE v.product_id = product.id
)))`

interface CatalogRow {
    productId: string
    variantId: string
    name: string
    imageUrl: string | null
    retailCents: number
    costCents: number
    stock: number
}

interface AssignedOfferRow {
    productId: string
    productName: string
    variantId: string
    variantLabel: string | null
    costCents: number
    retailCents: number | null
    status: 'available' | 'hidden' | 'invalid-price' | 'missing-variant'
}

type CopyOfferRow = Pick<
    AssignedOfferRow,
    'productId' | 'productName' | 'variantId' | 'variantLabel' | 'costCents'
>

const offerCopyKey = (offer: Pick<SellerOffer, 'productId' | 'variantId'>) =>
    JSON.stringify([offer.productId, offer.variantId])

interface SellerBalances {
    pendingCents: number
    unpaidCents: number
    paidCents: number
}

function pageOf<T>(items: T[], page: number, total: number) {
    return {
        items,
        page,
        pageSize: PAGE_SIZE,
        total,
        totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    }
}

function paymentVersion(payment: SellerPayment): string {
    return createHash('sha256')
        .update(
            JSON.stringify([
                payment.bankCode,
                payment.bankName,
                payment.phone,
                payment.idNumber,
                payment.holderName,
            ]),
        )
        .digest('hex')
}

function salePaymentVersion(saleId: string, payment: SalePaymentDto): string {
    return createHash('sha256')
        .update(
            JSON.stringify([
                saleId,
                payment.amountBs,
                payment.bankCode,
                payment.reference,
                payment.paidOn,
            ]),
        )
        .digest('hex')
}

function toSellerSale(sale: SellerSale) {
    return { ...sale, paymentVersion: salePaymentVersion(sale.id, sale) }
}

function assertValidPaymentDay(day: string): void {
    if (!isDateOnly(day) || day > caracasDay()) {
        throw new BadRequestException(
            'La fecha del pago debe ser válida y no puede estar en el futuro.',
        )
    }
}

const unpaidSales = (sellerId: string, through: Date) => ({
    sellerId,
    status: 'approved' as const,
    payoutId: IsNull(),
    reviewedAt: LessThanOrEqual(through),
})

@Injectable()
export class SellersService {
    constructor(
        @InjectDataSource() private readonly dataSource: DataSource,
        private readonly content: ContentService,
        private readonly banks: BanksService,
        private readonly prefixes: MobilePrefixesService,
        private readonly rates: ExchangeRateService,
        private readonly cache: CacheInvalidator,
    ) {}

    async sellerHome(sellerId: string) {
        const [content, rate, profile, balances] = await Promise.all([
            this.content.getAll(),
            this.rates.publicCurrent(),
            this.dataSource.manager.findOneBy(SellerProfile, { sellerId }),
            this.balances(sellerId),
        ])
        return {
            ...balances,
            payment: profile?.payment ?? null,
            storePayment: isPaymentConfigured(content.payment) ? content.payment : null,
            rate: rate.available ? rate.rate : null,
        }
    }

    private offerQuery(sellerId: string, manager = this.dataSource.manager) {
        return manager
            .createQueryBuilder(SellerOffer, 'offer')
            .innerJoin(Product, 'product', 'product.id = offer.productId')
            .leftJoin(
                ProductVariant,
                'variant',
                'variant.id = offer.variantId AND variant.productId = product.id',
            )
            .where('offer.sellerId = :sellerId', { sellerId })
    }

    private availableOfferQuery(sellerId: string, manager?: EntityManager) {
        return this.offerQuery(sellerId, manager)
            .andWhere('product.isActive = true')
            .andWhere(OFFER_HAS_STOCK_UNIT)
            .andWhere(`${OFFER_RETAIL_CENTS} > offer.costCents`)
    }

    async catalog(sellerId: string, page: number) {
        const query = this.availableOfferQuery(sellerId)
        const [rows, total] = await Promise.all([
            query
                .clone()
                .select('offer.productId', 'productId')
                .addSelect('offer.variantId', 'variantId')
                .addSelect(
                    "CASE WHEN variant.id IS NULL THEN product.name ELSE product.name || ' – ' || variant.label END",
                    'name',
                )
                .addSelect(
                    '(SELECT image.url FROM product_images image WHERE image.product_id = product.id ORDER BY image.sort_order, image.created_at, image.id LIMIT 1)',
                    'imageUrl',
                )
                .addSelect(OFFER_RETAIL_CENTS, 'retailCents')
                .addSelect('offer.costCents', 'costCents')
                .addSelect('COALESCE(variant.stock, product.stock)', 'stock')
                .orderBy('product.name', 'ASC')
                .addOrderBy('offer.productId', 'ASC')
                .addOrderBy('offer.variantId', 'ASC')
                .offset((page - 1) * PAGE_SIZE)
                .limit(PAGE_SIZE)
                .getRawMany<CatalogRow>(),
            query.getCount(),
        ])
        return pageOf(
            rows.map((row) => ({
                ...row,
                retailCents: Number(row.retailCents),
                costCents: Number(row.costCents),
            })),
            page,
            total,
        )
    }

    async listSellers(page: number) {
        const query = this.dataSource.manager
            .createQueryBuilder(User, 'user')
            .where(
                `("user".role = :role OR EXISTS (SELECT 1 FROM seller_sales s WHERE s.seller_id = "user".id))`,
                { role: Role.SELLER },
            )
        const [users, total] = await query
            .select(['user.id', 'user.name', 'user.isActive', 'user.role'])
            .orderBy('user.name', 'ASC')
            .addOrderBy('user.id', 'ASC')
            .skip((page - 1) * PAGE_SIZE)
            .take(PAGE_SIZE)
            .getManyAndCount()
        return pageOf(
            await Promise.all(
                users.map(async (user) => ({
                    id: user.id,
                    name: user.name,
                    isActive: user.isActive,
                    role: user.role,
                    ...(await this.balances(user.id)),
                })),
            ),
            page,
            total,
        )
    }

    async details(sellerId: string) {
        const payoutThrough = new Date().toISOString()
        const [profile, balances] = await Promise.all([
            this.dataSource.manager.findOneBy(SellerProfile, { sellerId }),
            this.balances(sellerId, payoutThrough),
        ])
        const payment = profile?.payment ?? null
        return {
            ...balances,
            payment,
            payoutThrough,
            paymentVersion: payment ? paymentVersion(payment) : null,
        }
    }

    offers(sellerId: string, productId: string) {
        return this.dataSource.manager.findBy(SellerOffer, { sellerId, productId })
    }

    async offerPrices(sellerId: string, productIds: string[]) {
        const offers = await this.dataSource.manager.find(SellerOffer, {
            where: { sellerId, productId: In(productIds) },
            select: { productId: true, variantId: true, costCents: true },
        })
        return offers.map(({ productId, variantId, costCents }) => ({
            productId,
            variantId,
            costCents,
        }))
    }

    async previewOfferCopy(sellerId: string, dto: SellerOfferCopyQueryDto) {
        const manager = this.dataSource.manager
        await this.checkCopySellers(manager, sellerId, dto.sourceSellerId, false)
        return this.offerCopyPlan(manager, sellerId, dto)
    }

    async copyOffers(sellerId: string, dto: CopySellerOffersDto) {
        return this.dataSource.transaction(async (manager) => {
            // Lock both sellers in the same order even for copies in opposite directions.
            await this.checkCopySellers(manager, sellerId, dto.sourceSellerId, true)
            const source = await manager.find(SellerOffer, {
                where: { sellerId: dto.sourceSellerId },
                select: { productId: true, variantId: true },
            })
            // Product edits and deletions use the same product/variant locks.
            await lockStock(
                manager,
                source.map(({ productId }) => productId),
            )
            const { version, entries, ...summary } = await this.offerCopyPlan(
                manager,
                sellerId,
                dto,
            )
            if (version !== dto.version) {
                throw new ConflictException(
                    'Las asignaciones cambiaron. Revisa la vista previa actualizada.',
                )
            }
            const prices = dto.prices ?? []
            const editableEntries = new Map(entries.map((entry) => [offerCopyKey(entry), entry]))
            const customPrices = new Map<string, number>()
            for (const price of prices) {
                const key = offerCopyKey(price)
                const entry = editableEntries.get(key)
                if (!entry || customPrices.has(key)) {
                    throw new BadRequestException(
                        'Elige un solo precio por cada presentación de la vista previa.',
                    )
                }
                if (price.costCents >= entry.retailCents) {
                    throw new BadRequestException(
                        `El precio para «${entry.productName}» debe ser menor que el precio al público.`,
                    )
                }
                customPrices.set(key, price.costCents)
            }
            const changes = entries
                .map((entry) => ({
                    ...entry,
                    costCents: customPrices.get(offerCopyKey(entry)) ?? entry.costCents,
                }))
                .filter((entry) => entry.previousCostCents !== entry.costCents)
            for (let start = 0; start < changes.length; start += OFFER_COPY_BATCH_SIZE) {
                const batch = changes.slice(start, start + OFFER_COPY_BATCH_SIZE)
                await manager.upsert(
                    SellerOffer,
                    batch.map(({ productId, variantId, costCents }) => ({
                        sellerId,
                        productId,
                        variantId,
                        costCents,
                    })),
                    ['sellerId', 'productId', 'variantId'],
                )
            }
            const updated = changes.length - summary.added
            return { ...summary, updated, kept: summary.kept + summary.updated - updated }
        })
    }

    private async checkCopySellers(
        manager: EntityManager,
        sellerId: string,
        sourceSellerId: string,
        lock: boolean,
    ): Promise<void> {
        if (sellerId === sourceSellerId) {
            throw new BadRequestException('Elige otro vendedor como origen.')
        }
        for (const id of [sellerId, sourceSellerId].sort()) {
            const user = lock
                ? await this.lockSellerAccount(manager, id)
                : await manager.findOneBy(User, { id })
            if (!user) throw new NotFoundException('No encontramos al vendedor.')
            this.assertActiveSeller(user)
        }
    }

    private async offerCopyPlan(
        manager: EntityManager,
        sellerId: string,
        dto: SellerOfferCopyQueryDto,
    ) {
        const source = await this.availableOfferQuery(dto.sourceSellerId, manager)
            .select('offer.productId', 'productId')
            .addSelect('product.name', 'productName')
            .addSelect('offer.variantId', 'variantId')
            .addSelect('variant.label', 'variantLabel')
            .addSelect('offer.costCents', 'costCents')
            .addSelect(OFFER_RETAIL_CENTS, 'retailCents')
            .orderBy('product.name', 'ASC')
            .addOrderBy('offer.productId', 'ASC')
            .addOrderBy('offer.variantId', 'ASC')
            .getRawMany<CopyOfferRow & { retailCents: number }>()
        const target = await manager.findBy(SellerOffer, { sellerId })
        const sourceTotal = await manager.countBy(SellerOffer, { sellerId: dto.sourceSellerId })
        const targetPrices = new Map(target.map((offer) => [offerCopyKey(offer), offer.costCents]))
        let added = 0
        let updated = 0
        const entries = source.flatMap((offer) => {
            const previousCostCents = targetPrices.get(offerCopyKey(offer)) ?? null
            const costCents = Number(offer.costCents)
            if (previousCostCents === null) added++
            else if (!dto.replaceExisting) return []
            else if (previousCostCents !== costCents) updated++
            return [
                { ...offer, costCents, retailCents: Number(offer.retailCents), previousCostCents },
            ]
        })
        const summary = {
            added,
            updated,
            kept: source.length - added - updated,
            unavailable: sourceTotal - source.length,
        }
        const version = createHash('sha256')
            .update(
                JSON.stringify([
                    sellerId,
                    dto.sourceSellerId,
                    dto.replaceExisting,
                    summary,
                    entries,
                ]),
            )
            .digest('hex')
        return { ...summary, entries, version }
    }

    async assignedOffers(sellerId: string, page: number) {
        const query = this.offerQuery(sellerId)
        const [rows, total] = await Promise.all([
            query
                .clone()
                .select('offer.productId', 'productId')
                .addSelect('product.name', 'productName')
                .addSelect('offer.variantId', 'variantId')
                .addSelect('variant.label', 'variantLabel')
                .addSelect('offer.costCents', 'costCents')
                .addSelect(
                    `CASE WHEN ${OFFER_HAS_STOCK_UNIT} THEN ${OFFER_RETAIL_CENTS} END`,
                    'retailCents',
                )
                .addSelect(
                    `CASE
                        WHEN NOT ${OFFER_HAS_STOCK_UNIT} THEN 'missing-variant'
                        WHEN NOT product.isActive THEN 'hidden'
                        WHEN ${OFFER_RETAIL_CENTS} <= offer.costCents THEN 'invalid-price'
                        ELSE 'available'
                    END`,
                    'status',
                )
                .orderBy('product.name', 'ASC')
                .addOrderBy('offer.productId', 'ASC')
                .addOrderBy('variant.sortOrder', 'ASC')
                .addOrderBy('offer.variantId', 'ASC')
                .offset((page - 1) * PAGE_SIZE)
                .limit(PAGE_SIZE)
                .getRawMany<AssignedOfferRow>(),
            query.getCount(),
        ])
        return pageOf(
            rows.map((row) => ({
                ...row,
                costCents: Number(row.costCents),
                retailCents: row.retailCents === null ? null : Number(row.retailCents),
            })),
            page,
            total,
        )
    }

    async saveOffer(sellerId: string, dto: SellerOfferDto): Promise<void> {
        await this.dataSource.transaction(async (manager) => {
            const user = await this.lockSellerAccount(manager, sellerId)
            const key = { sellerId, productId: dto.productId, variantId: dto.variantId }
            if (dto.costCents === null) {
                await manager.delete(SellerOffer, key)
                return
            }
            this.assertActiveSeller(user)
            const locked = await lockStock(manager, [dto.productId])
            const product = locked.products.get(dto.productId)
            const unit = resolveStockUnit(locked, dto.productId, dto.variantId || null)
            if (!product?.isActive || !unit)
                throw new ConflictException('El perfume o la variante ya no está disponible.')
            const variant = locked.variants
                .get(dto.productId)
                ?.find(({ id }) => id === dto.variantId)
            if (dto.costCents >= unitPriceCents(product.price, variant?.priceDelta)) {
                throw new BadRequestException(
                    'El precio del vendedor debe ser menor que el precio al público.',
                )
            }
            await manager.upsert(SellerOffer, { ...key, costCents: dto.costCents }, [
                'sellerId',
                'productId',
                'variantId',
            ])
        })
    }

    async savePayment(sellerId: string, dto: SellerPaymentDto): Promise<void> {
        const bank = await this.banks.findActive(dto.bankCode)
        if (!bank) throw new BadRequestException('Elige un banco activo.')
        const problem = await this.prefixes.phoneProblem(dto.phone)
        if (problem) throw new BadRequestException(problem)
        const holderName = dto.holderName.trim()
        if (!holderName) throw new BadRequestException('Escribe el nombre del titular.')
        await this.dataSource.transaction(async (manager) => {
            this.assertActiveSeller(await this.lockSellerAccount(manager, sellerId))
            await manager.upsert(
                SellerProfile,
                {
                    sellerId,
                    payment: { ...dto, holderName, bankName: bank.name },
                },
                ['sellerId'],
            )
        })
    }

    async listSales(sellerId: string, query: SalesQueryDto) {
        const [items, total] = await this.dataSource.manager.findAndCount(SellerSale, {
            where: { sellerId, ...(query.status ? { status: query.status } : {}) },
            order: { reportedAt: 'DESC', id: 'ASC' },
            skip: (query.page - 1) * PAGE_SIZE,
            take: PAGE_SIZE,
        })
        return pageOf(items.map(toSellerSale), query.page, total)
    }

    async payouts(sellerId: string, page: number) {
        const [items, total] = await this.dataSource.manager.findAndCount(SellerPayout, {
            where: { sellerId },
            order: { paidAt: 'DESC', id: 'ASC' },
            skip: (page - 1) * PAGE_SIZE,
            take: PAGE_SIZE,
        })
        return pageOf(items, page, total)
    }

    async report(sellerId: string, dto: SellerReportDto): Promise<ReturnType<typeof toSellerSale>> {
        const [bank, content, rate] = await Promise.all([
            this.banks.findActive(dto.bankCode),
            this.content.getAll(),
            this.rates.publicCurrent(),
        ])
        const result = await this.dataSource.transaction(async (manager) => {
            this.assertActiveSeller(await this.lockSellerAccount(manager, sellerId))
            const previous = await manager.findOneBy(SellerSale, { id: dto.id })
            if (previous) {
                const matches =
                    previous.sellerId === sellerId &&
                    previous.productId === dto.productId &&
                    previous.variantId === dto.variantId &&
                    previous.quantity === dto.quantity &&
                    previous.retailCents === dto.retailCents &&
                    previous.costCents === dto.costCents &&
                    previous.reference === dto.reference &&
                    previous.bankCode === dto.bankCode &&
                    previous.paidOn === dto.paidOn &&
                    previous.amountBs === dto.amountBs
                if (!matches)
                    throw new ConflictException('Ese identificador ya corresponde a otro reporte.')
                return { sale: previous, reserved: false }
            }

            assertValidPaymentDay(dto.paidOn)
            if (!bank) throw new BadRequestException('Elige un banco activo.')
            if (!isPaymentConfigured(content.payment)) {
                throw new ConflictException('La tienda debe configurar sus datos de Pago Móvil.')
            }
            await this.assertUniqueSalePayment(manager, { ...dto, sellerId }, dto)
            const locked = await lockStock(manager, [dto.productId])
            const product = locked.products.get(dto.productId)
            const offer = await manager.findOneBy(SellerOffer, {
                sellerId,
                productId: dto.productId,
                variantId: dto.variantId,
            })
            const unit = resolveStockUnit(locked, dto.productId, dto.variantId || null)
            if (!product?.isActive || !offer || !unit) {
                throw new ConflictException(
                    'Este perfume o variante ya no está asignado o disponible.',
                )
            }
            const variant = locked.variants
                .get(dto.productId)
                ?.find(({ id }) => id === dto.variantId)
            const retailCents = unitPriceCents(product.price, variant?.priceDelta)
            if (
                retailCents <= offer.costCents ||
                retailCents !== dto.retailCents ||
                offer.costCents !== dto.costCents
            ) {
                throw new ConflictException(
                    'El precio cambió. Consulta el precio vigente con el administrador.',
                )
            }
            if (unit.available < dto.quantity) {
                throw new ConflictException(
                    `Solo quedan ${unit.available} unidades disponibles. Si el cliente ya pagó, contacta al administrador.`,
                )
            }
            const expectedBs = rate.available
                ? bolivarsFromUsd(fromCents(retailCents * dto.quantity), rate.rate)
                : null
            const sale = manager.create(SellerSale, {
                ...dto,
                sellerId,
                productName: stockItemName(product.name, variant?.label),
                gainCents: (retailCents - offer.costCents) * dto.quantity,
                expectedBs:
                    expectedBs !== null && expectedBs <= 999_999_999_999.99 ? expectedBs : null,
                status: 'pending',
                reportedAt: new Date(),
                reviewedAt: null,
                reviewedBy: null,
                rejectionReason: null,
                payoutId: null,
            })
            await manager.insert(SellerSale, sale)
            await changeStock(manager, 'take', [{ ...unit, quantity: dto.quantity }])
            return { sale, reserved: true }
        })
        if (result.reserved) this.cache.invalidate('catalog')
        return toSellerSale(result.sale)
    }

    async editSalePayment(sellerId: string, id: string, dto: EditSalePaymentDto): Promise<void> {
        const bank = await this.banks.findActive(dto.bankCode)
        await this.dataSource.transaction(async (manager) => {
            // The review takes the same lock, so it can only act on the payment it showed.
            this.assertActiveSeller(await this.lockSellerAccount(manager, sellerId))
            const sale = await manager.findOneBy(SellerSale, { id, sellerId })
            if (!sale) throw new NotFoundException('No encontramos la venta.')
            if (sale.status !== 'pending') {
                throw new ConflictException('Solo puedes editar el pago de una venta en revisión.')
            }
            const current = salePaymentVersion(sale.id, sale)
            if (salePaymentVersion(sale.id, dto) === current) return
            if (dto.paymentVersion !== current) {
                throw new ConflictException(
                    'El reporte cambió. Cierra y vuelve a abrir la edición para ver los datos actuales.',
                )
            }

            assertValidPaymentDay(dto.paidOn)
            if (!bank && dto.bankCode !== sale.bankCode) {
                throw new BadRequestException('Elige un banco activo.')
            }
            await this.assertUniqueSalePayment(manager, sale, dto)
            const { amountBs, bankCode, paidOn, reference } = dto
            await manager.update(
                SellerSale,
                { id, sellerId },
                { amountBs, bankCode, paidOn, reference },
            )
        })
    }

    private async assertUniqueSalePayment(
        manager: EntityManager,
        sale: Pick<SellerSale, 'id' | 'sellerId' | 'productId' | 'variantId'>,
        payment: SalePaymentDto,
    ): Promise<void> {
        const duplicate = await manager.existsBy(SellerSale, {
            id: Not(sale.id),
            sellerId: sale.sellerId,
            productId: sale.productId,
            variantId: sale.variantId,
            reference: payment.reference,
            bankCode: payment.bankCode,
            paidOn: payment.paidOn,
            status: In(['pending', 'approved']),
        })
        if (duplicate) {
            throw new ConflictException(
                'Ya reportaste esa referencia para este perfume. Revisa el historial.',
            )
        }
    }

    async review(id: string, adminId: string, dto: ReviewSaleDto): Promise<void> {
        const original = await this.dataSource.manager.findOneBy(SellerSale, { id })
        if (!original) throw new NotFoundException('No encontramos la venta.')
        const returned = await this.dataSource.transaction(async (manager) => {
            await this.lockSellerAccount(manager, original.sellerId)
            const sale = await manager.findOneByOrFail(SellerSale, { id })
            if (salePaymentVersion(sale.id, sale) !== dto.paymentVersion) {
                throw new ConflictException(
                    'El vendedor actualizó el pago. Cierra este diálogo y revisa los datos nuevos.',
                )
            }
            if (sale.status === dto.status) return false
            if (sale.status !== 'pending')
                throw new ConflictException('Esta venta ya fue revisada.')

            const reason = dto.reason?.trim()
            if (dto.status === 'rejected') {
                if (!reason) throw new BadRequestException('Escribe el motivo de rechazo.')
                const locked = await lockStock(manager, [sale.productId])
                const unit = resolveStockUnit(locked, sale.productId, sale.variantId || null)
                if (!unit)
                    throw new ConflictException(
                        'La reserva ya no coincide con el inventario. Revisa el producto antes de rechazar.',
                    )
                await changeStock(manager, 'give', [{ ...unit, quantity: sale.quantity }])
            }
            await manager.update(
                SellerSale,
                { id },
                {
                    status: dto.status,
                    reviewedAt: new Date(),
                    reviewedBy: adminId,
                    rejectionReason: dto.status === 'rejected' ? reason : null,
                },
            )
            return dto.status === 'rejected'
        })
        if (returned) this.cache.invalidate('catalog')
    }

    async recordPayout(
        sellerId: string,
        adminId: string,
        dto: SellerPayoutDto,
    ): Promise<SellerPayout> {
        return this.dataSource.transaction(async (manager) => {
            // Reports, reviews, payout profile edits and settlements serialize per seller.
            await this.lockSellerAccount(manager, sellerId)
            const previous = await manager.findOneBy(SellerPayout, { id: dto.id })
            if (previous) {
                if (
                    previous.sellerId !== sellerId ||
                    previous.amountCents !== dto.amountCents ||
                    previous.amountBs !== dto.amountBs ||
                    previous.reference !== dto.reference ||
                    paymentVersion(previous.payment) !== dto.paymentVersion
                ) {
                    throw new ConflictException('Ese identificador ya corresponde a otro pago.')
                }
                return previous
            }
            if (await manager.existsBy(SellerPayout, { sellerId, reference: dto.reference })) {
                throw new ConflictException('Esa referencia ya está registrada para este vendedor.')
            }
            const profile = await manager.findOneBy(SellerProfile, { sellerId })
            const through = new Date(dto.through)
            if (Number.isNaN(through.getTime()) || through > new Date())
                throw new BadRequestException('La fecha de corte no es válida.')
            const unpaid = unpaidSales(sellerId, through)
            const amountCents = await manager.sum(SellerSale, 'gainCents', unpaid)
            if (
                !profile ||
                paymentVersion(profile.payment) !== dto.paymentVersion ||
                amountCents !== dto.amountCents
            ) {
                throw new ConflictException(
                    'El saldo o los datos de pago cambiaron. Revísalos antes de registrar el pago.',
                )
            }
            const payout = manager.create(SellerPayout, {
                id: dto.id,
                sellerId,
                amountCents,
                amountBs: dto.amountBs,
                reference: dto.reference,
                payment: profile.payment,
                paidAt: new Date(),
                recordedBy: adminId,
            })
            await manager.insert(SellerPayout, payout)
            await manager.update(SellerSale, unpaid, { payoutId: payout.id })
            return payout
        })
    }

    private async balances(sellerId: string, through?: string): Promise<SellerBalances> {
        const [row] = await this.dataSource.query<SellerBalances[]>(
            `
            SELECT
                COALESCE(SUM(gain_cents) FILTER (WHERE status = 'pending'), 0)::float8 AS "pendingCents",
                COALESCE(SUM(gain_cents) FILTER (WHERE status = 'approved' AND payout_id IS NULL AND ($2::timestamptz IS NULL OR reviewed_at <= $2)), 0)::float8 AS "unpaidCents",
                COALESCE(SUM(gain_cents) FILTER (WHERE payout_id IS NOT NULL), 0)::float8 AS "paidCents"
            FROM seller_sales WHERE seller_id = $1
        `,
            [sellerId, through ?? null],
        )
        return row ?? { pendingCents: 0, unpaidCents: 0, paidCents: 0 }
    }

    private async lockSellerAccount(manager: EntityManager, id: string): Promise<User> {
        const user = await manager.findOne(User, {
            where: { id },
            lock: { mode: 'pessimistic_write' },
        })
        if (!user) throw new NotFoundException('No encontramos al vendedor.')
        return user
    }

    private assertActiveSeller(user: User): void {
        if (user.role !== Role.SELLER || !user.isActive)
            throw new ForbiddenException('La cuenta debe ser de un vendedor activo.')
    }
}
