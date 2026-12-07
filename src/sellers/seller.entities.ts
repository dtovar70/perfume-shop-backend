import { Column, Entity, PrimaryColumn } from 'typeorm'
import { decimalTransformer } from '../database/decimal.transformer.js'

export interface SellerPayment {
    bankCode: string
    bankName: string
    phone: string
    idNumber: string
    holderName: string
}

@Entity('seller_profiles')
export class SellerProfile {
    @PrimaryColumn({ name: 'seller_id', type: 'text' })
    sellerId: string

    @Column({ type: 'jsonb' })
    payment: SellerPayment
}

@Entity('seller_offers')
export class SellerOffer {
    @PrimaryColumn({ name: 'seller_id', type: 'text' })
    sellerId: string

    @PrimaryColumn({ name: 'product_id', type: 'text' })
    productId: string

    /** Empty for a product without variants. */
    @PrimaryColumn({ name: 'variant_id', type: 'text' })
    variantId: string

    @Column({ name: 'cost_cents', type: 'bigint', transformer: decimalTransformer })
    costCents: number
}

export const SALE_STATUSES = ['pending', 'approved', 'rejected'] as const
export type SaleStatus = (typeof SALE_STATUSES)[number]

@Entity('seller_sales')
export class SellerSale {
    /** Client-generated UUID, reused when retrying the same report. */
    @PrimaryColumn({ type: 'uuid' })
    id: string

    @Column({ name: 'seller_id', type: 'text' })
    sellerId: string

    @Column({ name: 'product_id', type: 'text' })
    productId: string

    @Column({ name: 'variant_id', type: 'text' })
    variantId: string

    @Column({ name: 'product_name', type: 'text' })
    productName: string

    @Column({ type: 'integer' })
    quantity: number

    @Column({ name: 'retail_cents', type: 'bigint', transformer: decimalTransformer })
    retailCents: number

    @Column({ name: 'cost_cents', type: 'bigint', transformer: decimalTransformer })
    costCents: number

    @Column({ name: 'gain_cents', type: 'bigint', transformer: decimalTransformer })
    gainCents: number

    @Column({ type: 'text' })
    reference: string

    @Column({ name: 'bank_code', type: 'text' })
    bankCode: string

    @Column({ name: 'paid_on', type: 'date' })
    paidOn: string

    @Column({
        name: 'amount_bs',
        type: 'numeric',
        precision: 14,
        scale: 2,
        transformer: decimalTransformer,
    })
    amountBs: number

    @Column({
        name: 'expected_bs',
        type: 'numeric',
        precision: 14,
        scale: 2,
        nullable: true,
        transformer: decimalTransformer,
    })
    expectedBs: number | null

    @Column({ type: 'text' })
    status: SaleStatus

    @Column({ name: 'reported_at', type: 'timestamptz' })
    reportedAt: Date

    @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true })
    reviewedAt: Date | null

    @Column({ name: 'reviewed_by', type: 'text', nullable: true })
    reviewedBy: string | null

    @Column({ name: 'rejection_reason', type: 'text', nullable: true })
    rejectionReason: string | null

    @Column({ name: 'payout_id', type: 'uuid', nullable: true })
    payoutId: string | null
}

@Entity('seller_payouts')
export class SellerPayout {
    @PrimaryColumn({ type: 'uuid' })
    id: string

    @Column({ name: 'seller_id', type: 'text' })
    sellerId: string

    @Column({ name: 'amount_cents', type: 'bigint', transformer: decimalTransformer })
    amountCents: number

    @Column({
        name: 'amount_bs',
        type: 'numeric',
        precision: 14,
        scale: 2,
        transformer: decimalTransformer,
    })
    amountBs: number

    @Column({ type: 'text' })
    reference: string

    @Column({ type: 'jsonb' })
    payment: SellerPayment

    @Column({ name: 'paid_at', type: 'timestamptz' })
    paidAt: Date

    @Column({ name: 'recorded_by', type: 'text' })
    recordedBy: string
}
