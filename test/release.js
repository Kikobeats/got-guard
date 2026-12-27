'use strict'

const { default: test } = require('ava')
const { execFile } = require('child_process')
const { promisify } = require('util')
const { parse } = require('yaml')
const path = require('path')
const fs = require('fs')
const os = require('os')

const pkg = require('../package.json')

const exec = promisify(execFile)
const ROOT = path.join(__dirname, '..')

const { jobs } = parse(
  fs.readFileSync(path.join(ROOT, '.github/workflows/main.yml'), 'utf8')
)

const GIT_ENV = {
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
  GIT_CONFIG_GLOBAL: os.devNull,
  GIT_CONFIG_NOSYSTEM: '1'
}

const run = (cwd, file, args, env) =>
  exec(file, args, { cwd, env: { ...process.env, ...GIT_ENV, ...env } })

const git = async (cwd, ...args) => (await run(cwd, 'git', args)).stdout.trim()

const tmpdir = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'got-guard-'))
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

const runsFor = (job, message) => {
  const expression = jobs[job].if
    .replace(/^\$\{\{|\}\}$/g, '')
    .replace(/'[^']*'/g, literal => literal.toLowerCase())
    .replace(/github\.event\.head_commit\.message/g, 'message')
    .replace(/!=/g, '!==')
  return new Function( // eslint-disable-line no-new-func
    'message',
    'startsWith',
    `return ${expression}`
  )(message.toLowerCase(), (value, prefix) => value.startsWith(prefix))
}

const stub = (dir, name, body) =>
  fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`, {
    mode: 0o755
  })

const releaseStep = async (t, { subject, published }) => {
  const dir = tmpdir(t)
  const calls = path.join(dir, 'calls')
  const registry = published ? 'echo 1.2.3' : 'exit 1'
  stub(dir, 'npm', `echo "npm $*" >> ${calls}\n${registry}`)
  stub(dir, 'pnpm', `echo "pnpm $*" >> ${calls}`)
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: 'pkg', version: '1.2.3' })
  )
  await git(dir, 'init', '-q')
  await git(dir, 'commit', '-q', '--allow-empty', '-m', subject)
  const step = jobs.release.steps.find(step => step.name === 'Release')
  await run(dir, 'bash', ['-e', '-c', step.run], {
    PATH: `${dir}:${process.env.PATH}`
  })
  return fs.readFileSync(calls, 'utf8').trim().split('\n')
}

for (const message of [
  'chore(release): 1.2.3',
  'docs: typo',
  'docs(readme): typo',
  'Docs: typo',
  'ci: cache',
  'ci(deps): bump checkout'
]) {
  test(`'${message}' does not release`, t => {
    t.false(runsFor('release', message))
  })
}

for (const message of [
  'feat: guard',
  'fix(lookup): family',
  'build(deps): bump got',
  'chore: tweaks'
]) {
  test(`'${message}' releases`, t => {
    t.true(runsFor('release', message))
    t.true(runsFor('contributors', message))
  })
}

test('the contributors commit does not loop', t => {
  t.false(runsFor('contributors', 'build: contributors'))
  t.deepEqual(jobs.release.needs, ['contributors'])
})

test('every job checks out the full history of the latest master', t => {
  for (const { steps } of Object.values(jobs)) {
    const { with: options } = steps.find(step => step.name === 'Checkout')
    t.is(options.ref, 'master')
    t.is(options['fetch-depth'], 0)
  }
})

test('a regular tip is released', async t => {
  t.deepEqual(await releaseStep(t, { subject: 'feat: guard' }), [
    'pnpm release'
  ])
})

test('a published release tip is left alone', async t => {
  t.deepEqual(
    await releaseStep(t, {
      subject: 'chore(release): 1.2.3',
      published: true
    }),
    ['npm view pkg@1.2.3 version']
  )
})

test('an unpublished release tip is published', async t => {
  t.deepEqual(
    await releaseStep(t, {
      subject: 'chore(release): 1.2.3',
      published: false
    }),
    ['npm view pkg@1.2.3 version', 'pnpm exec ci-publish']
  )
})

test('a rejected release push leaves no tag behind', async t => {
  const dir = tmpdir(t)
  const [origin, release, other] = ['origin', 'release', 'other'].map(name =>
    path.join(dir, name)
  )
  const commit = (cwd, message) =>
    git(cwd, 'commit', '-q', '--allow-empty', '-m', message)

  await git(dir, 'init', '-q', '--bare', '-b', 'master', origin)
  await git(dir, 'clone', '-q', origin, release)
  await commit(release, 'feat: guard')
  await git(release, 'push', '-q', 'origin', 'HEAD:master')
  await git(dir, 'clone', '-q', origin, other)
  await commit(other, 'fix: meanwhile')
  await git(other, 'push', '-q', 'origin', 'HEAD:master')
  await commit(release, 'chore(release): 1.2.3')
  await git(release, 'tag', '-a', 'v1.2.3', '-m', 'v1.2.3')

  const [file, ...args] = pkg.scripts['release:tags'].split(' ')
  await t.throwsAsync(run(release, file, args))
  t.is(await git(origin, 'tag', '--list'), '')
})

test('installing in CI keeps the tree clean for pnpm publish', async t => {
  await t.notThrowsAsync(
    git(ROOT, 'check-ignore', '--no-index', '-q', 'pnpm-lock.yaml')
  )
})
