// Focused self-test for scripts/runtimeVersionCheck.mjs.
//
// Proves the guard FAILS on the drift it exists to catch, not merely that it
// passes on today's repository. Every case is a pure evaluation of injected
// declarations, so the test is fast and does not depend on the live files.
//
// The guard parses ci.yml as YAML and netlify.toml as TOML, so these cases are
// written as files a real tool would read: what counts is the declaration the
// file makes, not how it is spelled.

import { strict as assert } from 'node:assert'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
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
    'ci.yml jobs.test.steps.0.with.node-version',
    'netlify.toml build.environment.NODE_VERSION',
])

// The form contract: only `<major>` and `<major>.x` are read. A range is not a
// major, so it cannot silently stand in for one, and the digits must be
// canonical, so `024.x` is rejected instead of being rewritten to 24.
assert.equal(supportedMajor('24'), 24)
assert.equal(supportedMajor('24.x'), 24)
assert.equal(supportedMajor('24.x\n'), 24)
for (const unsupported of ['^24', '>=24', '<24', '24.1.0', 'v24', '24 - 26', '', 'nope', null]) {
    assert.equal(supportedMajor(unsupported), null, `${JSON.stringify(unsupported)} must not parse as a major`)
}
for (const noncanonical of ['024', '024.x', '0024.x', '24.0.x', '+24', '24.']) {
    assert.equal(supportedMajor(noncanonical), null, `${JSON.stringify(noncanonical)} must not parse as a major`)
}
assert.match(
    evaluate({ ...base, packageJson: { engines: { node: '024.x' } } }).errors.join('\n'),
    /engines\.node uses an unsupported form: 024\.x/,
)
assert.match(
    evaluate({ ...base, nvmrc: '024\n' }).errors.join('\n'),
    /\.nvmrc uses an unsupported form: 024/,
)

// A plausible-looking engine range that excludes 24 must not be read as 24.
const rangeEngine = evaluate({ ...base, packageJson: { engines: { node: '<24' } } })
assert.equal(rangeEngine.errors.length, 1)
assert.match(rangeEngine.errors[0], /engines\.node uses an unsupported form: <24/)

// CI: the pin is a real step input, so it is read on every valid way of
// writing it — block mapping, flow mapping, and an anchored step reused by an
// alias. A list item step and a `with:` that precedes `uses:` work too.
const ciStep = body => `jobs:\n  test:\n    steps:\n${body}`
assert.deepEqual(readCi(ciYml).found.map(e => e.value), ['24'])
assert.deepEqual(
    readCi(ciStep('      - uses: actions/setup-node@v4\n        with:\n          node-version: "24" # pinned\n')).found.map(e => e.value),
    ['24'],
)
assert.deepEqual(
    readCi(ciStep('      - {uses: actions/setup-node@v4, with: {node-version: "24"}}')).found.map(e => e.value),
    ['24'],
)
assert.deepEqual(
    readCi('x-setup: &setup\n  uses: actions/setup-node@v4\n  with: {node-version: "24"}\njobs:\n  test:\n    steps:\n      - *setup\n').found.map(e => e.value),
    ['24'],
)
assert.deepEqual(
    readCi(ciStep('      - with:\n          node-version: 24\n        uses: actions/setup-node@v4')).found.map(e => e.value),
    ['24'],
)

// GitHub Actions resolves action names and inputs case-insensitively, so a
// differently-cased setup-node step is still the runtime pin: it is read (and a
// wrong major conflicts) instead of evading the guard. Two spellings of the same
// input in one step are ambiguous and rejected.
assert.deepEqual(
    readCi(ciStep('      - uses: actions/Setup-Node@v4\n        with:\n          NODE-VERSION: "20"\n')).found.map(e => e.value),
    ['20'],
)
const casedDrift = evaluate({ ...base, ciYml: ciStep('      - uses: actions/Setup-Node@v4\n        with:\n          NODE-VERSION: 20\n') })
assert.equal(casedDrift.conflicts.length, 1, 'a differently-cased pin still conflicts')
assert.match(casedDrift.conflicts[0], /with\.NODE-VERSION declares Node 20/)
assert.match(
    evaluate({ ...base, ciYml: ciStep('      - uses: actions/setup-node@v4\n        with:\n          NODE-VERSION-FILE: .nvmrc\n') }).errors.join('\n'),
    /with\.NODE-VERSION-FILE indirects the runtime through node-version-file/,
)
assert.match(
    evaluate({ ...base, ciYml: ciStep('      - uses: actions/setup-node@v4\n        with:\n          node-version: 24\n          NODE-VERSION: 20\n') }).errors.join('\n'),
    /declares the same setup-node input more than once under different case/,
)

