import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatCairoDateTime } from '@/shared/lib'
import { Alert, AlertDescription, Button, Card, CardContent } from '@/shared/ui'
import {
  staffDeliveryErrorKey,
  type StaffBookingDetail,
  type StaffDeliveryMessageKey,
} from '../model/staff-bookings'
import { useStaffResendGuestLink } from '../model/useStaffDelivery'
import { useStaffNow } from '../model/useStaffNow'

const DELIVERY_KEYS = {
  none: 'deliveryNone',
  pending: 'deliveryPending',
  processing: 'deliveryProcessing',
  accepted: 'deliveryAccepted',
  delivered: 'deliveryDelivered',
  failed: 'deliveryFailed',
} as const

/** B7.3: delivery state and a resend of the same unexpired private link. */
export function GuestLinkDeliveryPanel({ booking }: { booking: StaffBookingDetail }) {
  const { t, i18n } = useTranslation('staffBookings')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const [error, setError] = useState<StaffDeliveryMessageKey | null>(null)
  const resend = useStaffResendGuestLink()
  const currentTime = useStaffNow()
  const { guestLinkSent, guestLinkExpiresAt, guestLinkDelivery } = booking
  const canResend =
    guestLinkSent &&
    Boolean(guestLinkExpiresAt) &&
    new Date(guestLinkExpiresAt!).getTime() > currentTime
  const stampedAt = guestLinkDelivery.deliveredAt ?? guestLinkDelivery.acceptedAt

  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">{t('deliveryHeading')}</h2>
        <p className="text-sm">
          {t('deliveryStatus')}: {t(DELIVERY_KEYS[guestLinkDelivery.status])}
        </p>
        {stampedAt && (
          <p className="text-sm text-muted-foreground">
            <bdi dir="auto">{formatCairoDateTime(stampedAt, locale)}</bdi>
          </p>
        )}
        {canResend && (
          <div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={resend.isPending}
              onClick={() => {
                setError(null)
                resend.mutate(booking.id, {
                  onError: (reason) => setError(staffDeliveryErrorKey(reason)),
                })
              }}
            >
              {resend.isPending ? t('saving') : t('resendGuestLink')}
            </Button>
          </div>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{t(error)}</AlertDescription>
          </Alert>
        )}
      </CardContent>
    </Card>
  )
}
