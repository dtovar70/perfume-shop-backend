import { Module } from '@nestjs/common'
import { CatalogsModule } from '../catalogs/catalogs.module.js'
import { ContentModule } from '../content/content.module.js'
import { ExchangeRateModule } from '../exchange-rate/exchange-rate.module.js'
import { MailModule } from '../mail/mail.module.js'
import { SellerReminder } from './seller-reminder.js'
import { AdminSellersController, SellerController } from './sellers.controller.js'
import { SellersService } from './sellers.service.js'

@Module({
    imports: [CatalogsModule, ContentModule, ExchangeRateModule, MailModule],
    controllers: [SellerController, AdminSellersController],
    providers: [SellersService, SellerReminder],
})
export class SellersModule {}
