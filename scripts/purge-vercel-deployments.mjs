#!/usr/bin/env node
/**
 * Purge stale Vercel preview/old deployments to reclaim Vercel 10GB storage quota.
 * Usage:
 *   VERCEL_TOKEN=<your_token> node scripts/purge-vercel-deployments.mjs --project gampo --keep 3
 *   VERCEL_TOKEN=<your_token> node scripts/purge-vercel-deployments.mjs --project vnibb --keep 3
 *   Add --dry-run to preview without deleting.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

function readCliToken() {
  if (process.env.VERCEL_TOKEN) return process.env.VERCEL_TOKEN.trim()
  const candidates = [
    path.join(os.homedir(), '.local/share/com.vercel.cli/auth.json'),
    path.join(os.homedir(), '.vercel/auth.json'),
  ]
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
        if (parsed?.token) return String(parsed.token).trim()
      } catch {
        // ignore unreadable auth file
      }
    }
  }
  return ''
}

const args = process.argv.slice(2)
const getArg = (flag, fallback) => {
  const idx = args.indexOf(flag)
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback
}
const project = getArg('--project', 'gampo')
const keep = Math.max(1, Number(getArg('--keep', '3')) || 3)
const teamId = getArg('--team', process.env.VERCEL_TEAM_ID || '')
const dryRun = args.includes('--dry-run')

const token = readCliToken()
if (!token) {
  console.error(
    'No VERCEL_TOKEN found. Run `npx vercel login` or pass VERCEL_TOKEN=<token> node scripts/purge-vercel-deployments.mjs --project gampo --keep 3',
  )
  process.exit(1)
}

const headers = { Authorization: `Bearer ${token}` }
const teamQuery = teamId ? `&teamId=${encodeURIComponent(teamId)}` : ''

async function listAllDeployments() {
  const all = []
  let until = undefined
  for (let page = 0; page < 20; page++) {
    const url = `https://api.vercel.com/v6/deployments?projectId=${encodeURIComponent(project)}&limit=100${teamQuery}${until ? `&until=${until}` : ''}`
    const res = await fetch(url, { headers })
    if (!res.ok) {
      throw new Error(`Vercel list failed (${res.status}): ${await res.text()}`)
    }
    const data = await res.json()
    const batch = Array.isArray(data.deployments) ? data.deployments : []
    all.push(...batch)
    if (!data.pagination?.next || batch.length < 100) break
    until = data.pagination.next
  }
  return all
}

async function main() {
  const deployments = await listAllDeployments()
  console.log(`[${project}] Found ${deployments.length} total deployment(s).`)

  const prod = deployments.filter((d) => d.target === 'production')
  const preview = deployments.filter((d) => d.target !== 'production')
  const keepIds = new Set(prod.slice(0, keep).map((d) => d.uid))

  const toDelete = [...preview, ...prod.slice(keep)].filter((d) => !keepIds.has(d.uid))
  console.log(
    `[${project}] Keeping latest ${keepIds.size} production deployment(s); ${toDelete.length} stale/preview deployment(s) eligible for deletion.`,
  )

  let deleted = 0
  let failed = 0
  for (const dep of toDelete) {
    if (dryRun) {
      console.log(`[dry-run] would delete ${dep.uid} (${dep.target || 'preview'}, ${dep.state}, ${new Date(dep.created).toISOString()})`)
      continue
    }
    const delUrl = `https://api.vercel.com/v13/deployments/${encodeURIComponent(dep.uid)}${teamId ? `?teamId=${encodeURIComponent(teamId)}` : ''}`
    const res = await fetch(delUrl, { method: 'DELETE', headers })
    if (res.ok) {
      deleted++
    } else {
      failed++
      console.warn(`Failed deleting ${dep.uid}: ${res.status}`)
    }
  }
  console.log(`[${project}] Done. Deleted=${deleted}, Failed=${failed}${dryRun ? ' (dry-run)' : ''}.`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