// A step that pins another major is a conflict, whichever job it is in.
const twoJobs = evaluate({
    ...base,
    ciYml: 'jobs:\n  a:\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 24\n  b:\n    steps:\n      - uses: actions/setup-node@v4\n        with: {node-version: "20"}\n',
})
assert.deepEqual(twoJobs.errors, [])
assert.equal(twoJobs.conflicts.length, 1)
assert.match(twoJobs.conflicts[0], /jobs\.b\.steps\.0\.with\.node-version declares Node 20/)

// A setup-node step with no readable input fails closed: no `with`, no
// `node-version`, an indirect `node-version-file`, or an expression.
for (const [body, pattern] of [
    ['      - uses: actions/setup-node@v4\n', /declares no with/],
    ['      - uses: actions/setup-node@v4\n        with:\n          cache: npm\n', /declares no with\.node-version/],
    ['      - uses: actions/setup-node@v4\n        with:\n          node-version: ${{ matrix.node24 }}\n', /uses an unsupported form: \$\{\{ matrix\.node24 \}\}/],
    ['      - uses: actions/setup-node@v4\n        with:\n          node-version-file: .nvmrc\n', /indirects the runtime through node-version-file/],
]) {
    const scan = evaluate({ ...base, ciYml: ciStep(body) })
    assert.match(scan.errors.join('\n'), pattern)
    assert.equal(scan.conflicts.length, 0, 'an unreadable pin must never be reported as agreement')
}

// A pin outside the direct input it must be — a sibling `env`, a nested input,
// another action's input, a script body, or an unrelated key — is not read.
// Anything containing the key is reported, so it cannot hide.
for (const [body, pattern] of [
    ['      - uses: actions/setup-node@v4\n        with:\n          cache: npm\n        env:\n          node-version: 20\n', /jobs\.test\.steps\.0\.env\.node-version is a runtime pin this guard does not read/],
    ['      - uses: actions/setup-node@v4\n        with:\n          cache:\n            node-version: 20\n', /jobs\.test\.steps\.0\.with\.cache\.node-version is a runtime pin this guard does not read/],
    ['      - uses: some/other-action@v1\n        with:\n          node-version: 20\n', /jobs\.test\.steps\.0\.with\.node-version is a runtime pin this guard does not read/],
]) {
    const scan = evaluate({ ...base, ciYml: ciStep(body) })
    assert.match(scan.errors.join('\n'), pattern)
}
assert.match(
    evaluate({ ...base, ciYml: `node-version: 20\n${ciYml}` }).errors.join('\n'),
    /node-version is a runtime pin this guard does not read/,
)
assert.deepEqual(
    readCi(ciStep('      - name: notes\n        run: |\n          echo "node-version: 20" >> notes.txt\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 24\n')).problems,
    [],
    'a script body mentioning the key is not a declaration',
)
assert.deepEqual(readCi(ciStep('      - run: |\n          node-version: 20\n')).found, [], 'a script body is not a pin')

// A reusable-workflow job runs steps that are not in this file, so its runtime
// cannot be checked: an error, never a silent skip.
const reusable = evaluate({
    ...base,
    ciYml: 'jobs:\n  test:\n    uses: ./.github/workflows/other.yml\n',
})
assert.match(reusable.errors.join('\n'), /jobs\.test calls a reusable workflow/)
assert.deepEqual(reusable.conflicts, [])

