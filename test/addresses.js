'use strict'

const { default: test } = require('ava')

const {
  getAddresses,
  isReserved,
  literalAddresses,
  resolvesToReserved
} = require('../src')

test('loopback, private, link-local and IPv4-mapped addresses are reserved', async t => {
  t.true(await resolvesToReserved('[::ffff:a9fe:a9fe]'))
  t.true(await resolvesToReserved('[0:0:0:0:0:ffff:a9fe:a9fe]'))
  t.true(await resolvesToReserved('[0000:0000:0000:0000:0000:ffff:a9fe:a9fe]'))
  t.true(await resolvesToReserved('0.0.0.0'))
  t.true(await resolvesToReserved('10.0.0.0'))
  t.true(await resolvesToReserved('127.0.0.1'))
  t.true(await resolvesToReserved('169.254.169.254'))
  t.true(await resolvesToReserved('192.168.0.1'))
})

test('a public address is not reserved', async t => {
  t.false(await resolvesToReserved('8.8.8.8'))
})

test('true when any resolved address is reserved', async t => {
  t.true(
    await resolvesToReserved('evil.test', {
      lookupAsync: async (hostname, options = {}) => {
        t.is(hostname, 'evil.test')
        t.true(options.all)
        return [
          { address: '1.1.1.1', family: 4 },
          { address: '169.254.169.254', family: 4 }
        ]
      }
    })
  )
})

test('false when every resolved address is public unicast', async t => {
  t.false(
    await resolvesToReserved('cdn.example', {
      lookupAsync: async (hostname, options = {}) => {
        t.is(hostname, 'cdn.example')
        t.true(options.all)
        return [
          { address: '1.1.1.1', family: 4 },
          { address: '8.8.8.8', family: 4 }
        ]
      }
    })
  )
})

test('an answer that is not an address is refused, never thrown', async t => {
  t.true(isReserved('not-an-ip'))
  t.true(
    await resolvesToReserved('example.com', {
      lookupAsync: async () => [{ address: 'not-an-ip' }]
    })
  )
})

test('an IPv6 address that carries an IPv4 one is reserved', t => {
  for (const address of [
    '::7f00:1',
    '::127.0.0.1',
    '::a9fe:a9fe',
    '::ffff:10.0.0.1',
    '64:ff9b::1'
  ]) {
    t.true(isReserved(address), address)
  }
  t.false(isReserved('2606:4700:4700::1111'))
})

test('IPv6 space outside global unicast is reserved', t => {
  for (const address of ['100:0:0:1::1', '1234::1', '4000::1', '::1:0:0:1']) {
    t.true(isReserved(address), address)
  }
})

test('a literal is an IPv4 address or an IPv6 one, with brackets or without', t => {
  t.deepEqual(literalAddresses('1.1.1.1'), ['1.1.1.1'])
  t.deepEqual(literalAddresses('127.1'), ['127.1'])
  t.deepEqual(literalAddresses('[::1]'), ['::1'])
  t.deepEqual(literalAddresses('::1'), ['::1'])
  for (const hostname of [
    '',
    1,
    undefined,
    'example.com',
    '999.1.1.1',
    '[not-an-ip]',
    '[::1',
    '[::1x',
    '::1]',
    'a::1]'
  ]) {
    t.is(literalAddresses(hostname), undefined, String(hostname))
  }
})

test('a name answers its addresses and a literal answers itself without a lookup', async t => {
  const dns = { lookupAsync: async () => [{ address: '1.1.1.1', family: 4 }] }
  t.deepEqual(await getAddresses('example.com', dns), ['1.1.1.1'])
  t.deepEqual(await getAddresses('[::1]'), ['::1'])
})
