'use strict'

const ReservedAddressRangeError = require('./reserved-address-error')
const { isReserved } = require('./addresses')

const isFamily = family => family === 4 || family === 6

const familyOf = (address, declared) =>
  isFamily(declared) ? declared : address.includes(':') ? 6 : 4

const toEntries = (result, resultFamily) => {
  const entries = []
  for (const answer of Array.isArray(result) ? result : [result]) {
    const { address, family = resultFamily } =
      typeof answer === 'string' ? { address: answer } : answer ?? {}
    if (typeof address !== 'string' || address === '') continue
    entries.push({ address, family: familyOf(address, family) })
  }
  return entries
}

const notFound = hostname =>
  Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), {
    code: 'ENOTFOUND',
    hostname
  })

const toLookupArgs = (options, callback) => {
  if (typeof options === 'function') return [{}, options]
  if (typeof options === 'number') return [{ family: options }, callback]
  return [options ?? {}, callback]
}

const once = fn => {
  let isDone = false
  return (...args) => {
    if (isDone) return
    isDone = true
    fn(...args)
  }
}

const lookupOutsideTry = (lookup, hostname, deliver) => {
  let isInsideTry = true
  let answer
  try {
    lookup(hostname, { all: true }, (...args) => {
      if (isInsideTry) answer ??= args
      else deliver(...args)
    })
  } catch (error) {
    answer ??= [error]
  }
  isInsideTry = false
  if (answer) deliver(...answer)
}

const createLookup = lookup => (hostname, rawOptions, rawCallback) => {
  const [{ family, all }, callback] = toLookupArgs(rawOptions, rawCallback)

  const decide = (error, result, resultFamily) => {
    if (error) return callback(error)

    const entries = toEntries(result, resultFamily)
    if (entries.some(({ address }) => isReserved(address))) {
      return callback(new ReservedAddressRangeError({ url: hostname }))
    }

    const picked = isFamily(family)
      ? entries.filter(entry => entry.family === family)
      : entries
    if (picked.length === 0) return callback(notFound(hostname))
    if (all) return callback(null, picked)
    callback(null, picked[0].address, picked[0].family)
  }

  lookupOutsideTry(lookup, hostname, once(decide))
}

module.exports = { createLookup, toLookupArgs }