// YAML scalars are decoded before the form check, so a value that is not the
// major it looks like is rejected rather than truncated into one.
assert.match(
    evaluate({ ...base, ciYml: ciStep("      - uses: actions/setup-node@v4\n        with:\n          node-version: '24''x'\n") }).errors.join('\n'),
    /unsupported form: 24'x/,
)
assert.match(
    evaluate({ ...base, ciYml: ciStep('      - uses: actions/setup-node@v4\n        with:\n          node-version: 24#x\n') }).errors.join('\n'),
    /unsupported form: 24#x/,
)
// A non-scalar value is reported as such, not stringified into a form.
assert.match(
    evaluate({ ...base, ciYml: ciStep('      - uses: actions/setup-node@v4\n        with:\n          node-version: [24, 20]\n') }).errors.join('\n'),
    /uses an unsupported non-scalar form/,
)

// Scalars are preserved as written, so a bare `024` stays noncanonical instead
// of being normalised to 24 by YAML's number parsing. A non-scalar pin is
// reported as such — a list, or an alias cycle that resolves to the input
// mapping itself — and is never stringified.
assert.match(
    evaluate({ ...base, ciYml: ciStep('      - uses: actions/setup-node@v4\n        with:\n          node-version: 024\n') }).errors.join('\n'),
    /unsupported form: 024/,
)
assert.match(
    evaluate({ ...base, ciYml: ciStep('      - uses: actions/setup-node@v4\n        with: &w\n          node-version: *w\n') }).errors.join('\n'),
    /uses an unsupported non-scalar form/,
)

// A job this guard cannot read is an error, not a skip: no parsed `steps`
// sequence, or a job that is not a mapping.
assert.match(evaluate({ ...base, ciYml: 'jobs:\n  t:\n    runs-on: ubuntu-latest\n' }).errors.join('\n'), /jobs\.t\.steps is not a step sequence/)
assert.match(evaluate({ ...base, ciYml: 'jobs:\n  t:\n' }).errors.join('\n'), /jobs\.t is not a job mapping/)

// Alias expansion is bounded: a document that repeats aliases past the cap is
// refused rather than walked.
const expands = ['a0: &a0 [x]']
for (let level = 1; level <= 20; level += 1) {
    expands.push(`a${level}: &a${level} [${Array(10).fill(`*a${level - 1}`).join(',')}]`)
}
assert.match(evaluate({ ...base, ciYml: `${expands.join('\n')}\n${ciStep('      - uses: actions/setup-node@v4\n        with:\n          node-version: 24\n')}` }).errors.join('\n'), /expands past 10000 nodes/)
assert.match(evaluate({ ...base, ciYml: 'jobs:\n  t:\n    steps: [\n' }).errors.join('\n'), /cannot be parsed as YAML/)
assert.match(evaluate({ ...base, ciYml: 'jobs:\n  t:\n    steps: []\n' }).errors.join('\n'), /declares no node-version/)

// Netlify: the base declaration is required on its own, so an empty
// [build.environment] is not satisfied by a valid production-context pin that
// follows it.
const emptyBase = evaluate({
    ...base,
    netlifyToml: '[build.environment]\n\n[context.production.environment] # comment\n    NODE_VERSION = "24"\n',
})
assert.deepEqual(emptyBase.conflicts, [])
assert.match(emptyBase.errors.join('\n'), /no NODE_VERSION under \[build\.environment\]/, 'a context pin is not the base pin')
assert.deepEqual(emptyBase.declarations.map(d => d.source), [
    'ci.yml jobs.test.steps.0.with.node-version',
    'netlify.toml context.production.environment.NODE_VERSION',
])

// A context override that disagrees with the base pin must fail, and comments
// are TOML's business, not the guard's.
const contextOverride = `[build.environment] # base runtime
    NODE_VERSION = "24"

[context . production . environment]
    NODE_VERSION = "20" # prod
`
const override = evaluate({ ...base, netlifyToml: contextOverride })
assert.deepEqual(override.errors, [])
assert.equal(override.conflicts.length, 1)
assert.match(override.conflicts[0], /context\.production\.environment\.NODE_VERSION declares Node 20/)

