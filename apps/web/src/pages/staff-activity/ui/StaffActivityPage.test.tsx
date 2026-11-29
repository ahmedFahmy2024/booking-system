import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/app/providers/locale/i18n'
import type { StaffActivityList, StaffActivitySearch } from '../model/staff-activity'
import { StaffActivityPage } from './StaffActivityPage'

const mocks = vi.hoisted(() => ({
  useStaffActivity: vi.fn(),
  navigate: vi.fn(),
}))

vi.mock('../model/useStaffActivity', () => ({ useStaffActivity: mocks.useStaffActivity }))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
  Link: ({ children }: { children: ReactNode }) => <a href="#detail">{children}</a>,
}))

const search: StaffActivitySearch = {
  action: '',
  outcome: '',
  targetType: '',
  page: 1,
  pageSize: 20,
}

const list: StaffActivityList = {
  items: [
    {
      id: '33333333-3333-4333-8333-333333333333',
      action: 'booking.cancel',
      outcome: 'cancelled',
      actorUserId: '11111111-1111-4111-8111-111111111111',
      actorName: 'Fatma',
      targetType: 'booking',
      targetId: '22222222-2222-4222-8222-222222222222',
      reason: 'Guest request',
      occurredAt: '2026-12-01T10:00:00.000Z',
    },
  ],
  total: 21,
  page: 1,
  pageSize: 20,
  pageCount: 2,
}

function updaterFrom(call: number): (previous: StaffActivitySearch) => StaffActivitySearch {
  const argument = mocks.navigate.mock.calls[call][0].search
  expect(typeof argument).toBe('function')
  return argument as (previous: StaffActivitySearch) => StaffActivitySearch
}

beforeEach(() => {
  vi.resetAllMocks()
  void i18n.changeLanguage('en')
  mocks.useStaffActivity.mockReturnValue({ data: list, isFetching: false })
})

describe('StaffActivityPage', () => {
  it('shows the fixed projection with actor, outcome, target and Cairo time', () => {
    render(<StaffActivityPage search={search} />)

    expect(screen.getByRole('heading', { name: 'Staff activity log' })).toBeTruthy()
    const table = screen.getByRole('table')
    expect(within(table).getByText('Fatma')).toBeTruthy()
    expect(within(table).getByText('Cancel booking')).toBeTruthy()
    expect(within(table).getByText('Cancelled')).toBeTruthy()
    expect(within(table).getByText(/22222222-2222/)).toBeTruthy()
    expect(within(table).getByText('Guest request')).toBeTruthy()
    expect(within(table).getAllByRole('columnheader')).toHaveLength(5)
  })

  it('applies filters through search params and resets the page', () => {
    render(<StaffActivityPage search={search} />)

    fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'booking.cancel' } })
    fireEvent.change(screen.getByLabelText('Outcome'), { target: { value: 'cancelled' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }))

    expect(updaterFrom(0)(search)).toEqual({
      ...search,
      action: 'booking.cancel',
      outcome: 'cancelled',
      page: 1,
    })
  })

  it('navigates between pages and disables edges', () => {
    render(<StaffActivityPage search={search} />)

    expect((screen.getByRole('button', { name: 'Previous page' }) as HTMLButtonElement).disabled).toBe(
      true,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    expect(updaterFrom(0)(search).page).toBe(2)

    cleanup()
    render(<StaffActivityPage search={{ ...search, page: 2 }} />)
    expect((screen.getByRole('button', { name: 'Next page' }) as HTMLButtonElement).disabled).toBe(
      true,
    )
  })

  it('shows an empty state instead of a table when there are no entries', () => {
    mocks.useStaffActivity.mockReturnValue({ data: { ...list, items: [], total: 0 }, isFetching: false })

    render(<StaffActivityPage search={search} />)

    expect(screen.getByText('No activity matches these filters.')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
  })
})
