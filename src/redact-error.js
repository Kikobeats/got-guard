'use strict'

const { errorMonitor } = require('events')
const { STATUS_CODES } = require('http')

const REQUEST_DETAILS = ['options', 'input', 'base']

const PARSING_METHODS = ['json', 'text']

const PARSED_URL = / in "https?:\/\/[^"]*"/g

const STACK_FRAME = /^\s+at /

const safeMessageOf = error => {
  if (error.name === 'HTTPError' && error.response) {
    const { statusCode } = error.response
    const statusText = STATUS_CODES[statusCode] ?? 'Unknown'
    return `Response code ${statusCode} (${statusText})`
  }
  if (error.name === 'ParseError') return error.message.replace(PARSED_URL, '')
}

const rewriteMessage = (error, message) => {
  const frames =
    error.stack?.split('\n').filter(line => STACK_FRAME.test(line)) ?? []
  error.message = message
  error.stack = [`${error.name}: ${message}`, ...frames].join('\n')
}

const hide = (error, property) => {
  if (error[property] === undefined) return
  Object.defineProperty(error, property, {
    value: error[property],
    enumerable: false
  })
}

const redactOne = error => {
  if (error === null || error === undefined) return
  const message = safeMessageOf(error)
  if (message !== undefined) rewriteMessage(error, message)
  REQUEST_DETAILS.forEach(property => hide(error, property))
}

const redactError = error => {
  redactOne(error)
  redactOne(error?.cause)
  return error
}

const rethrowRedacted = error => {
  throw redactError(error)
}

const redactOnRejection = promise =>
  Object.assign(promise.catch(rethrowRedacted), promise)

const redactParsingErrors = pending => {
  PARSING_METHODS.forEach(name => {
    const parse = pending[name]
    pending[name] = function (...args) {
      return redactOnRejection(parse.apply(this, args))
    }
  })
}

const isStream = pending => typeof pending.pipe === 'function'

const redactBypassedErrors = (options, next) => {
  const pending = next(options)
  if (isStream(pending)) return pending.on(errorMonitor, redactError)
  redactParsingErrors(pending)
  return pending.catch(rethrowRedacted)
}

module.exports = { redactBypassedErrors, redactError, rethrowRedacted }