const previewOverride = evaluate({
    ...base,
    netlifyToml: '[build.environment]\n    NODE_VERSION = "24"\n\n[context.deploy-preview.environment]\n    NODE_VERSION = "20"\n',
})
assert.equal(previewOverride.conflicts.length, 1, 'deploy-preview overrides count too')
assert.deepEqual(
    evaluate({ ...base, netlifyToml: '[build.environment]\n    NODE_VERSION = \'24\'\n' }).conflicts,
    [],
    'a literal single-quoted value is the same pin',
)

// A declaration inside a multi-line string is text, not a table: the fake
// [build.environment] in the build command must not be read, and the real one
// still is.
const multilineFake = evaluate({
    ...base,
    netlifyToml: '[build]\ncommand = """npm run build\n[build.environment]\nNODE_VERSION = "20"\n"""\n\n[build.environment]\nNODE_VERSION = "24"\n',
})
assert.deepEqual(multilineFake.errors, [])
assert.deepEqual(multilineFake.conflicts, [])
assert.deepEqual(multilineFake.declarations.map(d => d.major), [24, 24])

// An inline `[build] environment = { ... }` defines the same
// build.environment.NODE_VERSION a table would, so it is read as that pin. A
// NODE_VERSION in any other table is an error, never a skipped override, and an
// unparsable or ambiguous file cannot be evaluated at all.
const inlineTable = evaluate({ ...base, netlifyToml: '[build]\n    environment = { NODE_VERSION = "24" }\n' })
assert.deepEqual(inlineTable.errors, [])
assert.deepEqual(inlineTable.declarations.map(d => d.source), [
    'ci.yml jobs.test.steps.0.with.node-version',
    'netlify.toml build.environment.NODE_VERSION',
])
assert.match(
    evaluate({ ...base, netlifyToml: '[build.environment]\n    NODE_VERSION = "${env:NODE_VERSION}"\n' }).errors.join('\n'),
    /unsupported form/,
)
assert.match(
    evaluate({ ...base, netlifyToml: '[build.environment]\n    NODE_VERSION = "24"\n\n[build]\n    NODE_VERSION = "20"\n' }).errors.join('\n'),
    /build\.NODE_VERSION is a runtime pin this guard does not read/,
)
assert.match(
    evaluate({ ...base, netlifyToml: '[build.environment]\n    NODE_VERSION = "24"\n    NODE_VERSION = "20"\n' }).errors.join('\n'),
    /cannot be parsed as TOML/,
)
assert.match(evaluate({ ...base, netlifyToml: '[build.environment\n    NODE_VERSION = "24"\n' }).errors.join('\n'), /cannot be parsed as TOML/)
assert.match(evaluate({ ...base, netlifyToml: null }).errors.join('\n'), /netlify\.toml not found/)

// An override in an unexpected shape is unreadable, not skipped: an array of
// contexts is an error, and so is a NODE_VERSION under `context.<name>` itself.
assert.match(
    evaluate({ ...base, netlifyToml: '[build.environment]\n    NODE_VERSION = "24"\n\n[[context]]\n    environment = { NODE_VERSION = "20" }\n' }).errors.join('\n'),
    /context is not a table of contexts/,
)
assert.match(
    evaluate({ ...base, netlifyToml: '[build.environment]\n    NODE_VERSION = "24"\n\n[context.production]\n    NODE_VERSION = "20"\n' }).errors.join('\n'),
    /context\.production\.NODE_VERSION is a runtime pin this guard does not read/,
)

// A context `environment` that is present but not a table is unreadable, not
// skipped — even when the base pin is valid — so a scalar cannot look like an
// override the guard checked. Netlify's table and variable names are
// case-sensitive, so a lower-case spelling is a different variable.
assert.match(
    evaluate({ ...base, netlifyToml: '[build.environment]\n    NODE_VERSION = "24"\n\n[context.production]\n    environment = "invalid"\n' }).errors.join('\n'),
    /context\.production\.environment is not an environment table this guard can read/,
)
assert.match(
    evaluate({ ...base, netlifyToml: '[build.Environment]\n    NODE_VERSION = "24"\n' }).errors.join('\n'),
    /no NODE_VERSION under \[build\.environment\]/,
)
assert.match(
    evaluate({ ...base, netlifyToml: '[build.environment]\n    node_version = "24"\n' }).errors.join('\n'),
    /no NODE_VERSION under \[build\.environment\]/,
)

