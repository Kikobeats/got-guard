'use strict'

const ip = require('ipaddr.js')

const IPV4_COMPATIBLE_IPV6 = ip.parseCIDR('::/96')

const isIpv4CompatibleIpv6 = parsed =>
  parsed.kind() === 'ipv6' && parsed.match(IPV4_COMPATIBLE_IPV6)

const isReserved = address => {
  try {
    const parsed = ip.process(address)
    return parsed.range() !== 'unicast' || isIpv4CompatibleIpv6(parsed)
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
  if (ip.IPv4.isIPv4(hostname)) return [hostname]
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
