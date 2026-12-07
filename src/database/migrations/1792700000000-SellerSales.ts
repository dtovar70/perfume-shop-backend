import type { MigrationInterface, QueryRunner } from 'typeorm'

export class SellerSales1792700000000 implements MigrationInterface {
    name = 'SellerSales1792700000000'

    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TYPE "Role" ADD VALUE 'SELLER'`)
        await queryRunner.query(`
            CREATE TABLE seller_profiles (
                seller_id text PRIMARY KEY REFERENCES users(id),
                payment jsonb NOT NULL
            );
            CREATE TABLE seller_offers (
                seller_id text NOT NULL REFERENCES users(id),
                product_id text NOT NULL REFERENCES products(id) ON DELETE CASCADE,
                variant_id text NOT NULL,
                cost_cents bigint NOT NULL CHECK (cost_cents >= 0),
                PRIMARY KEY (seller_id, product_id, variant_id)
            );
            CREATE TABLE seller_payouts (
                id uuid PRIMARY KEY,
                seller_id text NOT NULL REFERENCES users(id),
                amount_cents bigint NOT NULL CHECK (amount_cents > 0),
                amount_bs numeric(14,2) NOT NULL CHECK (amount_bs > 0),
                reference text NOT NULL,
                payment jsonb NOT NULL,
                paid_at timestamptz NOT NULL,
                recorded_by text NOT NULL REFERENCES users(id),
                UNIQUE (seller_id, reference)
            );
            CREATE TABLE seller_sales (
                id uuid PRIMARY KEY,
                seller_id text NOT NULL REFERENCES users(id),
                product_id text NOT NULL,
                variant_id text NOT NULL,
                product_name text NOT NULL,
                quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 1000),
                retail_cents bigint NOT NULL,
                cost_cents bigint NOT NULL,
                gain_cents bigint NOT NULL CHECK (gain_cents > 0),
                reference text NOT NULL,
                bank_code text NOT NULL,
                paid_on date NOT NULL,
                amount_bs numeric(14,2) NOT NULL CHECK (amount_bs > 0),
                expected_bs numeric(14,2),
                status text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
                reported_at timestamptz NOT NULL,
                reviewed_at timestamptz,
                reviewed_by text REFERENCES users(id),
                rejection_reason text,
                payout_id uuid REFERENCES seller_payouts(id),
                CHECK (cost_cents >= 0 AND retail_cents > cost_cents),
                CHECK (payout_id IS NULL OR status = 'approved')
            );
            CREATE INDEX seller_sales_history_idx ON seller_sales(seller_id, reported_at DESC, id);
            CREATE INDEX seller_sales_pending_stock_idx ON seller_sales(product_id, variant_id)
                WHERE status = 'pending';
            CREATE INDEX seller_sales_unpaid_idx ON seller_sales(seller_id)
                WHERE status = 'approved' AND payout_id IS NULL;
            CREATE INDEX seller_payouts_history_idx ON seller_payouts(seller_id, paid_at DESC, id);
            INSERT INTO app_settings (key, value)
            VALUES ('seller_reminder_cutoff', to_jsonb(((now() AT TIME ZONE 'America/Caracas')::date - 1)::text));
        `)
    }

    async down(): Promise<void> {
        throw new Error(
            'La migración de vendedores conserva saldos e historial. Usa una corrección hacia adelante.',
        )
    }
}
