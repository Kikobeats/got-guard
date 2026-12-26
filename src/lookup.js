'use strict'

const dns = require('dns')

const ReservedAddressRangeError = require('./reserved-address-error')
const { isReserved } = require('./addresses')

const FAMILIES = new Map([
  [4, 4],
  [6, 6],
  ['IPv4', 4],
  ['IPv6', 6]
])

const familyOf = (address, declared) =>
  FAMILIES.get(declared) ?? (address.includes(':') ? 6 : 4)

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

const toMapped = ({ address }) => ({ address: `::ffff:${address}`, family: 6 })

const selectFamily = (entries, family, hints) => {
  if (!family) return entries
  const matching = entries.filter(entry => entry.family === family)
  const isMapping =
    family === 6 &&
    hints & dns.V4MAPPED &&
    (matching.length === 0 || hints & dns.ALL)
  if (!isMapping) return matching
  return [
    ...matching,
    ...entries.filter(entry => entry.family === 4).map(toMapped)
  ]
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

const lookupOutsideTry = (lookup, hostname, options, deliver) => {
  let isInsideTry = true
  let answer
  try {
    lookup(hostname, options, (...args) => {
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
  const [{ family, all, ...resolverOptions }, callback] = toLookupArgs(
    rawOptions,
    rawCallback
  )
  const wantedFamily = FAMILIES.get(family)

  const decide = (error, result, resultFamily) => {
    if (error) return callback(error)

    const entries = toEntries(result, resultFamily)
    if (entries.some(({ address }) => isReserved(address))) {
      return callback(new ReservedAddressRangeError({ url: hostname }))
    }

    const picked = selectFamily(entries, wantedFamily, resolverOptions.hints)
    if (picked.length === 0) return callback(notFound(hostname))
    if (all) return callback(null, picked)
    callback(null, picked[0].address, picked[0].family)
  }

  lookupOutsideTry(
    lookup,
    hostname,
    { ...resolverOptions, all: true },
    once(decide)
  )
}

module.exports = { createLookup, toLookupArgs }
