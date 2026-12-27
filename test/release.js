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

const { concurrency, jobs } = parse(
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

const releaseStep = async (
  t,
  {
    releases = ['1.2.3'],
    published = true,
    announced = true,
    ciPublish = 0,
    pnpmPublish = 0
  } = {}
) => {
  const dir = tmpdir(t)
  const calls = path.join(dir, '.git', 'calls')
  const record = name => `echo "${name} $*" >> ${calls}`
  const commit = message =>
    git(dir, 'commit', '-q', '--allow-empty', '-m', message)

  await git(dir, 'init', '-q')
  await commit('feat: guard')
  const sha = await git(dir, 'rev-parse', 'HEAD')

  for (const version of releases) {
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'pkg', version })
    )
    await git(dir, 'add', 'package.json')
    await commit(`chore(release): ${version}`)
    await git(dir, 'tag', '-a', `v${version}`, '-m', `v${version}`)
  }

  stub(dir, 'npm', `${record('npm')}\n${published ? 'echo found' : 'exit 1'}`)
  stub(
    dir,
    'gh',
    `${record('gh')}\n[ "$2" != view ] || exit ${announced ? 0 : 1}`
  )
  stub(
    dir,
    'pnpm',
    `${record('pnpm')}
git log -1 --format='tree %s' >> ${calls}
case $1 in exec) exit ${ciPublish} ;; publish) exit ${pnpmPublish} ;; esac`
  )

  const step = jobs.release.steps.find(step => step.name === 'Release')
  await run(dir, 'bash', ['-e', '-c', step.run], {
    GITHUB_SHA: sha,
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

const NPM_VIEW = 'npm view pkg@1.2.3 version'
const GH_VIEW = 'gh release view v1.2.3'
const GH_CREATE = 'gh release create v1.2.3 --verify-tag --generate-notes'
const CI_PUBLISH = ['pnpm exec ci-publish', 'tree chore(release): 1.2.3']
const fallback = distTag => [
  `pnpm publish --access=public --no-git-checks --tag ${distTag}`,
  'tree chore(release): 1.2.3'
]

test('a commit no release contains is released', async t => {
  t.deepEqual(await releaseStep(t, { releases: [] }), [
    'pnpm release',
    'tree feat: guard'
  ])
})

for (const { title, expected, ...options } of [
  {
    title: 'a released commit is not released again',
    expected: [NPM_VIEW, GH_VIEW]
  },
  {
    title: 'a version missing from npm is published from its tag',
    published: false,
    expected: [NPM_VIEW, ...CI_PUBLISH, GH_VIEW]
  },
  {
    title: 'pnpm publishes what ci-publish could not',
    published: false,
    ciPublish: 1,
    expected: [NPM_VIEW, ...CI_PUBLISH, ...fallback('latest'), GH_VIEW]
  },
  {
    title: 'a release missing from GitHub is announced',
    announced: false,
    expected: [NPM_VIEW, GH_VIEW, `${GH_CREATE} --latest=true`]
  },
  {
    title: 'a superseded release is repaired without taking over latest',
    releases: ['1.2.3', '1.10.0'],
    published: false,
    announced: false,
    ciPublish: 1,
    expected: [
      NPM_VIEW,
      ...CI_PUBLISH,
      ...fallback('backfill'),
      GH_VIEW,
      `${GH_CREATE} --latest=false`
    ]
  }
]) {
  test(title, async t => {
    t.deepEqual(await releaseStep(t, options), expected)
  })
}

test('a publish that fails again fails the step', async t => {
  await t.throwsAsync(
    releaseStep(t, { published: false, ciPublish: 1, pnpmPublish: 1 })
  )
})

test('a pending release run is never replaced by a newer one', t => {
  t.is(concurrency.queue, 'max')
  t.false(concurrency['cancel-in-progress'])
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
