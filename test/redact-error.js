'use strict'

const { default: vanillaGot } = require('got')
const { default: test } = require('ava')
const { PassThrough } = require('stream')
const { inspect } = require('util')
const { execFile } = require('child_process')
const http = require('http')
const path = require('path')

const { redactBypassedErrors, redactError } = require('../src')

const ROOT = path.resolve(__dirname, '..')
const SECRET = 'S3CR3T'
const LOOPBACK = { address: '127.0.0.1', family: 4 }

const ANSWERS = {
  '/status': res => {
    res.statusCode = 403
    res.end('denied')
  },
  '/invalid-json': res => res.end('{nope'),
  '/cut-short': res => {
    res.setHeader('content-length', '100')
    res.write('x')
    setImmediate(() => res.destroy())
  },
  '/reset': res => res.destroy(),
  '/loop': res => {
    res.writeHead(302, { location: `/loop?token=${SECRET}` })
    res.end()
  },
  '/malformed-location': res => {
    res.writeHead(302, { location: `http://?token=${SECRET}` })
    res.end()
  },
  '/hang': () => {}
}

const REDACTING_OPTIONS = {
  hooks: { beforeRetry: [redactError], beforeError: [redactError] },
  handlers: [redactBypassedErrors]
}

const got = vanillaGot.extend(REDACTING_OPTIONS)

const connectToLoopback = options => {
  options.dnsLookup = (hostname, lookupOptions, callback) =>
    callback(null, [LOOPBACK])
}

const REQUEST_OPTIONS = {
  headers: { authorization: SECRET, 'x-api-key': SECRET },
  responseType: 'json',
  retry: { limit: 0 },
  timeout: { request: 500 },
  hooks: { beforeRequest: [connectToLoopback] }
}

const runFailingServer = async t => {
  const server = http.createServer((req, res) =>
    ANSWERS[new URL(req.url, 'http://localhost').pathname](res)
  )
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.teardown(() => {
    server.closeAllConnections()
    server.close()
  })
  const { port } = server.address()
  return path =>
    `http://user:${SECRET}@front.test:${port}${path}?token=${SECRET}`
}

const failureOf = promise =>
  promise.then(
    () => undefined,
    error => error
  )

const streamFailureOf = stream =>
  new Promise(resolve =>
    stream.on('error', resolve).on('end', resolve).resume()
  )

const printed = error =>
  [
    error.message,
    error.stack,
    String(error),
    JSON.stringify(error),
    inspect(error, { depth: 10 }),
    inspect(error.cause, { depth: 10 })
  ].join('\n')

const namesNoSecret = (t, error) => {
  t.true(error instanceof Error)
  t.false(printed(error).includes(SECRET), printed(error))
}

for (const path of Object.keys(ANSWERS)) {
  test(`an error of a request to ${path} names no secret`, async t => {
    const at = await runFailingServer(t)
    namesNoSecret(t, await failureOf(got(at(path), REQUEST_OPTIONS)))
  })
}

test('a refused connection names no secret', async t => {
  const url = `http://front.test:1/?token=${SECRET}`
  const error = await failureOf(got(url, REQUEST_OPTIONS))
  t.is(error.code, 'ECONNREFUSED')
  namesNoSecret(t, error)
})

test('an error of a streamed request names no secret', async t => {
  const at = await runFailingServer(t)
  const { responseType, ...options } = REQUEST_OPTIONS
  const error = await streamFailureOf(got.stream(at('/status'), options))
  t.is(error.response.statusCode, 403)
  namesNoSecret(t, error)
})

test('an aborted request and an aborted stream name no secret', async t => {
  const at = await runFailingServer(t)
  for (const start of [
    options => failureOf(got(at('/hang'), options)),
    options => streamFailureOf(got.stream(at('/hang'), options))
  ]) {
    const controller = new AbortController()
    const failure = start({ ...REQUEST_OPTIONS, signal: controller.signal })
    controller.abort()
    const error = await failure
    t.is(error.name, 'AbortError')
    namesNoSecret(t, error)
  }
})

test('a status failure reads as it did on got 11, with its options at hand', async t => {
  const at = await runFailingServer(t)
  const error = await failureOf(got(at('/status'), REQUEST_OPTIONS))
  t.is(error.name, 'HTTPError')
  t.is(error.message, 'Response code 403 (Forbidden)')
  t.is(error.response.statusCode, 403)
  t.is(error.options.headers.authorization, SECRET)
})

