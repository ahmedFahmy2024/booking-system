import { useId, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription, Button, Card, CardContent } from '@/shared/ui'
import {
  staffAttendanceErrorKey,
  type StaffBookingDetail,
} from '../model/staff-bookings'
import {
  useStaffArrival,
  useStaffNoShow,
  useStaffPayment,
} from '../model/useStaffAttendance'

// A cached clock exposed as an external store: the action becomes available
// within one tick of the showtime start without a page reload. The API still
// re-checks the exact stored instant before accepting the write.
let cachedNow = Date.now()

function subscribeToClock(onChange: () => void) {
  const timer = setInterval(() => {
    cachedNow = Date.now()
    onChange()
  }, 30_000)
  return () => clearInterval(timer)
}

function useStaffNow() {
  return useSyncExternalStore(
    subscribeToClock,
    () => cachedNow,
    () => 0,
  )
}

function NoShowConfirmation({
  isPending,
  onConfirm,
  onKeep,
}: {
  isPending: boolean
  onConfirm: () => void
  onKeep: () => void
}) {
  const { t } = useTranslation('staffBookings')
  const questionId = useId()
  return (
    <div className="flex flex-col gap-2 rounded-md border p-3" aria-labelledby={questionId}>
      <p id={questionId} className="text-sm">
        {t('noShowQuestion')}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={isPending} onClick={onConfirm}>
          {isPending ? t('saving') : t('confirmNoShow')}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={isPending} onClick={onKeep}>
          {t('keepBooking')}
        </Button>
      </div>
    </div>
  )
}

/**
 * D5: arrival and venue payment are independent actions; no-show is a separate
 * two-step action that is only offered to an unattended booking from start time.
 * Every write is a TanStack Query mutation that refreshes the pinned staff reads.
 */
export function StaffBookingActions({ booking }: { booking: StaffBookingDetail }) {
  const { t } = useTranslation('staffBookings')
  const [confirmingNoShow, setConfirmingNoShow] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const currentTime = useStaffNow()
  const arrival = useStaffArrival()
  const payment = useStaffPayment()
  const noShow = useStaffNoShow()
  const isPending = arrival.isPending || payment.isPending || noShow.isPending

  const canArrive = booking.status === 'confirmed' && !booking.arrivedAt
  const canPay = booking.status !== 'cancelled' && !booking.paidAt
  const canNoShow =
    booking.status === 'confirmed' &&
    !booking.arrivedAt &&
    new Date(booking.startsAt).getTime() <= currentTime

  if (booking.status === 'cancelled') return null

  const onError = (reason: unknown) => setError(reason)
  const startAction = () => setError(null)

  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">{t('attendanceHeading')}</h2>
        <div className="flex flex-wrap gap-2">
          {canArrive && (
            <Button
              type="button"
              variant="outline"
              disabled={isPending}
              onClick={() => {
                startAction()
                arrival.mutate(booking.id, { onError })
              }}
            >
              {t('recordArrival')}
            </Button>
          )}
          {canPay && (
            <Button
              type="button"
              variant="outline"
              disabled={isPending}
              onClick={() => {
                startAction()
                payment.mutate(booking.id, { onError })
              }}
            >
              {t('recordPayment')}
            </Button>
          )}
          {canNoShow && !confirmingNoShow && (
            <Button
              type="button"
              variant="outline"
              disabled={isPending}
              onClick={() => {
                startAction()
                setConfirmingNoShow(true)
              }}
            >
              {t('markNoShow')}
            </Button>
          )}
        </div>

        {confirmingNoShow && (
          <NoShowConfirmation
            isPending={isPending}
            onConfirm={() => {
              startAction()
              noShow.mutate(booking.id, {
                onError,
                onSuccess: () => setConfirmingNoShow(false),
              })
            }}
            onKeep={() => setConfirmingNoShow(false)}
          />
        )}

        {error !== null && (
          <Alert variant="destructive">
            <AlertDescription>{t(staffAttendanceErrorKey(error))}</AlertDescription>
          </Alert>
        )}
      </CardContent>
    </Card>
  )
}
