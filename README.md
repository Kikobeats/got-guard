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
const dns = require('dns')

const client = got.extend({
  dnsLookup: createLookup(dns.lookup),
  handlers: [redactBypassedErrors],
  hooks: { beforeRetry: [redactError], beforeError: [redactError] }
})

client('http://localhost:3000/?token=secret').catch(error => console.log(error.code))
// => ERESERVEDADDRESSRANGE
```

Node.js never calls the lookup for a URL whose host is already an address, such as `http://127.0.0.1`. Check those before the request and before each redirect:

```js
const { ReservedAddressRangeError, isReserved, literalAddresses } = require('@kikobeats/got-guard')

const refuseReservedLiteral = ({ url }) => {
  if (literalAddresses(url.hostname)?.some(isReserved)) {
    throw new ReservedAddressRangeError({ url: url.href })
  }
}

module.exports = {
  hooks: { beforeRequest: [refuseReservedLiteral], beforeRedirect: [refuseReservedLiteral] }
}
```

A proxy resolves the target by itself, so the lookup never sees it either. Use `resolvesToReserved` before a proxied request.

## API

### createLookup(lookup)

Wraps a `dns.lookup` compatible function. It resolves the name once, refuses the whole answer when any address in it is reserved, and gives the socket the addresses it checked.

### isReserved(address)

`true` for any address that is not public: loopback, private, link-local, IPv4 inside IPv6, and anything that is not an address.

### literalAddresses(hostname)

The address a hostname spells, in an array, or `undefined` when it is a name.

### getAddresses(hostname, dns)

The addresses of a hostname. `dns` needs a `lookupAsync(hostname, { all: true })` method, as [cacheable-lookup](https://github.com/szmarczak/cacheable-lookup) has.

### resolvesToReserved(hostname, dns)

`true` when any address of a hostname is reserved.

### ReservedAddressRangeError

The error of a refused address. Its `code` is `ERESERVEDADDRESSRANGE`.

### redactError(error)

Takes the URL out of the message and the stack of a got error, and hides its request options from `JSON.stringify` and `util.inspect`. The options stay readable in the code. It returns the same error.

### redactBypassedErrors

A got handler for the errors no hook sees: aborted requests, streams, and bodies read with `.json()` or `.text()`.

### rethrowRedacted(error)

Redacts an error and throws it, for a `.catch()`.

### toLookupArgs(options, callback)

The `[options, callback]` of a lookup, whatever form the caller used.

## License

**@kikobeats/got-guard** © [Kiko Beats](https://kikobeats.com), released under the [MIT](https://github.com/Kikobeats/got-guard/blob/master/LICENSE.md) License.
