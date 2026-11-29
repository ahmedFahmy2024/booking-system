import { useSearch, type ErrorComponentProps } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { StaffActivityPage } from '@/pages/staff-activity'
import { RouteError } from './route-error'

/** Thin adapter: the page slice owns the UI, this file owns router wiring. */
export function StaffActivityRouteComponent() {
  const search = useSearch({ from: '/staff/activity' })
  return <StaffActivityPage search={search} />
}

export function StaffActivityRouteError(_props: ErrorComponentProps) {
  const { t } = useTranslation('staffActivity')
  return <RouteError title={t('loadError')} />
}
