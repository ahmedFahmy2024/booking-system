import 'dotenv/config'
import { drainMailQueue } from '../src/features/mail/index.js'

/** Manual or scheduled retry pass for the durable mail queue (D6). */
const summary = await drainMailQueue(100)
console.log(JSON.stringify(summary))
