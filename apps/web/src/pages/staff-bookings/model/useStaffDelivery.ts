import { useMutation, useQueryClient } from '@tanstack/react-query'
import { resendGuestLink } from '../api/staff-bookings'

/**
 * B7.3: the detail loader pins staff reads with `staleTime: 'static'`, so a
 * resend must invalidate the whole staff prefix to refresh delivery status.
 * A refusal can also reflect a race, so both outcomes refresh.
 */
export function useStaffResendGuestLink() {
  const queryClient = useQueryClient()
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['staff-bookings'] })
  }

  return useMutation({
    mutationFn: resendGuestLink,
    onSuccess: refresh,
    onError: refresh,
  })
}
