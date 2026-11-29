import { useNavigate } from '@tanstack/react-router'
import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { formatCairoDateTime } from '@/shared/lib'
import {
  Badge,
  Button,
  Card,
  CardContent,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Field,
  FieldGroup,
  FieldLabel,
  NativeSelect,
  NativeSelectOption,
  Spinner,
} from '@/shared/ui'
import {
  ACTIVITY_ACTIONS,
  ACTIVITY_OUTCOMES,
  ACTIVITY_TARGET_TYPES,
  activityLabelKey,
  type StaffActivitySearch,
} from '../model/staff-activity'
import { useStaffActivity } from '../model/useStaffActivity'

function searchKey(search: StaffActivitySearch) {
  return `${search.action}|${search.outcome}|${search.targetType}|${search.page}|${search.pageSize}`
}

export function StaffActivityPage({ search }: { search: StaffActivitySearch }) {
  const { t, i18n } = useTranslation('staffActivity')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const navigate = useNavigate({ from: '/staff/activity' })
  const { data, isFetching } = useStaffActivity(search)
  // The machine vocabularies and the namespace keys are kept in sync by the
  // model and both locale files; the cast bridges them for i18next's typed t.
  const label = (prefix: 'action' | 'outcome' | 'target', value: string) =>
    t(activityLabelKey(prefix, value) as never)

  const goTo = (patch: Partial<StaffActivitySearch>) =>
    navigate({ search: (previous) => ({ ...previous, ...patch }) })

  const onApply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    goTo({
      action: String(form.get('action') ?? '') as StaffActivitySearch['action'],
      outcome: String(form.get('outcome') ?? '') as StaffActivitySearch['outcome'],
      targetType: String(form.get('targetType') ?? '') as StaffActivitySearch['targetType'],
      page: 1,
    })
  }

  return (
    <main className="mx-auto flex max-w-[1100px] flex-col gap-6 px-4 py-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold">{t('heading')}</h1>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {t('resultsCount', { count: data.total })}
          {isFetching && (
            <span role="status" className="ms-2 inline-flex items-center gap-1">
              <Spinner aria-hidden="true" />
              {t('fetching')}
            </span>
          )}
        </p>
      </div>
      <p className="text-sm text-muted-foreground">{t('intro')}</p>

      <Card>
        <CardContent>
          <form
            key={searchKey(search)}
            onSubmit={onApply}
            className="flex flex-col gap-4"
            aria-label={t('filtersHeading')}
          >
            <FieldGroup className="grid gap-3 min-[701px]:grid-cols-3">
              <Field>
                <FieldLabel htmlFor="activity-action">{t('actionFilter')}</FieldLabel>
                <NativeSelect id="activity-action" name="action" defaultValue={search.action}>
                  <NativeSelectOption value="">{t('allActions')}</NativeSelectOption>
                  {ACTIVITY_ACTIONS.map((action) => (
                    <NativeSelectOption key={action} value={action}>
                      {label('action', action)}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel htmlFor="activity-outcome">{t('outcomeFilter')}</FieldLabel>
                <NativeSelect id="activity-outcome" name="outcome" defaultValue={search.outcome}>
                  <NativeSelectOption value="">{t('allOutcomes')}</NativeSelectOption>
                  {ACTIVITY_OUTCOMES.map((outcome) => (
                    <NativeSelectOption key={outcome} value={outcome}>
                      {label('outcome', outcome)}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel htmlFor="activity-target">{t('targetFilter')}</FieldLabel>
                <NativeSelect
                  id="activity-target"
                  name="targetType"
                  defaultValue={search.targetType}
                >
                  <NativeSelectOption value="">{t('allTargets')}</NativeSelectOption>
                  {ACTIVITY_TARGET_TYPES.map((target) => (
                    <NativeSelectOption key={target} value={target}>
                      {label('target', target)}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
            </FieldGroup>
            <div className="flex flex-wrap gap-2">
              <Button type="submit">{t('applyFilters')}</Button>
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  goTo({ action: '', outcome: '', targetType: '', page: 1 })
                }
              >
                {t('clearFilters')}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {data.items.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{t('emptyTitle')}</EmptyTitle>
            <EmptyDescription>{t('emptyDescription')}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <Card>
          <CardContent>
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">{t('heading')}</caption>
              <thead>
                <tr className="border-b text-start">
                  <th scope="col" className="p-2 text-start font-medium">
                    {t('timeColumn')}
                  </th>
                  <th scope="col" className="p-2 text-start font-medium">
                    {t('actorColumn')}
                  </th>
                  <th scope="col" className="p-2 text-start font-medium">
                    {t('actionColumn')}
                  </th>
                  <th scope="col" className="p-2 text-start font-medium">
                    {t('outcomeColumn')}
                  </th>
                  <th scope="col" className="p-2 text-start font-medium">
                    {t('targetColumn')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.id} className="border-b last:border-0">
                    <td className="p-2">{formatCairoDateTime(item.occurredAt, locale)}</td>
                    <td className="p-2">{item.actorName ?? item.actorUserId ?? t('unknownActor')}</td>
                    <td className="p-2">{label('action', item.action)}</td>
                    <td className="p-2">
                      <Badge variant="secondary">
                        {label('outcome', item.outcome)}
                      </Badge>
                    </td>
                    <td className="p-2">
                      {label('target', item.targetType)}: {item.targetId}
                      {item.reason && <span className="block text-muted-foreground">{item.reason}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      <nav className="flex flex-wrap items-center justify-between gap-2" aria-label={t('paginationLabel')}>
        <Button
          type="button"
          variant="outline"
          disabled={search.page <= 1}
          onClick={() => goTo({ page: search.page - 1 })}
        >
          {t('previousPage')}
        </Button>
        <p aria-live="polite">{t('pageInfo', { page: data.page, pageCount: data.pageCount })}</p>
        <Button
          type="button"
          variant="outline"
          disabled={search.page >= data.pageCount}
          onClick={() => goTo({ page: search.page + 1 })}
        >
          {t('nextPage')}
        </Button>
      </nav>
    </main>
  )
}
