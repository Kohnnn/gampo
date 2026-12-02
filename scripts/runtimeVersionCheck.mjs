#!/usr/bin/env node
/**
 * Guard: every declared Node.js runtime must state the same major, in a form
 * this guard can read.
 *
 * Background. package.json declared `engines.node: "24.x"` and CI ran Node 24,
 * while netlify.toml pinned `NODE_VERSION = "20"`. Nothing failed: the build
 * succeeds on both. That is why the drift survived — a mismatch that still
 * builds is invisible until a dependency raises its engine floor. This guard
 * makes the disagreement itself a failure.
 *
 * Structure, not text. ci.yml is parsed as YAML with FAILSAFE_SCHEMA — every
 * scalar stays the string it was written as, so `024` is not normalised to 24 —
 * and netlify.toml as TOML (smol-toml), so the declarations this guard reads are
 * the ones the tools actually act on: a `node-version` inside a `run: |`
 * script, a comment, a multi-line string or a `with:` sibling is not a
 * declaration, and an anchored or flow-style step is read exactly like a block
 * one. A file that does not parse is an error, never a skip, and a traversal
 * that resolves aliases past a node cap is refused rather than expanded.
 *
 * Declarations must use one of two literal forms: `<major>` or `<major>.x`
 * (`24`, `24.x`), with canonical digits (`024.x` is rejected, not rewritten).
 * The major in package.json `engines.node` is the contract; every other
 * declaration must state that same major. Anything else is REJECTED, never
 * interpreted:
 *
 *   - ranges such as `^24`, `>=24`, `<24`, `24 - 26` (a range can exclude the
 *     runtime, so reading its leading digits as the version is a false green);
 *   - pinned versions such as `24.1.0`;
 *   - CI matrix expressions, and `node-version-file`, which indirect through
 *     another file instead of stating a runtime.
 *
 * Coverage. Every step of every `jobs.<job>.steps` list whose `uses` is
 * `actions/setup-node@…` must state a scalar `with.node-version`; the action
 * name and the input keys are matched case-insensitively, as Actions resolves
 * them, so a differently-cased pin is read (or rejected) and cannot evade the
 * guard. A missing, absent, indirected, non-scalar or twice-spelled input is an
 * error, and so is a job whose steps this guard cannot read or a
 * reusable-workflow job, whose runtime lives in another file. A
 * `node-version` key found anywhere else in the workflow is reported too, so a
 * pin cannot hide outside the step this guard checks. netlify.toml must state
 * `build.environment.NODE_VERSION`, and every
 * `context.<name>.environment.NODE_VERSION` override counts, so a base `24`
 * with a production override of `20` fails. TOML tables and environment
 * variables are case-sensitive there, so a lower-case spelling is a different
 * variable and does not satisfy the pin. Netlify's loader also accepts `Build`
 * for `build` and `Environment` for `environment`; those alternate structural
 * spellings are live config this guard does not read, so they are reported
 * wherever they could replace a table and never satisfy a canonical pin. A
 * NODE_VERSION in any other table, or a context/environment of an unexpected
 * shape, is an error. Optional `.nvmrc` and `.node-version` files are checked
 * when present, so one cannot hide a contradiction in the other.
 *
 * What this guard does NOT do: it does not evaluate semver ranges, so it makes
 * no claim that Node <major> satisfies the installed toolchain's engine range,
 * and it does not check the version actually running. It checks that the
 * declarations agree, nothing more.
 *
 * Invocation is by entry point, not filename: importing this module has no
 * side effects, and running it directly validates regardless of the script's
 * name.
 *
 * Usage:
 *   node scripts/runtimeVersionCheck.mjs [repoRoot]
 *
 * Exit codes:
 *   0 - declarations agree
 *   1 - declarations disagree
 *   2 - a declaration is missing or in an unsupported form (cannot evaluate)
 *
 * Exit 2 matters: a guard that reports success when it could not read the
 * inputs claims a consistency it never verified.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import yaml from 'js-yaml'
import { parse as parseToml } from 'smol-toml'

// `<major>` or `<major>.x`, canonical digits only: `024.x` is rejected because
// it is not a form Node reads as major 24, and a rewritten-but-equal value
// would let a noncanonical pin pass as agreement.
const SUPPORTED_VALUE = /^(0|[1-9]\d*)(?:\.x)?$/

export function supportedMajor(value) {
    if (typeof value !== 'string') return null
    const match = SUPPORTED_VALUE.exec(value.trim())
    return match ? Number(match[1]) : null
}

const SETUP_NODE = /^actions\/setup-node@/i

// Declared value of a parsed scalar, as text for the form check. The YAML is
// parsed with FAILSAFE_SCHEMA, so every scalar is already a string (`024` stays
// `024` instead of being normalised to 24). Only a scalar is readable: a
// mapping or list is not a runtime pin at all, and it is reported as such
// rather than stringified, which would also walk an alias cycle.
function declaredValue(raw) {
    if (typeof raw === 'string') return raw
    if (raw === null || raw === undefined) return ''
    if (typeof raw === 'object') return null
    return String(raw)
}

// Bounded traversal of a parsed document. A recursive alias can make the object
// graph cyclic, so every node carries its ancestors (a path may not revisit
// one), and a hard visit cap bounds a document that repeats aliases
// exponentially. Guarded keys are matched case-insensitively, because that is
// how GitHub Actions resolves inputs; the collected path keeps each key as
// actually written, so a case-variant pin is claimed by its own segments.
const MAX_NODES = 10000

function walkDocument(node, path, keys, visit, ancestors = new Set()) {
    if (node === null || typeof node !== 'object') return
    if (ancestors.has(node)) return
    visit.count += 1
    if (visit.count > MAX_NODES) {
        visit.overflow = true
        return
    }
    const branch = new Set(ancestors).add(node)
    if (Array.isArray(node)) {
        node.forEach((item, index) => walkDocument(item, [...path, String(index)], keys, visit, branch))
        return
    }
    for (const [child, value] of Object.entries(node)) {
        if (visit.overflow) return
        const next = [...path, child]
        if (keys.some(key => key.toLowerCase() === child.toLowerCase())) visit.pins.push({ path: next, value })
        walkDocument(value, next, keys, visit, branch)
    }
}

const samePath = (left, right) => left.length === right.length && left.every((part, index) => part === right[index])
const pathText = path => path.join('.')

// Action names and their inputs are case-insensitive in GitHub Actions, so
// `actions/Setup-Node@v4` with `NODE-VERSION` is the same pin as the canonical
// spelling: read, or reported, never bypassed. This is the only place the guard
// folds case; TOML tables and environment variables are case-sensitive.
const CI_INPUT_KEYS = ['node-version', 'node-version-file']

export function readCi(text) {
    const found = []
    const problems = []

    let workflow
    try {
        // FAILSAFE_SCHEMA keeps every scalar a string, so `node-version: 024`
        // stays `024` and is rejected as noncanonical instead of being parsed
        // as the number 24. Anchors and aliases still resolve; the workflow
        // grammar this guard reads does not use YAML 1.1 merge keys.
        workflow = yaml.load(text, { schema: yaml.FAILSAFE_SCHEMA })
    } catch (error) {
        return { found, problems: [`ci.yml cannot be parsed as YAML: ${error.reason ?? error.message}`] }
    }

    const visit = { pins: [], count: 0, overflow: false }
    walkDocument(workflow, [], CI_INPUT_KEYS, visit)
    if (visit.overflow) {
        return { found, problems: [`ci.yml expands past ${MAX_NODES} nodes; refusing to evaluate it`] }
    }
    const claimed = []

    const isMapping = value => value !== null && typeof value === 'object' && !Array.isArray(value)
    // A reusable-workflow job (`jobs.<job>.uses`) runs its steps in another
    // file, so the runtime it uses is invisible here. Any other job must expose
    // a parsed `steps` sequence: a job this guard cannot read is an error, not
    // a skip.
    const jobs = isMapping(workflow?.jobs) ? workflow.jobs : {}
    for (const [jobName, job] of Object.entries(jobs)) {
        if (!isMapping(job)) {
            problems.push(`ci.yml jobs.${pathText([jobName])} is not a job mapping this guard can read`)
            continue
        }
        if (typeof job.uses === 'string') {
            problems.push(`ci.yml jobs.${pathText([jobName])} calls a reusable workflow, whose runtime this guard does not read`)
            continue
        }
        if (!Array.isArray(job.steps)) {
            problems.push(`ci.yml jobs.${pathText([jobName, 'steps'])} is not a step sequence this guard can read`)
            continue
        }
        for (const [index, step] of job.steps.entries()) {
            if (!isMapping(step)) continue
            if (typeof step.uses !== 'string' || !SETUP_NODE.test(step.uses.trim())) continue
            const at = ['jobs', jobName, 'steps', String(index), 'with']
            const inputs = step.with
            if (!isMapping(inputs)) {
                problems.push(`ci.yml ${pathText([...at, 'node-version'])} is missing: the setup-node step declares no with mapping`)
                continue
            }

            // Action inputs are case-insensitive, so every spelling of the
            // guarded keys is resolved to the key as actually written; a second
            // spelling in the same `with` mapping is an ambiguous declaration.
            const spellings = name => Object.keys(inputs).filter(key => key.toLowerCase() === name)
            const versions = spellings('node-version')
            const files = spellings('node-version-file')
            if (versions.length > 1 || files.length > 1) {
                problems.push(`ci.yml ${pathText(at)} declares the same setup-node input more than once under different case`)
                for (const key of [...versions, ...files]) claimed.push([...at, key])
                continue
            }
            if (files.length === 1) {
                problems.push(`ci.yml ${pathText([...at, files[0]])} indirects the runtime through node-version-file, which this guard does not read`)
                claimed.push([...at, files[0]])
                continue
            }
            if (versions.length === 0) {
                problems.push(`ci.yml ${pathText([...at, 'node-version'])} is missing: the setup-node step declares no with.node-version`)
                continue
            }

            // The path is claimed even when malformed, by the key as written:
            // it was read as the step's pin, so the non-scalar report is the
            // one diagnostic, not also an unsupported-position one.
            const key = versions[0]
            claimed.push([...at, key])
            const value = declaredValue(inputs[key])
            if (value === null) {
                problems.push(`ci.yml ${pathText([...at, key])} uses an unsupported non-scalar form`)
                continue
            }
            found.push({ source: `ci.yml ${pathText([...at, key])}`, value })
        }
    }

    // A pin this scan did not claim is in an unsupported position: outside
    // `jobs.<job>.steps`, not on a setup-node step, or nested inside another
    // input. It is reported, never silently accepted as agreement.
    for (const pin of visit.pins) {
        // The key as written is what was claimed, so equality is exact.
        if (!claimed.some(path => samePath(path, pin.path))) {
            problems.push(`ci.yml: ${pathText(pin.path)} is a runtime pin this guard does not read`)
        }
    }

    if (found.length === 0 && problems.length === 0) {
        problems.push('ci.yml declares no node-version on an actions/setup-node step')
    }

    return { found, problems }
}

const table = (root, keys) => keys.reduce((node, key) => (
    node !== null && typeof node === 'object' && !Array.isArray(node) ? node[key] : undefined
), root)

const isMapping = value => value !== null && typeof value === 'object' && !Array.isArray(value)

// Netlify's config loader accepts `Build` for `build` and `Environment` for
// `environment` (normalizeConfigCase / normalizeBuildCase), so those tables are
// live config. This guard reads only the canonical spellings: an alternate one
// is reported as unsupported and never satisfies or overrides a canonical pin.
const alternateSpellings = (mapping, canonical) => (isMapping(mapping)
    ? Object.keys(mapping).filter(key => key !== canonical && key.toLowerCase() === canonical)
    : [])

export function readNetlify(text) {
    const found = []
    const problems = []

    let document
    try {
        document = parseToml(text)
    } catch (error) {
        return { found, problems: [`netlify.toml cannot be parsed as TOML: ${error.message.split('\n')[0]}`] }
    }

    // A declaration is a scalar; a table or array is not a runtime pin and is
    // reported rather than stringified. TOML table names and environment
    // variable names are case-sensitive, so the keys here are exact.
    const claim = (path, value) => {
        const source = `netlify.toml ${pathText(path)}`
        const declared = declaredValue(value)
        if (declared === null) problems.push(`${source} uses an unsupported non-scalar form`)
        else found.push({ source, value: declared })
        claimed.push(path)
    }
    const claimed = []

    // Netlify's loader normalises `Build`/`Environment`, so an alternate spelling
    // is live config this guard does not read. It is reported wherever it could
    // replace a table, and never counted as a canonical pin.
    const rejectAliases = (mapping, canonical, path) => {
        for (const key of alternateSpellings(mapping, canonical)) {
            problems.push(`netlify.toml ${pathText([...path, key])} uses a noncanonical ${canonical} spelling this guard does not read`)
        }
    }

    // The base pin is required on its own: a context table never substitutes
    // for it, and a `[build.environment]` that is present but not a table is
    // unreadable rather than absent. A lower-case `node_version` is a different
    // variable and does not satisfy it.
    rejectAliases(document, 'build', [])
    rejectAliases(table(document, ['build']), 'environment', ['build'])
    const base = table(document, ['build', 'environment'])
    if (!isMapping(base) || !Object.hasOwn(base, 'NODE_VERSION')) {
        problems.push('netlify.toml declares no NODE_VERSION under [build.environment]')
    } else {
        claim(['build', 'environment', 'NODE_VERSION'], base.NODE_VERSION)
    }

    // A context override lives in `context.<name>.environment` or Netlify's
    // nested `context.<name>.build.environment`. Present-but-non-table shapes
    // and alternate spellings of either word fail closed, because a skipped
    // override is a pin the guard would claim to have checked.
    const contextEnvironment = (name, context) => {
        const at = ['context', name]
        rejectAliases(context, 'environment', at)
        rejectAliases(context, 'build', at)
        if (Object.hasOwn(context, 'environment')) {
            const environment = context.environment
            if (!isMapping(environment)) {
                problems.push(`netlify.toml ${pathText([...at, 'environment'])} is not an environment table this guard can read`)
            } else if (Object.hasOwn(environment, 'NODE_VERSION')) {
                claim([...at, 'environment', 'NODE_VERSION'], environment.NODE_VERSION)
            }
        }
        if (!Object.hasOwn(context, 'build')) return
        const build = context.build
        if (!isMapping(build)) {
            problems.push(`netlify.toml ${pathText([...at, 'build'])} is not a build table this guard can read`)
            return
        }
        rejectAliases(build, 'environment', [...at, 'build'])
        if (!Object.hasOwn(build, 'environment')) return
        if (!isMapping(build.environment)) {
            problems.push(`netlify.toml ${pathText([...at, 'build', 'environment'])} is not an environment table this guard can read`)
        }
    }

    const contexts = document.context ?? {}
    if (!isMapping(contexts)) {
        problems.push('netlify.toml: context is not a table of contexts')
    } else {
        for (const [name, context] of Object.entries(contexts)) {
            if (!isMapping(context)) {
                problems.push(`netlify.toml ${pathText(['context', name])} is not a context table this guard can read`)
                continue
            }
            contextEnvironment(name, context)
        }
    }

    // Any other NODE_VERSION in the file is a pin this guard did not read — an
    // other table, an array-of-tables entry — so it is an error rather than a
    // silently ignored override.
    const visit = { pins: [], count: 0, overflow: false }
    walkDocument(document, [], ['NODE_VERSION'], visit)
    if (visit.overflow) {
        return { found, problems: [...problems, `netlify.toml expands past ${MAX_NODES} nodes; refusing to evaluate it`] }
    }
    for (const pin of visit.pins) {
        if (!claimed.some(path => samePath(path, pin.path))) {
            problems.push(`netlify.toml: ${pathText(pin.path)} is a runtime pin this guard does not read`)
        }
    }

    return { found, problems }
}

export function evaluate({ packageJson, ciYml, netlifyToml, nvmrc = null, nodeVersionFile = null }) {
    const errors = []
    const conflicts = []
    const declarations = []

    const engines = typeof packageJson?.engines?.node === 'string' ? packageJson.engines.node : null
    const major = supportedMajor(engines)
    if (engines === null) errors.push('package.json engines.node is missing')
    else if (major === null) errors.push(`package.json engines.node uses an unsupported form: ${engines}`)

    const record = (source, value) => {
        const declared = supportedMajor(value)
        if (declared === null) {
            errors.push(`${source} uses an unsupported form: ${value}`)
            return
        }
        declarations.push({ source, major: declared })
        if (major !== null && declared !== major) {
            conflicts.push(`${source} declares Node ${declared}, package.json engines.node declares Node ${major}`)
        }
    }

    if (ciYml === null) errors.push('.github/workflows/ci.yml not found')
    else {
        const scan = readCi(ciYml)
        errors.push(...scan.problems)
        for (const entry of scan.found) record(entry.source, entry.value)
    }

    if (netlifyToml === null) errors.push('netlify.toml not found')
    else {
        const scan = readNetlify(netlifyToml)
        errors.push(...scan.problems)
        for (const entry of scan.found) record(entry.source, entry.value)
    }

    if (nvmrc !== null) record('.nvmrc', nvmrc)
    if (nodeVersionFile !== null) record('.node-version', nodeVersionFile)

    return { errors, conflicts, declarations, major }
}

function report(lines) {
    for (const line of lines) process.stderr.write(`runtime-version-check: ${line}\n`)
}

function main(argv) {
    const root = argv[0] ?? process.cwd()
    const read = name => {
        const path = join(root, name)
        return existsSync(path) ? readFileSync(path, 'utf8') : null
    }

    const packageText = read('package.json')
    if (packageText === null) {
        report(['package.json not found'])
        process.exit(2)
    }

    let packageJson
    try {
        packageJson = JSON.parse(packageText)
    } catch (error) {
        report([`cannot parse package.json: ${error.message}`])
        process.exit(2)
    }

    const result = evaluate({
        packageJson,
        ciYml: read('.github/workflows/ci.yml'),
        netlifyToml: read('netlify.toml'),
        nvmrc: read('.nvmrc'),
        nodeVersionFile: read('.node-version'),
    })

    report(result.errors)
    report(result.conflicts)

    if (result.errors.length) process.exit(2)
    if (result.conflicts.length) process.exit(1)

    process.stdout.write(
        `runtime-version-check: OK Node ${result.major} `
        + `(${result.declarations.map(d => d.source).join(', ')})\n`,
    )
    process.exit(0)
}

// Filename-independent: the guard runs whenever this module is the entry point,
// so a renamed or copied script still validates instead of exiting 0 untouched.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2))
