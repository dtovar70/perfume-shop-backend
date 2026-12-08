import {
    Body,
    Controller,
    Get,
    Header,
    HttpCode,
    Param,
    ParseUUIDPipe,
    Patch,
    Post,
    Put,
    Query,
} from '@nestjs/common'
import { Role } from '../auth/role.enum.js'
import { CurrentUser } from '../common/decorators/current-user.decorator.js'
import { Roles } from '../common/decorators/roles.decorator.js'
import type { AuthUser } from '../common/types/auth-user.js'
import {
    CopySellerOffersDto,
    EditSalePaymentDto,
    ReviewSaleDto,
    SalesQueryDto,
    SellerOfferDto,
    SellerOfferCopyQueryDto,
    SellerOfferPricesQueryDto,
    SellerPageDto,
    SellerPaymentDto,
    SellerPayoutDto,
    SellerReportDto,
} from './sellers.dto.js'
import { SellersService } from './sellers.service.js'

@Roles(Role.SELLER)
@Controller('seller')
export class SellerController {
    constructor(private readonly sellers: SellersService) {}

    @Get()
    @Header('Cache-Control', 'no-store')
    home(@CurrentUser() user: AuthUser) {
        return this.sellers.sellerHome(user.id)
    }

    @Get('catalog')
    @Header('Cache-Control', 'no-store')
    catalog(@CurrentUser() user: AuthUser, @Query() query: SellerPageDto) {
        return this.sellers.catalog(user.id, query.page)
    }

    @Get('sales')
    @Header('Cache-Control', 'no-store')
    sales(@CurrentUser() user: AuthUser, @Query() query: SalesQueryDto) {
        return this.sellers.listSales(user.id, query)
    }

    @Post('sales')
    report(@CurrentUser() user: AuthUser, @Body() dto: SellerReportDto) {
        return this.sellers.report(user.id, dto)
    }

    @Patch('sales/:id')
    @HttpCode(204)
    editSalePayment(
        @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
        @CurrentUser() user: AuthUser,
        @Body() dto: EditSalePaymentDto,
    ) {
        return this.sellers.editSalePayment(user.id, id, dto)
    }

    @Get('payouts')
    @Header('Cache-Control', 'no-store')
    payouts(@CurrentUser() user: AuthUser, @Query() query: SellerPageDto) {
        return this.sellers.payouts(user.id, query.page)
    }

    @Put('payment')
    @HttpCode(204)
    payment(@CurrentUser() user: AuthUser, @Body() dto: SellerPaymentDto) {
        return this.sellers.savePayment(user.id, dto)
    }
}

@Roles(Role.ADMIN)
@Controller('admin/sellers')
export class AdminSellersController {
    constructor(private readonly sellers: SellersService) {}

    @Get()
    @Header('Cache-Control', 'no-store')
    list(@Query() query: SellerPageDto) {
        return this.sellers.listSellers(query.page)
    }

    @Get(':sellerId')
    @Header('Cache-Control', 'no-store')
    details(@Param('sellerId') sellerId: string) {
        return this.sellers.details(sellerId)
    }

    @Get(':sellerId/offers')
    @Header('Cache-Control', 'no-store')
    assignedOffers(@Param('sellerId') sellerId: string, @Query() query: SellerPageDto) {
        return this.sellers.assignedOffers(sellerId, query.page)
    }

    @Get(':sellerId/offer-prices')
    @Header('Cache-Control', 'no-store')
    offerPrices(@Param('sellerId') sellerId: string, @Query() query: SellerOfferPricesQueryDto) {
        return this.sellers.offerPrices(sellerId, query.productIds)
    }

    @Get(':sellerId/offer-copy')
    @Header('Cache-Control', 'no-store')
    previewOfferCopy(@Param('sellerId') sellerId: string, @Query() query: SellerOfferCopyQueryDto) {
        return this.sellers.previewOfferCopy(sellerId, query)
    }

    @Post(':sellerId/offer-copy')
    @HttpCode(200)
    copyOffers(@Param('sellerId') sellerId: string, @Body() dto: CopySellerOffersDto) {
        return this.sellers.copyOffers(sellerId, dto)
    }

    @Get(':sellerId/offers/:productId')
    @Header('Cache-Control', 'no-store')
    offers(@Param('sellerId') sellerId: string, @Param('productId') productId: string) {
        return this.sellers.offers(sellerId, productId)
    }

    @Put(':sellerId/offers')
    @HttpCode(204)
    saveOffer(@Param('sellerId') sellerId: string, @Body() dto: SellerOfferDto) {
        return this.sellers.saveOffer(sellerId, dto)
    }

    @Get(':sellerId/sales')
    @Header('Cache-Control', 'no-store')
    sales(@Param('sellerId') sellerId: string, @Query() query: SalesQueryDto) {
        return this.sellers.listSales(sellerId, query)
    }

    @Patch('sales/:id')
    @HttpCode(204)
    review(
        @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
        @CurrentUser() user: AuthUser,
        @Body() dto: ReviewSaleDto,
    ) {
        return this.sellers.review(id, user.id, dto)
    }

    @Get(':sellerId/payouts')
    @Header('Cache-Control', 'no-store')
    payouts(@Param('sellerId') sellerId: string, @Query() query: SellerPageDto) {
        return this.sellers.payouts(sellerId, query.page)
    }

    @Post(':sellerId/payouts')
    payout(
        @Param('sellerId') sellerId: string,
        @CurrentUser() user: AuthUser,
        @Body() dto: SellerPayoutDto,
    ) {
        return this.sellers.recordPayout(sellerId, user.id, dto)
    }
}
