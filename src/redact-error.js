'use strict'

const { errorMonitor } = require('events')

const REQUEST_DETAILS = ['options', 'input', 'base']

const PARSING_METHODS = ['json', 'text']

const PARSED_URL = / in "https?:\/\/[^"]*"/g

const STACK_FRAME = /^\s+at /

const messageOf = error => {
  if (error.name === 'HTTPError' && error.response) {
    const { statusCode, statusMessage } = error.response
    return `Response code ${statusCode} (${statusMessage})`
  }
  if (error.name === 'ParseError') return error.message.replace(PARSED_URL, '')
  return error.message
}

const rewriteMessage = (error, message) => {
  const frames =
    error.stack?.split('\n').filter(line => STACK_FRAME.test(line)) ?? []
  error.message = message
  error.stack = [`${error.name}: ${message}`, ...frames].join('\n')
}

const hide = (error, property) => {
  if (error?.[property] === undefined) return
  Object.defineProperty(error, property, {
    value: error[property],
    enumerable: false
  })
}

const redactError = error => {
  if (error === null || error === undefined) return error
  const message = messageOf(error)
  if (message !== error.message) rewriteMessage(error, message)
  REQUEST_DETAILS.forEach(property => {
    hide(error, property)
    hide(error.cause, property)
  })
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
