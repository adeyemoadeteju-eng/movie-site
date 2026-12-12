// Browser entry for events-universal used internally by streamx.
// Vite's Node polyfill plugin provides the browser-compatible EventEmitter.
import { EventEmitter } from 'events'

export { EventEmitter }
export default EventEmitter
