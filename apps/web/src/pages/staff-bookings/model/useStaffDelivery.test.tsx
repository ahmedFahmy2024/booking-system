import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  resendGuestLink: vi.fn(),
}))

vi.mock('../api/staff-bookings', () => ({
  resendGuestLink: mocks.resendGuestLink,
}))

import { useStaffResendGuestLink } from './useStaffDelivery'

const id = '77777777-7777-4777-8777-777777777777'

describe('staff delivery mutation', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([['accepted', true], ['refused', false]])(
    'refreshes pinned staff reads after a %s resend',
    async (_label, accepted) => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
      const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      )
      if (accepted) mocks.resendGuestLink.mockResolvedValueOnce({ id, sent: true })
      else mocks.resendGuestLink.mockRejectedValueOnce(new Error('409'))
      const { result } = renderHook(() => useStaffResendGuestLink(), { wrapper })

      if (accepted) await result.current.mutateAsync(id)
      else await expect(result.current.mutateAsync(id)).rejects.toThrow('409')

      await waitFor(() => {
        expect(mocks.resendGuestLink).toHaveBeenCalledWith(id, expect.anything())
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['staff-bookings'] })
      })
    },
  )
})
