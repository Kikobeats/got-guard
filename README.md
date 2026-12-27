# @kikobeats/got-guard

> Keep got away from private addresses, and secrets out of its errors.

## Install

```bash
npm install @kikobeats/got-guard
```

## Usage

```js
const { createLookup, redactBypassedErrors, redactError } = require('@kikobeats/got-guard')
const { default: got } = require('got')
const https = require('https')
const http = require('http')
const dns = require('dns')

const client = got.extend({
  dnsLookup: createLookup(dns.lookup),
  agent: {
    http: new http.Agent({ keepAlive: true }),
    https: new https.Agent({ keepAlive: true })
  },
  handlers: [redactBypassedErrors],
  hooks: { beforeRetry: [redactError], beforeError: [redactError] }
})

client('http://localhost:3000/?token=secret').catch(error => console.log(error.code))
// => ERESERVEDADDRESSRANGE
```

Give the client its own agents. Node.js reuses an open socket without a lookup, so a socket that other code opened through the global agent would skip the guard.

Node.js never calls the lookup for a URL whose host is already an address, such as `http://127.0.0.1`. Check those in a `beforeRequest` hook, which got also runs before each redirect:

```js
const { ReservedAddressRangeError, isReserved, literalAddresses } = require('@kikobeats/got-guard')

const refuseReservedLiteral = ({ url }) => {
  if (literalAddresses(url.hostname)?.some(isReserved)) {
    throw new ReservedAddressRangeError({ url: url.hostname })
  }
}

module.exports = { hooks: { beforeRequest: [refuseReservedLiteral] } }
```

A proxy resolves the target by itself, so the lookup never sees it either. `resolvesToReserved` rejects the obvious targets before a proxied request, but it is not enough on its own: the name can answer a public address to you and a reserved one to the proxy. The proxy, or the network it runs in, has to refuse reserved destinations on the connections it opens, redirects included.

## API

### createLookup(lookup)

Wraps a `dns.lookup` compatible function. It resolves the name once, passing your other lookup options on, refuses the whole answer when any address in it is reserved, and gives the socket the addresses it checked.

### isReserved(address)

`true` for any address that is not public: loopback, private, link-local, IPv4 inside IPv6, and anything that is not an address.

### literalAddresses(hostname)

The address a hostname spells, in an array, or `undefined` when it is a name.

### getAddresses(hostname, dns)

The addresses of a hostname. `dns` needs a `lookupAsync(hostname, { all: true })` method, as [cacheable-lookup](https://github.com/szmarczak/cacheable-lookup) has.

### resolvesToReserved(hostname, dns)

`true` when any address of a hostname is reserved.

### ReservedAddressRangeError

The error of a refused address. Its `code` is `ERESERVEDADDRESSRANGE`, also exposed as `ReservedAddressRangeError.CODE`.

### redactError(error)

Takes the URL out of the message and the stack of a got error and of its cause, and hides its request options from `JSON.stringify` and `util.inspect`. The options stay readable in the code. It returns the same error.

### redactBypassedErrors

A got handler for the errors no hook sees: aborted requests, streams, and bodies read with `.json()` or `.text()`.

### rethrowRedacted(error)

Redacts an error and throws it, for a `.catch()`.

### toLookupArgs(options, callback)

The `[options, callback]` of a lookup, whatever form the caller used.

## License

**@kikobeats/got-guard** © [Kiko Beats](https://kikobeats.com), released under the [MIT](https://github.com/Kikobeats/got-guard/blob/master/LICENSE.md) License.<br>
Authored and maintained by [Kiko Beats](https://kikobeats.com) with help from [contributors](https://github.com/Kikobeats/got-guard/contributors).

> [kikobeats.com](https://kikobeats.com) · GitHub [Kiko Beats](https://github.com/Kikobeats) · X [@Kikobeats](https://x.com/Kikobeats)
