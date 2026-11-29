import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { formatCairoDateTime, formatEgp } from '@/shared/lib'
import { AsyncSection, Badge, Card, CardContent, Skeleton } from '@/shared/ui'
import { useStaffBooking, useStaffOccupancy } from '../model/useStaffBookings'
import type { StaffBookingDetail, StaffBookingsSearch } from '../model/staff-bookings'
import { StaffBookingActions } from './StaffBookingActions'

function OccupancyPanel({ showtimeId }: { showtimeId: string }) {
  const { t, i18n } = useTranslation('staffBookings')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const { data } = useStaffOccupancy(showtimeId)

  const stats = [
    [t('occupancyTotal'), data.totalSeats],
    [t('occupancyOutOfService'), data.outOfServiceSeats],
    [t('occupancyBooked'), data.bookedSeats],
    [t('occupancyAvailable'), data.availableSeats],
  ] as const

  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">{t('occupancyHeading')}</h2>
        <p className="text-sm text-muted-foreground">
          <bdi dir="auto">{data.filmTitle}</bdi> ·{' '}
          <bdi dir="auto">{formatCairoDateTime(data.startsAt, locale)}</bdi>
        </p>
        <dl className="grid gap-2 min-[701px]:grid-cols-4">
          {stats.map(([label, value]) => (
            <div key={label} className="flex flex-col">
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm">{t('occupancyPercent', { percent: data.occupancyPercent })}</p>
      </CardContent>
    </Card>
  )
}

function DetailLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap gap-1">
      <dt className="text-muted-foreground">{label}:</dt>
      <dd>
        <bdi dir="auto">{value}</bdi>
      </dd>
    </div>
  )
}

const STATUS_BADGE = {
  confirmed: { variant: 'default', key: 'statusConfirmed' },
  cancelled: { variant: 'secondary', key: 'statusCancelled' },
  no_show: { variant: 'destructive', key: 'statusNoShow' },
} as const

function StatusBadge({ status }: { status: keyof typeof STATUS_BADGE }) {
  const { t } = useTranslation('staffBookings')
  const { variant, key } = STATUS_BADGE[status]
  return <Badge variant={variant}>{t(key)}</Badge>
}

function AttendanceDetails({
  data,
  locale,
}: {
  data: StaffBookingDetail
  locale: string
}) {
  const { t } = useTranslation('staffBookings')
  const entries = [
    { time: data.arrivedAt, actor: data.arrivedByUserId, label: t('arrivedAt'), actorLabel: t('arrivedBy') },
    { time: data.paidAt, actor: data.paidByUserId, label: t('paidAt'), actorLabel: t('paidBy') },
    { time: data.noShowAt, actor: data.noShowByUserId, label: t('noShowAt'), actorLabel: t('noShowBy') },
  ]

  return (
    <>
      {entries.flatMap((entry) =>
        entry.time
          ? [
              <DetailLine
                key={`${entry.label}-time`}
                label={entry.label}
                value={formatCairoDateTime(entry.time, locale)}
              />,
              ...(entry.actor
                ? [
                    <DetailLine
                      key={`${entry.label}-actor`}
                      label={entry.actorLabel}
                      value={entry.actor}
                    />,
                  ]
                : []),
            ]
          : [],
      )}
    </>
  )
}

export function StaffBookingDetailPage({
  bookingId,
  backSearch,
}: {
  bookingId: string
  backSearch: StaffBookingsSearch
}) {
  const { t, i18n } = useTranslation('staffBookings')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const { data } = useStaffBooking(bookingId)

  return (
    <main className="mx-auto flex max-w-[900px] flex-col gap-6 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">{t('detailHeading')}</h1>
        <Link to="/staff/bookings" search={backSearch} className="underline underline-offset-4">
          {t('backToList')}
        </Link>
      </div>

      <Card>
        <CardContent className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <p className="font-medium">
              <bdi dir="auto">{data.reference}</bdi>
            </p>
            <StatusBadge status={data.status} />
          </div>
          <dl className="flex flex-col gap-2">
            {data.kind === 'cinema' ? (
              <>
                <DetailLine label={t('film')} value={data.filmTitle} />
                <DetailLine label={t('auditorium')} value={data.auditoriumName} />
                <DetailLine label={t('seats')} value={data.seatLabels.join('، ')} />
              </>
            ) : (
              <DetailLine label={t('service')} value={data.serviceName ?? data.reference} />
            )}
            <DetailLine label={t('showtime')} value={formatCairoDateTime(data.startsAt, locale)} />
            <DetailLine label={t('guestName')} value={data.customerName} />
            <DetailLine label={t('email')} value={data.customerEmail} />
            {data.totalPiastres !== null && (
              <DetailLine label={t('total')} value={formatEgp(data.totalPiastres, locale)} />
            )}
            {data.cancelledAt && (
              <>
                <DetailLine label={t('cancelledAt')} value={formatCairoDateTime(data.cancelledAt, locale)} />
                {data.cancelledByUserId && (
                  <DetailLine label={t('cancelledBy')} value={data.cancelledByUserId} />
                )}
                {data.cancellationReason && (
                  <DetailLine label={t('cancellationReason')} value={data.cancellationReason} />
                )}
              </>
            )}
            <AttendanceDetails data={data} locale={locale} />
          </dl>
          <p className="text-sm text-muted-foreground">
            {data.guestLinkSent ? t('guestLinkSent') : t('guestLinkNotSent')}
          </p>
        </CardContent>
      </Card>

      <StaffBookingActions booking={data} />

      {data.showtimeId && (
        <AsyncSection
          fallback={<Skeleton className="h-32 w-full" aria-hidden="true" />}
          errorTitle={t('occupancyLoadError')}
        >
          <OccupancyPanel showtimeId={data.showtimeId} />
        </AsyncSection>
      )}
    </main>
  )
}