test('a body that .json() cannot parse names no secret', async t => {
  const at = await runFailingServer(t)
  const { responseType, ...options } = REQUEST_OPTIONS
  const request = got(at('/invalid-json'), options)
  const error = await failureOf(request.json())
  t.is(error.name, 'ParseError')
  namesNoSecret(t, error)
  t.is(await request.text(), '{nope')
  t.is(Buffer.from(await request.buffer()).toString(), '{nope')
})

test('no body shortcut of got names a secret when the body cannot be decoded', async t => {
  const at = await runFailingServer(t)
  const start = () =>
    got(at('/invalid-json'), {
      ...REQUEST_OPTIONS,
      responseType: 'buffer',
      encoding: 'unknown-encoding'
    })
  const request = start()
  const shortcuts = Object.keys(request).filter(
    name => !['on', 'once', 'off'].includes(name)
  )
  await request

  t.true(shortcuts.includes('text'))
  for (const name of shortcuts) {
    const error = await failureOf(start()[name]())
    if (error) namesNoSecret(t, error)
  }
})

test('a body shortcut chained after another one names no secret', async t => {
  const at = await runFailingServer(t)
  const { responseType, ...options } = REQUEST_OPTIONS
  const text = got(at('/invalid-json'), options).text()
  t.is(await text, '{nope')
  const error = await failureOf(text.json())
  t.is(error.name, 'ParseError')
  namesNoSecret(t, error)
})

test('the hooks of got redact for a client that only takes its options', async t => {
  const at = await runFailingServer(t)
  const error = await failureOf(
    vanillaGot(at('/status'), {
      ...REQUEST_OPTIONS,
      hooks: {
        ...REDACTING_OPTIONS.hooks,
        beforeRequest: REQUEST_OPTIONS.hooks.beforeRequest
      }
    })
  )
  t.is(error.response.statusCode, 403)
  namesNoSecret(t, error)
})

test('an error without request details gains none', t => {
  const error = redactError(new Error('plain', { cause: new Error('why') }))

  for (const target of [error, error.cause]) {
    for (const property of ['options', 'input', 'base']) {
      t.false(Object.hasOwn(target, property), property)
    }
  }
})

test('a retry hook sees an error with no secret', async t => {
  const at = await runFailingServer(t)
  const seen = []
  await failureOf(
    got(at('/status'), {
      ...REQUEST_OPTIONS,
      timeout: { request: 5000 },
      retry: { limit: 1, statusCodes: [403], backoffLimit: 1 },
      hooks: {
        ...REQUEST_OPTIONS.hooks,
        beforeRetry: [error => seen.push(printed(error))]
      }
    })
  )
  t.is(seen.length, 1)
  t.false(seen[0].includes(SECRET), seen[0])
})

test('got shows the secret without the redaction, which also covers a stack already read', async t => {
  const at = await runFailingServer(t)
  const error = await failureOf(vanillaGot(at('/status'), REQUEST_OPTIONS))
  t.true(error.message.includes(SECRET))
  t.true(inspect(error).includes('x-api-key'))
  t.true(error.stack.includes(SECRET))
  namesNoSecret(t, redactError(error))
})

test('a rejection without a reason is passed on as it is', t => {
  t.is(redactError(null), null)
  t.is(redactError(undefined), undefined)
})

test('an input got refuses is rejected, not thrown', async t => {
  const request = got(null)
  t.is((await failureOf(request)).name, 'RequestError')
  t.is((await streamFailureOf(got.stream(null))).name, 'RequestError')
})

test('watching a stream for errors does not handle them for its owner', t => {
  const stream = new PassThrough()

  redactBypassedErrors({}, () => stream)

  t.is(stream.listenerCount('error'), 0)
})

const unhandledRejectionOf = call => {
  const script = `
    process.on('unhandledRejection', error => process.stdout.write(error.name))
    const { redactBypassedErrors } = require('./src')
    const got = require('got').default.extend({ handlers: [redactBypassedErrors] })
    const url = 'http://127.0.0.1:1/'
    const retry = { limit: 0 }
    ${call}
  `
  return new Promise((resolve, reject) =>
    execFile(process.execPath, ['-e', script], { cwd: ROOT }, (error, stdout) =>
      error ? reject(error) : resolve(stdout)
    )
  )
}

