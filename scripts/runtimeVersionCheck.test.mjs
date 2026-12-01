// Focused self-test for scripts/runtimeVersionCheck.mjs.
//
// Proves the guard FAILS on the drift it exists to catch, not merely that it
// passes on today's repository. Every case is a pure evaluation of injected
// declarations, so the test is fast and does not depend on the live files.

import { strict as assert } from 'node:assert'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { evaluate, readCi, readNetlify, supportedMajor } from './runtimeVersionCheck.mjs'

const packageJson = { engines: { node: '24.x' } }
const ciYml = 'jobs:\n  test:\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 24\n'
const netlifyToml = '[build.environment]\n    NODE_VERSION = "24"\n'

const base = { packageJson, ciYml, netlifyToml }

const ok = evaluate(base)
assert.deepEqual(ok.errors, [])
assert.deepEqual(ok.conflicts, [])
assert.equal(ok.major, 24)
assert.deepEqual(ok.declarations.map(d => d.source), [
    'ci.yml node-version',
    'netlify.toml build.environment NODE_VERSION',
])

// The form contract: only `<major>` and `<major>.x` are read. A range is not a
// major, so it cannot silently stand in for one.
assert.equal(supportedMajor('24'), 24)
assert.equal(supportedMajor('24.x'), 24)
assert.equal(supportedMajor('24.x\n'), 24)
for (const unsupported of ['^24', '>=24', '<24', '24.1.0', 'v24', '24 - 26', '', 'nope', null]) {
    assert.equal(supportedMajor(unsupported), null, `${JSON.stringify(unsupported)} must not parse as a major`)
}

// A plausible-looking engine range that excludes 24 must not be read as 24.
const rangeEngine = evaluate({ ...base, packageJson: { engines: { node: '<24' } } })
assert.equal(rangeEngine.errors.length, 1)
assert.match(rangeEngine.errors[0], /engines\.node uses an unsupported form: <24/)

// Netlify: a base declaration of 24 with a spaced production-context override
// of 20 must fail. The earlier guard only scanned the last textually matched
// NODE_VERSION and could pass this.
const contextOverride = `[build.environment]
    NODE_VERSION = "24"

[context . production . environment]
    NODE_VERSION = "20"
`
const override = evaluate({ ...base, netlifyToml: contextOverride })
assert.deepEqual(override.errors, [])
assert.equal(override.conflicts.length, 1)
assert.match(override.conflicts[0], /context\.production\.environment NODE_VERSION declares Node 20/)

const previewOverride = evaluate({
    ...base,
    netlifyToml: '[build.environment]\n    NODE_VERSION = "24"\n\n[context.deploy-preview.environment]\n    NODE_VERSION = "20"\n',
})
assert.equal(previewOverride.conflicts.length, 1, 'deploy-preview overrides count too')

// A NODE_VERSION that is not a quoted literal (inline table) is unsupported,
// not skipped.
const inlineEnv = evaluate({
    ...base,
    netlifyToml: '[build]\n    environment = { NODE_VERSION = "20" }\n\n[build.environment]\n    NODE_VERSION = "24"\n',
})
assert.match(inlineEnv.errors.join('\n'), /unsupported position/)
assert.equal(inlineEnv.conflicts.length, 0, 'an unreadable declaration must not be guessed at')

assert.match(evaluate({ ...base, netlifyToml: null }).errors.join('\n'), /netlify\.toml not found/)
assert.match(
    evaluate({ ...base, netlifyToml: '[context.production.environment]\n    NODE_VERSION = "24"\n' }).errors.join('\n'),
    /no NODE_VERSION under \[build\.environment\]/,
)
assert.match(
    evaluate({ ...base, netlifyToml: '[build.environment]\n    NODE_VERSION = "${env:NODE_VERSION}"\n' }).errors.join('\n'),
    /unsupported form/,
)

// CI: a scalar or list-item node-version is read; an expression is unsupported
// rather than mined for digits.
assert.deepEqual(readCi(ciYml).found.map(e => e.value), ['24'])
assert.deepEqual(readCi("with:\n  node-version: '24' # pinned\n").found.map(e => e.value), ['24'])
assert.deepEqual(readCi("    - 'node-version': 20\n").found.map(e => e.value), ['20'])
assert.deepEqual(readCi('    node-version: [24, 20]\n').found.map(e => e.value), ['[24, 20]'])

const matrix = `jobs:
  test:
    strategy:
      matrix:
        node24: [20]
    steps:
      - uses: actions/setup-node@v4
        with:
          node-version: \${{ matrix.node24 }}
`
const matrixCase = evaluate({ ...base, ciYml: matrix })
assert.match(matrixCase.errors.join('\n'), /ci\.yml node-version uses an unsupported form: \$\{\{ matrix\.node24 \}\}/)

const numericList = evaluate({ ...base, ciYml: 'with:\n  node-version: [24, 20]\n' })
assert.match(numericList.errors.join('\n'), /unsupported form: \[24, 20\]/)

const quotedDrift = evaluate({ ...base, ciYml: "with:\n  'node-version': 20\n" })
assert.equal(quotedDrift.conflicts.length, 1)
assert.match(quotedDrift.conflicts[0], /ci\.yml node-version declares Node 20/)

// A supported scalar next to a quoted conflicting one: both are read, so the
// conflict cannot hide behind the recognized job.
const mixedJobs = evaluate({
    ...base,
    ciYml: 'jobs:\n  a:\n    steps:\n      - with:\n          node-version: 24\n  b:\n    steps:\n      - with:\n          "node-version": 20\n',
})
assert.equal(mixedJobs.conflicts.length, 1)


