import { Hono } from 'hono'
import { auth } from './auth.js'
import type { AuthEnv } from './auth/middleware.js'
import { staffActivityRoutes } from './features/activity/index.js'
import { bookingsRoutes } from './features/bookings/index.js'
import { publicFilmRoutes, publicShowtimeRoutes } from './features/catalogue/index.js'
import { cinemaAdminRoutes } from './features/cinema-admin/index.js'
import { guestRoutes } from './features/guest/index.js'
import { mailWebhookRoutes } from './features/mail/webhook.js'
import { servicesRoutes } from './features/services/index.js'
import { showtimeAdminRoutes } from './features/showtimes/index.js'
import { staffRoutes } from './features/staff/index.js'
import { staffAttendanceRoutes } from './features/staff-bookings/attendance.js'
import {
  staffBookingsRoutes,
  staffOccupancyRoutes,
} from './features/staff-bookings/index.js'

export const app = new Hono<AuthEnv>()

app.get('/', (c) => c.text('Hello Hono!'))

// Better Auth owns /api/auth on the API origin. Register before other routes.
app.all('/api/auth/*', (c) => auth.handler(c.req.raw))

app.route('/staff', staffRoutes)
app.route('/staff/bookings', staffBookingsRoutes)
app.route('/staff/bookings', staffAttendanceRoutes)
app.route('/staff/showtimes', staffOccupancyRoutes)
app.route('/staff/activity', staffActivityRoutes)
app.route('/admin', cinemaAdminRoutes)
app.route('/admin/showtimes', showtimeAdminRoutes)
app.route('/bookings', bookingsRoutes)
app.route('/films', publicFilmRoutes)
app.route('/showtimes', publicShowtimeRoutes)
app.route('/services', servicesRoutes)
app.route('/guest', guestRoutes)
// Signature-verified provider callbacks; no staff session is involved.
app.route('/webhooks', mailWebhookRoutes)

export type AppType = typeof app
export default app
