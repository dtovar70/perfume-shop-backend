import { latestSellerCutoff } from './seller-reminder.js'

describe('Corte quincenal de vendedores', () => {
    it.each([
        ['2026-12-15T12:59:59Z', '2026-11-30'],
        ['2026-12-15T13:00:00Z', '2026-12-15'],
        ['2026-12-30T19:00:00Z', '2026-12-15'],
        ['2026-12-31T13:00:00Z', '2026-12-31'],
        ['2027-01-01T02:00:00Z', '2026-12-31'],
        ['2027-01-05T18:00:00Z', '2026-12-31'],
        ['2027-02-28T13:00:00Z', '2027-02-28'],
        ['2028-02-28T18:00:00Z', '2028-02-15'],
        ['2028-02-29T13:00:00Z', '2028-02-29'],
    ])('para %s devuelve %s', (now, cutoff) => {
        expect(latestSellerCutoff(new Date(now))).toBe(cutoff)
    })
})