// Escaped keys decode to a guarded name in YAML/TOML, so they are rejected as
// unsupported rather than skipped. Each case keeps the aligned literal
// declarations in place and hides a conflicting pin behind the escape.
const escapedCiKey = evaluate({
    ...base,
    ciYml: `${ciYml}      - uses: actions/setup-node@v4\n        with:\n          "node\\u002dversion": 20\n`,
})
assert.match(escapedCiKey.errors.join('\n'), /escape this guard does not read/)
assert.equal(escapedCiKey.conflicts.length, 0, 'an unreadable key must never be reported as agreement')

const escapedTomlKey = evaluate({
    ...base,
    netlifyToml: `[build.environment]\n    NODE_VERSION = "24"\n\n[context.production.environment]\n    "\\u004eODE_VERSION" = "20"\n`,
})
assert.match(escapedTomlKey.errors.join('\n'), /NODE_VERSION is spelled with an escape/)

// A backslash only in an unreadable position still cannot hide the name.
assert.match(
    evaluate({ ...base, ciYml: 'with:\n  "node\\x2dversion": 20\n' }).errors.join('\n'),
    /escape this guard does not read/,
)
assert.match(evaluate({ ...base, ciYml: null }).errors.join('\n'), /ci\.yml not found/)
assert.match(evaluate({ ...base, ciYml: 'jobs:\n  test:\n    steps: []\n' }).errors.join('\n'), /declares no node-version/)
assert.match(evaluate({ ...base, ciYml: 'with:\n  node-version-file: .nvmrc\n' }).errors.join('\n'), /unsupported position/)

// Optional version files: `.nvmrc` = 24 with `.node-version` = 20 is a
// contradiction, whichever one a platform prefers.
const fileConflict = evaluate({ ...base, nvmrc: '24\n', nodeVersionFile: '20\n' })
assert.deepEqual(fileConflict.errors, [])
assert.equal(fileConflict.conflicts.length, 1)
assert.match(fileConflict.conflicts[0], /\.node-version declares Node 20/)

assert.deepEqual(evaluate({ ...base, nvmrc: '24\n', nodeVersionFile: '24.x\n' }).conflicts, [])
assert.match(evaluate({ ...base, nvmrc: 'lts/*' }).errors.join('\n'), /\.nvmrc uses an unsupported form/)

// The contract major comes from package.json engines, so an aligned
// declaration set does not need to name the running major.
const aligned22 = evaluate({
    packageJson: { engines: { node: '22.x' } },
    ciYml: ciYml.replace('node-version: 24', 'node-version: 22'),
    netlifyToml: netlifyToml.replace('"24"', '"22"'),
})
assert.deepEqual(aligned22.conflicts, [])
assert.deepEqual(aligned22.errors, [])
assert.equal(aligned22.major, 22)

const netlifyScan = readNetlify(netlifyToml)
assert.deepEqual(netlifyScan.problems, [])
assert.deepEqual(netlifyScan.found, [{ source: 'netlify.toml build.environment NODE_VERSION', table: 'build.environment', value: '24' }])

// The CLI must distinguish "could not evaluate" (2) from "inconsistent" (1)
// from "consistent" (0), because a guard that exits 0 without reading its
// inputs reports safety it never checked.
const tempRoot = mkdtempSync(join(tmpdir(), 'gampo-runtime-version-'))
try {
    const run = () => spawnSync(process.execPath, [join(import.meta.dirname, 'runtimeVersionCheck.mjs'), tempRoot], { encoding: 'utf8' })

    assert.equal(run().status, 2, 'missing inputs must be exit 2, not 0')

    writeFileSync(join(tempRoot, 'package.json'), JSON.stringify(packageJson))
    assert.equal(run().status, 2, 'missing netlify.toml/ci.yml must be exit 2')

    writeFileSync(join(tempRoot, 'netlify.toml'), netlifyToml)
    mkdirSync(join(tempRoot, '.github', 'workflows'), { recursive: true })
    writeFileSync(join(tempRoot, '.github', 'workflows', 'ci.yml'), ciYml)
    const consistent = run()
    assert.equal(consistent.status, 0, consistent.stderr)
    assert.match(consistent.stdout, /runtime-version-check: OK Node 24/)

    writeFileSync(join(tempRoot, '.nvmrc'), '24\n')
    writeFileSync(join(tempRoot, '.node-version'), '20\n')
    const conflict = run()
    assert.equal(conflict.status, 1, 'a .nvmrc/.node-version conflict must be exit 1')
    assert.match(conflict.stderr, /\.node-version declares Node 20/)

    writeFileSync(join(tempRoot, '.node-version'), '24\n')
    writeFileSync(join(tempRoot, 'package.json'), JSON.stringify({ engines: { node: '^24' } }))
    const unsupported = run()
    assert.equal(unsupported.status, 2, 'an unsupported declaration form must be exit 2')
    // Direct invocation is by entry point, not filename: a renamed copy must
    // still validate, never exit 0 with nothing checked.
    const renamed = join(tempRoot, 'renamedRuntimeGuard.mjs')
    copyFileSync(join(import.meta.dirname, 'runtimeVersionCheck.mjs'), renamed)
    const renamedRun = () => spawnSync(process.execPath, [renamed, tempRoot], { encoding: 'utf8' })
    const renamedBad = renamedRun()
    assert.equal(renamedBad.status, 2, 'a renamed copy must still fail exit 2 on an unsupported form')
    writeFileSync(join(tempRoot, 'package.json'), JSON.stringify(packageJson))
    const renamedOk = renamedRun()
    assert.equal(renamedOk.status, 0, renamedOk.stderr)
    assert.match(renamedOk.stdout, /runtime-version-check: OK Node 24/)
} finally {
    rmSync(tempRoot, { recursive: true, force: true })
}

process.stdout.write('runtimeVersionCheck.test.mjs: OK\n')
