import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  recordStaffArrival,
  recordStaffNoShow,
  recordStaffPayment,
} from '../api/staff-bookings'

/**
 * B6.2: the route loaders pin staff reads with `staleTime: 'static'`. A write
 * must invalidate the whole staff prefix so list badges, detail attribution and
 * occupancy all refresh, including after a refusal that reflects a race.
 */
function useStaffWrite(mutationFn: (id: string) => Promise<unknown>) {
  const queryClient = useQueryClient()
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['staff-bookings'] })
  }

  return useMutation({
    mutationFn,
    onSuccess: refresh,
    onError: refresh,
  })
}

export function useStaffArrival() {
  return useStaffWrite(recordStaffArrival)
}

export function useStaffPayment() {
  return useStaffWrite(recordStaffPayment)
}

export function useStaffNoShow() {
  return useStaffWrite(recordStaffNoShow)
}
