'use strict'

const ip = require('ipaddr.js')

const GLOBAL_UNICAST_IPV6 = ip.parseCIDR('2000::/3')

const isIpv6OutsideGlobalUnicast = parsed =>
  parsed.kind() === 'ipv6' && !parsed.match(GLOBAL_UNICAST_IPV6)

const isReserved = address => {
  try {
    const parsed = ip.process(address)
    return parsed.range() !== 'unicast' || isIpv6OutsideGlobalUnicast(parsed)
  } catch {
    return true
  }
}

const withoutBrackets = hostname =>
  hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname

const literalAddresses = hostname => {
  if (typeof hostname !== 'string') return
  if (ip.IPv4.isValid(hostname)) return [hostname]
  const address = withoutBrackets(hostname)
  if (ip.IPv6.isValid(address)) return [address]
}

const getAddresses = async (hostname, dns) => {
  const literals = literalAddresses(hostname)
  if (literals) return literals
  const answers = await dns.lookupAsync(hostname, { all: true })
  return answers.map(({ address }) => address)
}

const resolvesToReserved = async (hostname, dns) =>
  (await getAddresses(hostname, dns)).some(isReserved)

module.exports = {
  getAddresses,
  isReserved,
  literalAddresses,
  resolvesToReserved
}
