'use strict'

const { default: vanillaGot } = require('got')
const { default: test } = require('ava')
const { compileFunction } = require('vm')
const { readFileSync } = require('fs')
const { inspect } = require('util')
const http = require('http')
const path = require('path')

const { name } = require('../package.json')
const guard = require('../src')

const SECRET = 'S3CR3T'

const [USAGE, LITERALS] = readFileSync(
  path.resolve(__dirname, '../README.md'),
  'utf8'
).match(/(?<=```js\n)[\s\S]*?(?=```)/g)

const evaluate = code => {
  const module = { exports: {} }
  const load = id => (id === name ? guard : require(id))
  compileFunction(code, ['require', 'module'])(load, module)
  return module.exports
}

const createClient = () =>
  evaluate(`${USAGE.split(/^client\(/m)[0]}module.exports = client`)

const runInternalServer = async t => {
  const server = http.createServer((req, res) => {
    if (req.url === '/redirect') {
      const { port } = server.address()
      res.writeHead(302, { location: `http://127.0.0.1:${port}/` })
    }
    res.end('internal')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.teardown(() => {
    server.closeAllConnections()
    server.close()
  })
  return server.address().port
}

test('the usage client refuses a host that other code already has a socket to', async t => {
  const url = `http://localhost:${await runInternalServer(t)}/`
  t.is(await vanillaGot(url).text(), 'internal')
  await new Promise(resolve => setImmediate(resolve))

  const error = await t.throwsAsync(
    createClient()(url, { retry: { limit: 0 } })
  )

  t.is(error.code, 'ERESERVEDADDRESSRANGE')
})

test('the literal hooks refuse a literal and a redirect to one, naming no secret', async t => {
  const port = await runInternalServer(t)
  const client = createClient().extend(evaluate(LITERALS), {
    retry: { limit: 0 },
    hooks: {
      beforeRequest: [
        options => {
          options.dnsLookup = (hostname, lookupOptions, callback) =>
            callback(null, [{ address: '127.0.0.1', family: 4 }])
        }
      ]
    }
  })

  for (const url of [
    `http://user:${SECRET}@127.0.0.1:${port}/?token=${SECRET}`,
    `http://front.test:${port}/redirect`
  ]) {
    const error = await t.throwsAsync(client(url))
    t.is(error.code, 'ERESERVEDADDRESSRANGE', url)
    t.false(inspect(error, { depth: 10 }).includes(SECRET))
  }
})

test('the usage client shares no global agent, for either protocol', t => {
  const { agent } = createClient().defaults.options

  for (const [protocol, { globalAgent, Agent }] of Object.entries({
    http: require('http'),
    https: require('https')
  })) {
    t.true(agent[protocol] instanceof Agent, protocol)
    t.not(agent[protocol], globalAgent, protocol)
  }
})