// Netlify's nested `[context.<name>.build.environment]` is the other place an
// override lives. It is not substituted for the base pin and any NODE_VERSION
// there is reported, so it can neither satisfy nor silently override.
assert.match(
    evaluate({ ...base, netlifyToml: '[build.environment]\n    NODE_VERSION = "24"\n\n[context.production.build.environment]\n    NODE_VERSION = "20"\n' }).errors.join('\n'),
    /context\.production\.build\.environment\.NODE_VERSION is a runtime pin this guard does not read/,
)
assert.match(
    evaluate({ ...base, netlifyToml: '[build.environment]\n    NODE_VERSION = "24"\n\n[context.production.build]\n    environment = "invalid"\n' }).errors.join('\n'),
    /context\.production\.build\.environment is not an environment table this guard can read/,
)
assert.match(
    evaluate({ ...base, netlifyToml: '[build.environment]\n    NODE_VERSION = "24"\n\n[context.production]\n    build = "invalid"\n' }).errors.join('\n'),
    /context\.production\.build is not a build table this guard can read/,
)

// Netlify's loader also accepts `Build` for `build` and `Environment` for
// `environment`, so those spellings are live config this guard must not read as
// canonical. Each is reported where it could replace the table, and none of
// them satisfies the required base pin.
for (const [doc, pattern] of [
    ['[Build.environment]\n    NODE_VERSION = "24"\n', /netlify\.toml Build uses a noncanonical build spelling/],
    ['[build.Environment]\n    NODE_VERSION = "24"\n', /netlify\.toml: build\.Environment\.NODE_VERSION is a runtime pin this guard does not read/],
    ['[build.environment]\n    NODE_VERSION = "24"\n\n[context.production.Environment]\n    NODE_VERSION = "20"\n', /context\.production\.Environment uses a noncanonical environment spelling/],
    ['[build.environment]\n    NODE_VERSION = "24"\n\n[context.production.Build.environment]\n    NODE_VERSION = "20"\n', /context\.production\.Build uses a noncanonical build spelling/],
    ['[build.environment]\n    NODE_VERSION = "24"\n\n[context.production.build.Environment]\n    NODE_VERSION = "20"\n', /context\.production\.build\.Environment uses a noncanonical environment spelling/],
    ['[build.environment]\n    NODE_VERSION = "24"\n\n[context.production.build]\n    Environment = "invalid"\n', /context\.production\.build\.Environment uses a noncanonical environment spelling/],
]) {
    const scan = evaluate({ ...base, netlifyToml: doc })
    assert.match(scan.errors.join('\n'), pattern, doc)
    assert.equal(scan.conflicts.length, 0, `${doc} must not be read as agreement`)
}
// The alternate spellings never satisfy the base pin, even when they hold a
// valid-looking value.
assert.match(
    evaluate({ ...base, netlifyToml: '[Build.environment]\n    NODE_VERSION = "24"\n\n[build]\n    command = "npm run build"\n' }).errors.join('\n'),
    /no NODE_VERSION under \[build\.environment\]/,
)
// An alias table with no NODE_VERSION is still a live override this guard does
// not read, so it is reported rather than ignored.
assert.match(
    evaluate({ ...base, netlifyToml: '[build.environment]\n    NODE_VERSION = "24"\n\n[context.production.Environment]\n    foo = "bar"\n' }).errors.join('\n'),
    /context\.production\.Environment uses a noncanonical environment spelling/,
)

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
assert.deepEqual(netlifyScan.found, [{ source: 'netlify.toml build.environment.NODE_VERSION', value: '24' }])

// The CLI must distinguish "could not evaluate" (2) from "inconsistent" (1)
// from "consistent" (0), because a guard that exits 0 without reading its
// inputs reports safety it never checked.
const tempRoot = mkdtempSync(join(tmpdir(), 'gampo-runtime-version-'))
try {
    // The guard imports its parsers, so a copy outside the repository needs the
    // same module resolution a checkout has.
    symlinkSync(join(import.meta.dirname, '..', 'node_modules'), join(tempRoot, 'node_modules'))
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