for (const [name, call, expected] of [
  ['a request', 'got(url, { retry })', 'RequestError'],
  [
    'an abortable request',
    'got(url, { retry, signal: AbortSignal.abort() })',
    'AbortError'
  ],
  ['a body shortcut', 'got(url, { retry }).json()', 'RequestError']
]) {
  test(`a rejection nobody handles is still reported for ${name}`, async t => {
    t.is(await unhandledRejectionOf(call), expected)
  })
}

test('a request aborted with a reason that is not an error keeps its own failure', async t => {
  const at = await runFailingServer(t)
  const controller = new AbortController()
  const failure = failureOf(
    got(at('/hang'), { ...REQUEST_OPTIONS, signal: controller.signal })
  )
  controller.abort('caller left')

  const error = await failure
  t.is(error.name, 'AbortError')
  t.is(error.cause, 'caller left')
})

test('a stream destroyed by its owner names no secret', async t => {
  const at = await runFailingServer(t)
  const { responseType, ...options } = REQUEST_OPTIONS
  const stream = got.stream(at('/hang'), options)
  const failure = streamFailureOf(stream)
  setImmediate(() => stream.destroy(new Error('too large')))

  const error = await failure
  t.is(error.message, 'too large')
  namesNoSecret(t, error)
})

test('an error whose message cannot be written is left as it is', t => {
  const error = new DOMException('This operation was aborted', 'AbortError')
  t.is(redactError(error), error)
})

test('an error of another copy of got is redacted too', t => {
  const url = `https://example.com/?token=${SECRET}`
  const failure = Object.assign(
    new Error(`Request failed with status code 403: GET ${url}`),
    {
      name: 'HTTPError',
      options: { url },
      response: { statusCode: 403, statusMessage: 'Forbidden' }
    }
  )
  namesNoSecret(t, redactError(failure))
  t.is(failure.message, 'Response code 403 (Forbidden)')
})

test('an error that only shares the name of a status failure keeps its message', t => {
  const error = Object.assign(new Error('from elsewhere'), {
    name: 'HTTPError'
  })
  t.is(redactError(error).message, 'from elsewhere')
})

const statusFailure = ({ message, stack }) =>
  Object.assign(new Error(message), {
    name: 'HTTPError',
    response: { statusCode: 403, statusMessage: 'Forbidden' },
    stack
  })

test('an error without a stack is redacted', t => {
  const error = redactError(
    statusFailure({ message: `GET /?token=${SECRET}`, stack: undefined })
  )
  t.is(error.stack, 'HTTPError: Response code 403 (Forbidden)')
  namesNoSecret(t, error)
})

test('a stack that no longer matches its message names no secret', t => {
  const error = redactError(
    statusFailure({
      message: `[api] GET /?token=${SECRET}`,
      stack: `HTTPError: failed at GET /?token=${SECRET}\n    at first (a.js:1:1)`
    })
  )
  t.is(
    error.stack,
    'HTTPError: Response code 403 (Forbidden)\n    at first (a.js:1:1)'
  )
  namesNoSecret(t, error)
})

test('a parsed URL is removed even with text after it', t => {
  const error = redactError(
    Object.assign(
      new Error(
        `Unexpected token in "https://a.test/?token=${SECRET}" (retried)`
      ),
      { name: 'ParseError' }
    )
  )
  t.is(error.message, 'Unexpected token (retried)')
  namesNoSecret(t, error)
})

test('only a status failure is renamed after its response', t => {
  const error = Object.assign(new Error('read failed'), {
    name: 'ReadError',
    response: { statusCode: 200, statusMessage: 'OK' }
  })
  t.is(redactError(error).message, 'read failed')
})

test('the reason phrase of the server is not copied into the error', t => {
  for (const [statusCode, expected] of [
    [403, 'Response code 403 (Forbidden)'],
    [599, 'Response code 599 (Unknown)']
  ]) {
    const failure = statusFailure({ message: 'failed', stack: undefined })
    failure.response = { statusCode, statusMessage: `/?token=${SECRET}` }
    t.is(redactError(failure).message, expected)
  }
})

const parsingFailure = () =>
  Object.assign(
    new Error(`Unexpected token in "https://a.test/?token=${SECRET}"`),
    { name: 'ParseError' }
  )

test('a stack read before the URL left the message names no secret', t => {
  const error = parsingFailure()
  t.true(error.stack.includes(SECRET))
  error.message = 'Unexpected token'
  namesNoSecret(t, redactError(error))
})

test('the cause of an error is redacted too', t => {
  const cause = parsingFailure()
  namesNoSecret(t, redactError(new Error('aborted', { cause })))
  t.is(cause.message, 'Unexpected token')
})
