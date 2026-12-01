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
 * Declarations must use one of two literal forms: `<major>` or `<major>.x`
 * (`24`, `24.x`). The major in package.json `engines.node` is the contract;
 * every other declaration must state that same major. Anything else is
 * REJECTED, never interpreted:
 *
 *   - ranges such as `^24`, `>=24`, `<24`, `24 - 26` (a range can exclude the
 *     runtime, so reading its leading digits as the version is a false green);
 *   - pinned versions such as `24.1.0`;
 *   - CI matrix expressions and lists (`${{ matrix.node24 }}`, `[24]`), and
 *     `node-version-file`, which indirect through another file;
 *   - Netlify values that are not quoted literals (inline tables, variable
 *     interpolation);
 *   - keys spelled with escapes (`"\u004eODE_VERSION"`, `"node\u002dversion"`),
 *     which YAML and TOML decode to a guarded name but this literal-only scan
 *     does not. They are reported, never skipped, because a skipped key is a
 *     pin the guard would claim to have checked.
 *
 * What this guard does NOT do: it does not evaluate semver ranges, so it makes
 * no claim that Node <major> satisfies the installed toolchain's engine range,
 * and it does not check the version actually running. It checks that the
 * declarations agree, nothing more.
 *
 * Coverage. Every `NODE_VERSION` assignment in netlify.toml counts, including
 * `[context.<name>.environment]` tables that override `[build.environment]` for
 * production or deploy previews — a base `24` with a spaced production
 * override of `20` must fail. Every `node-version` key in the CI workflow
 * counts, quoted or not. Optional `.nvmrc` and `.node-version` files are checked
 * when present, so one cannot hide a contradiction in the other. Any textual
 * occurrence of `NODE_VERSION` / `node-version` that the scans did not consume
 * is reported (inline tables, flow mappings, escaped keys), so an unreadable
 * form is an error, never a skip.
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

const SUPPORTED_VALUE = /^(\d+)(?:\.x)?$/

export function supportedMajor(value) {
    if (typeof value !== 'string') return null
    const match = SUPPORTED_VALUE.exec(value.trim())
    return match ? Number(match[1]) : null
}

function isComment(line) {
    return line.trim().startsWith('#')
}

// Decode the escapes a YAML double-quoted or TOML basic key can use to spell a
// guarded name, e.g. `"\u004eODE_VERSION"` or `node\u002dversion`. Used only to
// REJECT such keys: the supported grammar is literal-only, so an escaped
// spelling is unreadable to this guard even though YAML/TOML decode it.
function decodeKeyEscapes(text) {
    return text.replace(/\\(?:u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|x([0-9a-fA-F]{2}))/g, (_, ...hex) => {
        const code = Number.parseInt(hex.find(Boolean), 16)
        return code <= 0x10ffff ? String.fromCodePoint(code) : '?'
    })
}

// Scalar from a TOML assignment: a quoted literal only. Returns null for
// anything else (inline table, interpolation, bare token).
function tomlLiteral(raw) {
    const quoted = /^"([^"]*)"$|^'([^']*)'$/.exec(raw.trim())
    if (!quoted) return null
    return quoted[1] ?? quoted[2]
}

export function readNetlify(text) {
    const found = []
    const problems = []
    const lines = text.split(/\r?\n/)
    const consumed = new Set()
    let table = ''

    lines.forEach((line, index) => {
        const trimmed = line.trim()
        if (trimmed === '' || isComment(line)) return
        const header = /^\[([^\]]+)\]$/.exec(trimmed)
        if (header) {
            table = header[1].replace(/\s+/g, '')
            return
        }
        const assignment = /^\s*["']?NODE_VERSION["']?\s*=\s*(.+?)\s*$/.exec(line)
        if (!assignment) return
        consumed.add(index)
        const source = `netlify.toml ${table || '(no table)'} NODE_VERSION`
        const value = tomlLiteral(assignment[1])
        if (value === null) problems.push(`${source} uses an unsupported form: ${assignment[1]}`)
        else found.push({ source, table, value })
    })

    lines.forEach((line, index) => {
        if (consumed.has(index) || isComment(line)) return
        if (line.includes('\\') && decodeKeyEscapes(line).includes('NODE_VERSION')) {
            problems.push(`netlify.toml: NODE_VERSION is spelled with an escape this guard does not read: ${line.trim()}`)
        } else if (line.includes('NODE_VERSION')) {
            problems.push(`netlify.toml: NODE_VERSION appears in an unsupported position: ${line.trim()}`)
        }
    })

    if (problems.length === 0) {
        if (found.length === 0) problems.push('netlify.toml declares no NODE_VERSION')
        else if (!found.some(entry => entry.table === 'build.environment')) {
            problems.push('netlify.toml declares no NODE_VERSION under [build.environment]')
        }
    }

    return { found, problems }
}

// Scalar from a YAML `key: value` line: a quoted string (optional trailing
// comment) or a bare token truncated at a trailing comment.
function yamlScalar(raw) {
    const text = raw.trim()
    const quoted = /^"([^"]*)"|^'([^']*)'/.exec(text)
    if (quoted) return quoted[1] ?? quoted[2]
    return text.replace(/\s+#.*$/, '').trim()
}

export function readCi(text) {
    const found = []
    const problems = []
    const lines = text.split(/\r?\n/)
    const consumed = new Set()

    lines.forEach((line, index) => {
        if (isComment(line)) return
        const assignment = /^\s*(?:-\s*)?["']?node-version["']?\s*:\s*(.+?)\s*$/.exec(line)
        if (!assignment) return
        consumed.add(index)
        found.push({ source: 'ci.yml node-version', value: yamlScalar(assignment[1]) })
    })

    lines.forEach((line, index) => {
        if (consumed.has(index) || isComment(line)) return
        if (line.includes('\\') && decodeKeyEscapes(line).includes('node-version')) {
            problems.push(`ci.yml: node-version is spelled with an escape this guard does not read: ${line.trim()}`)
        } else if (line.includes('node-version')) {
            problems.push(`ci.yml: node-version appears in an unsupported position: ${line.trim()}`)
        }
    })

    if (found.length === 0 && problems.length === 0) problems.push('ci.yml declares no node-version')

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
