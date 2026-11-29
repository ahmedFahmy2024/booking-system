/**
 * Server-side Arabic email copy (D6/D7). The API has no i18n runtime: these are
 * explicit Arabic templates, with a plain-text alternative and RTL-safe HTML.
 * Values coming from the database are escaped before entering markup.
 */

export interface RenderedMail {
  subject: string
  text: string
  html: string
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function renderTemplate(input: {
  title: string
  heading: string
  paragraphs: string[]
  action?: { url: string; label: string }
  locale?: string
}): string {
  const locale = input.locale ?? 'ar-EG'
  const dir = locale.startsWith('ar') ? 'rtl' : 'ltr'
  const language = locale.split('-')[0] ?? 'ar'
  const paragraphs = input.paragraphs.map((line) => `<p>${escapeHtml(line)}</p>`).join('\n    ')
  const action = input.action
    ? `<p><a href="${escapeHtml(input.action.url)}">${escapeHtml(input.action.label)}</a></p>`
    : ''
  return `<!doctype html>
<html lang="${language}" dir="${dir}">
  <head>
    <meta charset="utf-8">
    <title>${escapeHtml(input.title)}</title>
  </head>
  <body>
    <div lang="${language}" dir="${dir}">
      <h1>${escapeHtml(input.heading)}</h1>
      ${paragraphs}
      ${action}
    </div>
  </body>
</html>`
}

function cairoDateTime(instant: string | Date): string {
  return new Intl.DateTimeFormat('ar-EG', {
    timeZone: 'Africa/Cairo',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(instant))
}

function egp(piastres: number): string {
  return new Intl.NumberFormat('ar-EG', {
    style: 'currency',
    currency: 'EGP',
  }).format(piastres / 100)
}

/** B4/B7.1: the confirmation email carries the frozen booking details plus the private link. */
export function bookingConfirmationEmail(input: {
  reference: string
  filmTitle: string
  startsAt: string
  auditoriumName: string
  seatLabels: string[]
  totalPiastres: number
  url: string
}): RenderedMail {
  const details = [
    `الفيلم: ${input.filmTitle}`,
    `الموعد: ${cairoDateTime(input.startsAt)} (بتوقيت القاهرة)`,
    `القاعة: ${input.auditoriumName}`,
    `المقاعد: ${input.seatLabels.join('، ')}`,
    `الإجمالي: ${egp(input.totalPiastres)}`,
    `رقم الحجز: ${input.reference}`,
    'الدفع في المكان عند الوصول.',
  ]
  const text = [
    'تم تأكيد حجزك في السينما.',
    ...details,
    `لعرض تفاصيل حجزك أو إلغائه استخدم هذا الرابط الخاص: ${input.url}`,
  ].join('\n')
  return {
    subject: `تأكيد حجزك ${input.reference}`,
    text,
    html: renderTemplate({
      title: `تأكيد حجزك ${input.reference}`,
      heading: 'تم تأكيد حجزك',
      paragraphs: details,
      action: { url: input.url, label: 'عرض تفاصيل حجزك أو إلغاؤه' },
    }),
  }
}

/** Backfilled prototype rows and manual staff resends have no frozen details. */
export function guestLinkEmail(url: string): RenderedMail {
  const text = `لعرض تفاصيل حجزك استخدم هذا الرابط الخاص: ${url}`
  return {
    subject: 'رابط حجزك الخاص',
    text,
    html: renderTemplate({
      title: 'رابط حجزك الخاص',
      heading: 'رابط حجزك الخاص',
      paragraphs: ['استخدم الرابط التالي لعرض تفاصيل حجزك وإلغائه خلال المدة المسموح بها.'],
      action: { url, label: 'عرض تفاصيل حجزك' },
    }),
  }
}

/**
 * B7.2: an admin cancelled the showtime. The frozen confirmation details stay
 * in the notice so a guest can recognise the booking, but no private link or
 * credential is included: a cancelled booking requires no action from them.
 */
export function showtimeCancellationEmail(input: {
  reference: string
  filmTitle: string
  startsAt: string
  auditoriumName: string
  seatLabels: string[]
  totalPiastres: number
  reason: string
}): RenderedMail {
  const details = [
    `الفيلم: ${input.filmTitle}`,
    `الموعد: ${cairoDateTime(input.startsAt)} (بتوقيت القاهرة)`,
    `القاعة: ${input.auditoriumName}`,
    `المقاعد: ${input.seatLabels.join('، ')}`,
    `الإجمالي: ${egp(input.totalPiastres)}`,
    `رقم الحجز: ${input.reference}`,
    `سبب الإلغاء: ${input.reason}`,
    'تم إلغاء حجزك وإتاحة مقاعدك من جديد. لا يلزمك أي إجراء، وللاستفسار تواصل مع السينما واذكر رقم الحجز.',
  ]
  return {
    subject: `إلغاء العرض — حجز ${input.reference}`,
    text: ['نأسف لإلغاء العرض الذي كنت تحجزه.', ...details].join('\n'),
    html: renderTemplate({
      title: `إلغاء العرض — حجز ${input.reference}`,
      heading: 'تم إلغاء العرض',
      paragraphs: ['نأسف لإلغاء العرض الذي كنت تحجزه.', ...details],
    }),
  }
}

export function staffInvitationEmail(url: string): RenderedMail {
  const text = `تمت دعوتك للانضمام إلى طاقم السينما. عيّن كلمة المرور خلال 24 ساعة: ${url}`
  return {
    subject: 'دعوة لطاقم السينما — تعيين كلمة المرور',
    text,
    html: renderTemplate({
      title: 'دعوة لطاقم السينما',
      heading: 'دعوة لطاقم السينما',
      paragraphs: ['عيّن كلمة المرور الخاصة بك خلال 24 ساعة من استلام هذه الدعوة.'],
      action: { url, label: 'تعيين كلمة المرور' },
    }),
  }
}

export function passwordResetEmail(url: string): RenderedMail {
  const text = `لتعيين كلمة مرور جديدة استخدم هذا الرابط: ${url}`
  return {
    subject: 'إعادة تعيين كلمة المرور',
    text,
    html: renderTemplate({
      title: 'إعادة تعيين كلمة المرور',
      heading: 'إعادة تعيين كلمة المرور',
      paragraphs: ['استخدم الرابط التالي لتعيين كلمة مرور جديدة لحسابك.'],
      action: { url, label: 'إعادة تعيين كلمة المرور' },
    }),
  }
}
