import { describe, expect, it } from 'vitest'
import {
  bookingConfirmationEmail,
  showtimeCancellationEmail,
  guestLinkEmail,
  passwordResetEmail,
  staffInvitationEmail,
} from './templates.js'

describe('Arabic mail templates', () => {
  it('renders RTL booking confirmation with frozen details and one private link', () => {
    const url = 'https://example.com/guest/bookings/bkg_1?token=gl_secret'
    const mail = bookingConfirmationEmail({
      reference: 'bkg_1',
      filmTitle: 'فيلم <تجريبي>',
      startsAt: '2030-07-15T16:00:00.000Z',
      auditoriumName: 'القاعة ١',
      seatLabels: ['A1', 'A2'],
      totalPiastres: 5000,
      url,
    })

    expect(mail.subject).toContain('bkg_1')
    expect(mail.text).toContain('فيلم <تجريبي>')
    expect(mail.text).toContain('القاعة ١')
    expect(mail.text).toContain('A1، A2')
    expect(mail.text.match(/https?:\/\//g)).toHaveLength(1)
    expect(mail.text).toContain(url)
    expect(mail.html).toContain('<html lang="ar" dir="rtl">')
    expect(mail.html).toContain('<div lang="ar" dir="rtl">')
    expect(mail.html).toContain('<title>')
    expect(mail.html).toContain('<h1>')
    expect(mail.html).toContain('&lt;تجريبي&gt;')
    expect(mail.html).toContain('href="https://example.com/guest/bookings/bkg_1?token=gl_secret"')
  })

  it('renders an RTL showtime-cancellation notice without a private link', () => {
    const mail = showtimeCancellationEmail({
      reference: 'bkg_3',
      filmTitle: 'فيلم <تجريبي>',
      startsAt: '2030-07-15T16:00:00.000Z',
      auditoriumName: 'القاعة ١',
      seatLabels: ['A1', 'A2'],
      totalPiastres: 5000,
      reason: 'عطل <المشروع>',
    })

    expect(mail.subject).toContain('bkg_3')
    expect(mail.text).toContain('فيلم <تجريبي>')
    expect(mail.text).toContain('عطل <المشروع>')
    expect(mail.text).toContain('القاعة ١')
    expect(mail.text).toContain('A1، A2')
    expect(mail.text).not.toContain('http')
    expect(mail.text).not.toContain('gl_')
    expect(mail.html).toContain('<html lang="ar" dir="rtl">')
    expect(mail.html).toContain('<div lang="ar" dir="rtl">')
    expect(mail.html).toContain('&lt;تجريبي&gt;')
    expect(mail.html).toContain('&lt;المشروع&gt;')
    expect(mail.html).not.toContain('href=')
  })

  it('keeps the legacy guest-link and auth copy while adding RTL markup', () => {
    const url = 'https://example.com/guest/bookings/bkg_2?token=gl_secret'
    const guest = guestLinkEmail(url)
    expect(guest.subject).toBe('رابط حجزك الخاص')
    expect(guest.text).toBe(`لعرض تفاصيل حجزك استخدم هذا الرابط الخاص: ${url}`)

    const invitation = staffInvitationEmail(url)
    expect(invitation.subject).toBe('دعوة لطاقم السينما — تعيين كلمة المرور')
    expect(invitation.text).toContain('24 ساعة')
    expect(invitation.html).toContain('dir="rtl"')

    const reset = passwordResetEmail(url)
    expect(reset.subject).toBe('إعادة تعيين كلمة المرور')
    expect(reset.text).toContain(url)
    expect(reset.html).toContain('href=')
  })
})
