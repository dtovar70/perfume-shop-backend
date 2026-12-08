import { Transform, Type } from 'class-transformer'
import {
    ArrayMaxSize,
    ArrayNotEmpty,
    IsArray,
    IsBoolean,
    IsIn,
    IsISO8601,
    IsInt,
    IsNotEmpty,
    IsNumber,
    IsOptional,
    IsString,
    IsUUID,
    Matches,
    Max,
    MaxLength,
    Min,
    ValidateIf,
    ValidateNested,
} from 'class-validator'
import { ID_NUMBER_PATTERN, VE_MOBILE_PATTERN } from '../common/validation/ve-formats.js'
import { toBoolean, toStringArray } from '../products/dto/query-transforms.js'
import { SALE_STATUSES, type SaleStatus } from './seller.entities.js'

const MAX_UNIT_CENTS = 19_999_999_998

export class SellerPageDto {
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(1_000_000)
    page = 1
}

export class SalesQueryDto extends SellerPageDto {
    @IsOptional()
    @IsIn(SALE_STATUSES)
    status?: SaleStatus
}

export class SellerOfferPricesQueryDto {
    @Transform(toStringArray)
    @IsArray()
    @ArrayNotEmpty()
    @ArrayMaxSize(20)
    @IsString({ each: true })
    @MaxLength(100, { each: true })
    productIds: string[]
}

export class SellerOfferCopyQueryDto {
    @IsString()
    @IsNotEmpty()
    @MaxLength(100)
    sourceSellerId: string

    @Transform(toBoolean)
    @IsBoolean()
    replaceExisting = false
}

export class CopyOfferPriceDto {
    @IsString()
    @MaxLength(100)
    productId: string

    @IsString()
    @MaxLength(100)
    variantId: string

    @IsInt()
    @Min(0)
    @Max(MAX_UNIT_CENTS)
    costCents: number
}

export class CopySellerOffersDto extends SellerOfferCopyQueryDto {
    @Matches(/^[a-f0-9]{64}$/)
    version: string

    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => CopyOfferPriceDto)
    prices?: CopyOfferPriceDto[]
}

export class SellerOfferDto {
    @IsString()
    @MaxLength(100)
    productId: string

    @IsString()
    @MaxLength(100)
    variantId: string

    /** null revokes the assignment. */
    @ValidateIf((_object, value: unknown) => value !== null)
    @IsInt()
    @Min(0)
    @Max(MAX_UNIT_CENTS)
    costCents: number | null
}

export class SalePaymentDto {
    @Matches(/^\d{6,30}$/, { message: 'Escribe entre 6 y 30 dígitos de la referencia.' })
    reference: string

    @Matches(/^\d{4}$/, { message: 'Elige el banco del pago.' })
    bankCode: string

    @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Indica la fecha del pago.' })
    paidOn: string

    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(0.01)
    @Max(999_999_999_999.99)
    amountBs: number
}

export class SellerReportDto extends SalePaymentDto {
    @IsUUID('4')
    id: string

    @IsString()
    @MaxLength(100)
    productId: string

    @IsString()
    @MaxLength(100)
    variantId: string

    @IsInt()
    @Min(1)
    @Max(1000)
    quantity: number

    @IsInt()
    @Min(1)
    @Max(MAX_UNIT_CENTS)
    retailCents: number

    @IsInt()
    @Min(0)
    @Max(MAX_UNIT_CENTS)
    costCents: number
}

export class EditSalePaymentDto extends SalePaymentDto {
    @Matches(/^[a-f0-9]{64}$/)
    paymentVersion: string
}

export class SellerPaymentDto {
    @Matches(/^\d{4}$/, { message: 'Elige el banco de tu Pago Móvil.' })
    bankCode: string

    @Matches(VE_MOBILE_PATTERN, { message: 'Escribe el teléfono como 0424-1234567.' })
    phone: string

    @Matches(ID_NUMBER_PATTERN, { message: 'Escribe la cédula o RIF como V-12345678.' })
    idNumber: string

    @IsString()
    @MaxLength(100)
    holderName: string
}

export class ReviewSaleDto {
    @Matches(/^[a-f0-9]{64}$/)
    paymentVersion: string

    @IsIn(['approved', 'rejected'])
    status: 'approved' | 'rejected'

    @ValidateIf((dto: ReviewSaleDto) => dto.status === 'rejected' || dto.reason !== undefined)
    @IsString()
    @MaxLength(500)
    reason?: string
}

export class SellerPayoutDto {
    @IsUUID('4')
    id: string

    @IsInt()
    @Min(1)
    @Max(Number.MAX_SAFE_INTEGER)
    amountCents: number

    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(0.01)
    @Max(999_999_999_999.99)
    amountBs: number

    @Matches(/^\d{6,30}$/, { message: 'Escribe entre 6 y 30 dígitos de la referencia del pago.' })
    reference: string

    @IsString()
    @MaxLength(64)
    paymentVersion: string

    @IsISO8601({ strict: true })
    through: string
}
