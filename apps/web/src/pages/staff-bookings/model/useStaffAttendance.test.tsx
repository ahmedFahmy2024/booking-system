import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  recordStaffArrival: vi.fn(),
  recordStaffPayment: vi.fn(),
  recordStaffNoShow: vi.fn(),
}))

vi.mock('../api/staff-bookings', () => ({
  recordStaffArrival: mocks.recordStaffArrival,
  recordStaffPayment: mocks.recordStaffPayment,
  recordStaffNoShow: mocks.recordStaffNoShow,
}))

import { useStaffArrival, useStaffNoShow, useStaffPayment } from './useStaffAttendance'

const id = '77777777-7777-4777-8777-777777777777'

describe('staff attendance mutations', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.recordStaffArrival.mockResolvedValue({ id })
    mocks.recordStaffPayment.mockResolvedValue({ id })
    mocks.recordStaffNoShow.mockResolvedValue({ id })
  })

  it.each([
    ['arrival', useStaffArrival, mocks.recordStaffArrival],
    ['payment', useStaffPayment, mocks.recordStaffPayment],
    ['no-show', useStaffNoShow, mocks.recordStaffNoShow],
  ])('refreshes the pinned staff reads after %s', async (_label, useHook, request) => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => useHook(), { wrapper })

    await result.current.mutateAsync(id)

    await waitFor(() => {
      expect(request.mock.calls[0][0]).toBe(id)
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['staff-bookings'] })
    })
  })

  it('also refreshes after a refused write so a race is reflected', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
    mocks.recordStaffArrival.mockRejectedValueOnce(new Error('409'))
    const { result } = renderHook(() => useStaffArrival(), { wrapper })

    await expect(result.current.mutateAsync(id)).rejects.toThrow('409')

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['staff-bookings'] }))
  })
})
