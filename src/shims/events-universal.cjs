// Match events-universal's CommonJS shape for streamx in the browser bundle.
const events = require('events')
const EventEmitter = events.EventEmitter || events

module.exports = { EventEmitter }
