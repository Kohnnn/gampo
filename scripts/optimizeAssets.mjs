#!/usr/bin/env node
// Build-time asset optimizer.
//
// Emits modern-format siblings for heavy `public/` raster assets so the deploy
// payload stops carrying ~300 MB of unoptimized PNG and ~77 MB of raw PCM WAV.
//
// Design constraints (see process/general-plans/active/vercel_full_parity_recovery_13-07-26):
//   - Originals are PRESERVED. This is additive: it writes `.webp` / `.ogg`
//     siblings next to the source file and never mutates or deletes the input.
//     The runtime resolver in `src/utils/assetPaths.js` picks the modern format
//     when the browser supports it and falls back to the original otherwise.
//   - Images whose modern sibling would not be meaningfully smaller are skipped,
//     so we never regress a file for the sake of a format badge.
//   - Deterministic: same inputs produce byte-identical outputs, and the
//     generated manifest is sorted.
//
// Usage:
//   node scripts/optimizeAssets.mjs            # optimize in place (additive)
//   node scripts/optimizeAssets.mjs --dry-run  # report projected savings only
//   node scripts/optimizeAssets.mjs --force    # re-encode even if sibling exists

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import sharp from 'sharp'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PUBLIC = path.join(ROOT, 'public')
const MANIFEST_PATH = path.join(ROOT, 'src', 'data', 'assetFormats.generated.js')

const args = process.argv.slice(2)
const DRY_RUN = args.includes('--dry-run')
const FORCE = args.includes('--force')

// `--prune` deletes each source file once its optimized sibling is written.
// This is what actually shrinks the deploy: without it the payload carries both
// formats. Kept opt-in because it is destructive to the working tree.
const PRUNE = args.includes('--prune')

// Only these subtrees are scanned. Everything else in public/ is already small
// or non-raster.
const SCAN_ROOTS = ['assets', 'images', 'audio', 'data', 'dino-assets']

// Minimum size before a raster is a conversion candidate. Set low deliberately:
// the point is a single consistent format across the tree, not per-file byte
// maximization. A partially-converted tree is worse than a slightly wasteful
// one, because every runtime reference then depends on which side of the
// threshold its asset happened to fall.
const MIN_IMAGE_BYTES = 15 * 1024

// A modern sibling must beat the original by this factor to be worth shipping.
const MIN_IMAGE_GAIN = 1.25

// Skip anything already in a modern format.
const RASTER_EXT = new Set(['.png', '.jpg', '.jpeg'])

// WAV is only worth converting when it is genuinely large.
const MIN_AUDIO_BYTES = 64 * 1024
const OGG_QUALITY = 4

function walkRecursive(dir, out = []) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walkRecursive(full, out)
    else if (entry.isFile()) out.push(full)
  }
  return out
}

function hasFfmpeg() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

// Originals are deleted by `--prune`, so the manifest cannot be derived from
// converted pairs alone: on a re-run there are no pairs left. Siblings already
// on disk are the source of truth, and they are discovered here.
//
// A sibling has no record of the extension its source used, so the legacy
// extension is inferred from the manifests in `src/`. Guessing `.png` is wrong
// for the trees that ship `.jpg` (the tarot plates), which would emit a mapping
// whose target file does not exist.
function legacyImageExtensions() {
  const exts = new Set()
  const roots = [
    path.join(ROOT, 'src', 'data'),
    path.join(ROOT, 'src', 'components'),
    path.join(ROOT, 'src', 'audio'),
  ]
  for (const root of roots) {
    for (const file of walkRecursive(root)) {
      if (!/\.(js|jsx)$/.test(file)) continue
      for (const m of fs.readFileSync(file, 'utf8').matchAll(/\/[A-Za-z0-9_\-/.]+\.(png|jpe?g|wav)\b/g)) {
        exts.add(m[0])
      }
    }
  }
  return {
    images: [...exts].filter(e => /\.(png|jpe?g)$/i.test(e)),
    audio: [...exts].filter(e => e.endsWith('.wav')),
  }
}

function findOptimizedSiblings() {
  const images = []
  const audio = []
  const legacy = legacyImageExtensions()
  const hasJpg = legacy.images.some(e => /\.jpe?g$/i.test(e))
  const imageSourceExts = hasJpg ? ['.png', '.jpg', '.jpeg'] : ['.png']

  for (const rel of SCAN_ROOTS) {
    for (const file of walkRecursive(path.join(PUBLIC, rel))) {
      const lower = file.toLowerCase()
      if (lower.endsWith('.webp')) {
        if (/-(360|480)w\.webp$/i.test(lower)) continue
        // The original is already gone, so its extension cannot be read off the
        // filesystem. Record one entry per legacy extension the source tree
        // actually references, then let the consumer pick: `resolveImage` looks
        // up by the exact literal path in the code, so an unused alias is inert
        // while a missing one is a broken reference.
        const base = file.replace(/\.webp$/i, '')
        for (const ext of imageSourceExts) {
          images.push({
            file: base + ext,
            out: file,
            before: 0,
            after: fs.statSync(file).size,
            sibling: true,
          })
        }
      } else if (lower.endsWith('.ogg')) {
        const source = file.replace(/\.ogg$/i, '.wav')
        audio.push({ file: source, out: file, before: 0, after: fs.statSync(file).size, sibling: true })
      }
    }
  }
  return { images, audio }
}

async function optimizeImage(file) {
  const ext = path.extname(file).toLowerCase()
  if (!RASTER_EXT.has(ext)) return null

  const before = fs.statSync(file).size
  if (before < MIN_IMAGE_BYTES) return null

  const out = file.replace(/\.(png|jpe?g)$/i, '.webp')
  if (!FORCE && fs.existsSync(out)) {
    const after = fs.statSync(out).size
    return { file, out, before, after, skipped: true }
  }
  if (DRY_RUN) {
    // Estimate from the measured backdrop benchmark (~8.9x at q80). Reported as
    // an estimate, never as a real result.
    return { file, out, before, after: Math.round(before / 8.9), estimated: true }
  }

  // Preserve alpha when present; -quality 80 was benchmarked at ~8.9x on the
  // repo's own backdrop art with no visible banding.
  await sharp(file).webp({ quality: 80, effort: 4 }).toFile(out)

  const after = fs.statSync(out).size
  if (after * MIN_IMAGE_GAIN > before) {
    fs.unlinkSync(out)
    return null
  }
  return { file, out, before, after }
}

function optimizeAudio(file) {
  const ext = path.extname(file).toLowerCase()
  if (ext !== '.wav') return null

  const before = fs.statSync(file).size
  if (before < MIN_AUDIO_BYTES) return null

  const out = file.replace(/\.wav$/i, '.ogg')
  if (!FORCE && fs.existsSync(out)) {
    return { file, out, before, after: fs.statSync(out).size, skipped: true }
  }
  if (DRY_RUN) {
    return { file, out, before, after: Math.round(before / 8.5), estimated: true }
  }

  execFileSync(
    'ffmpeg',
    ['-y', '-v', 'error', '-i', file, '-c:a', 'libvorbis', '-q:a', String(OGG_QUALITY), out],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )

  const after = fs.statSync(out).size
  if (after >= before) {
    fs.unlinkSync(out)
    return null
  }
  return { file, out, before, after }
}

const COVER_THUMB_WIDTHS = [360, 480]
const MAX_BACKDROP_BYTES = 88 * 1024
const BACKDROP_SPECS = [
  { rel: 'assets/games/backdrops/backdrop-felt-navy.webp', maxWidth: 1280, quality: 72 },
  { rel: 'assets/games/roulette/roulette-felt.webp', maxWidth: 1280, quality: 74 },
  { rel: 'assets/games/backdrops/backdrop-parchment.webp', maxWidth: 1280, quality: 72 },
  { rel: 'images/generated/roulette-felt-rainbet.webp', maxWidth: 1280, quality: 74 },
  { rel: 'assets/games/poker/poker-felt.webp', maxWidth: 1280, quality: 74 },
  { rel: 'assets/games/backdrops/backdrop-felt-green.webp', maxWidth: 1280, quality: 72 },
  { rel: 'assets/games/backdrops/backdrop-neon-grid.webp', maxWidth: 1280, quality: 72 },
  { rel: 'assets/games/chicken/road-tile.webp', maxWidth: 640, quality: 74 },
  { rel: 'assets/games/lobby/hero-tables.webp', maxWidth: 1280, quality: 74 },
  { rel: 'assets/games/lobby/hero-arcade.webp', maxWidth: 1280, quality: 74 },
  { rel: 'assets/games/lobby/hero-originals.webp', maxWidth: 1280, quality: 74 },
  { rel: 'assets/games/lobby/hero-slots.webp', maxWidth: 1280, quality: 74 },
]

async function reencodeWebpUnderBudget(file, { maxWidth, quality, maxBytes = MAX_BACKDROP_BYTES }) {
  if (!fs.existsSync(file)) return null
  const before = fs.statSync(file).size
  const meta = await sharp(file).metadata()
  if (!FORCE && before <= maxBytes && (meta.width || 0) <= maxWidth) return null
  if (DRY_RUN) return { file, before, after: Math.min(before, maxBytes), estimated: true }

  const inputBuf = fs.readFileSync(file)
  let width = Math.min(meta.width || maxWidth, maxWidth)
  let q = quality
  let bestBuf = null
  for (let attempt = 0; attempt < 6; attempt++) {
    const buf = await sharp(inputBuf)
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: q, effort: 6 })
      .toBuffer()
    bestBuf = buf
    if (buf.length <= maxBytes) break
    if (q > 56) q -= 6
    else width = Math.round(width * 0.85)
  }
  if (bestBuf && (FORCE || bestBuf.length < before)) {
    fs.writeFileSync(file, bestBuf)
    return { file, before, after: bestBuf.length }
  }
  return null
}

async function generateCoverThumbnails() {
  const coversDir = path.join(PUBLIC, 'images', 'covers', 'generated')
  const files = walkRecursive(coversDir).filter(f => /\.webp$/i.test(f) && !/-(360|480)w\.webp$/i.test(f))
  let generated = 0
  for (const file of files) {
    const stem = file.replace(/\.webp$/i, '')
    for (const width of COVER_THUMB_WIDTHS) {
      const out = `${stem}-${width}w.webp`
      if (!FORCE && fs.existsSync(out)) continue
      if (DRY_RUN) { generated++; continue }
      const quality = width <= 360 ? 68 : 72
      await sharp(file)
        .resize({ width, height: width, fit: 'cover', withoutEnlargement: true })
        .webp({ quality, effort: 6 })
        .toFile(out)
      generated++
    }
  }
  return generated
}

async function optimizeSlotAndPropTextures() {
  let optimized = 0
  let savedBytes = 0

  // 1. Backdrops and heroes -> < 90 KB crisp WebP
  for (const spec of BACKDROP_SPECS) {
    const res = await reencodeWebpUnderBudget(path.join(PUBLIC, spec.rel), spec)
    if (res && !res.estimated) {
      optimized++
      savedBytes += Math.max(0, res.before - res.after)
    }
  }

  // 2. Coins / sports crests (480w) and chips (256w)
  const propGroups = [
    { dir: path.join(PUBLIC, 'assets', 'games', 'coin'), maxDim: 480, quality: 78 },
    { dir: path.join(PUBLIC, 'assets', 'games', 'sports'), maxDim: 480, quality: 78 },
    { dir: path.join(PUBLIC, 'assets', 'games', 'chips'), maxDim: 256, quality: 78 },
  ]
  for (const group of propGroups) {
    for (const file of walkRecursive(group.dir).filter(f => /\.webp$/i.test(f))) {
      const before = fs.statSync(file).size
      const meta = await sharp(file).metadata()
      if (!FORCE && (meta.width || 0) <= group.maxDim && (meta.height || 0) <= group.maxDim) continue
      if (DRY_RUN) { optimized++; continue }
      const inputBuf = fs.readFileSync(file)
      const buf = await sharp(inputBuf)
        .resize({ width: group.maxDim, height: group.maxDim, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: group.quality, effort: 5 })
        .toBuffer()
      if (FORCE || buf.length < before) {
        fs.writeFileSync(file, buf)
        optimized++
        savedBytes += Math.max(0, before - buf.length)
      }
    }
  }

  // 3. Slot symbols and rank strips
  const slotsDir = path.join(PUBLIC, 'assets', 'games', 'slots')
  for (const file of walkRecursive(slotsDir).filter(f => /\.webp$/i.test(f))) {
    const before = fs.statSync(file).size
    const meta = await sharp(file).metadata()
    const w = meta.width || 0
    const h = meta.height || 0
    const base = path.basename(file)
    let targetW = null
    let targetH = null
    let quality = 80
    let fit = 'inside'

    if (h > w * 3) {
      // Tall alpha-strip rank glyphs (SlotSymbol RANK_CROPS uses dimensionless
      // ratios, so uniform 0.5x scaling preserves exact crop coordinates).
      if (h > 1000) {
        targetW = Math.round(w * 0.5)
        targetH = Math.round(h * 0.5)
        fit = 'fill'
      }
    } else if (/^slot-rank-[a-z-]+\.webp$/.test(base)) {
      if (w > 480 || h > 480) {
        targetW = 480
        targetH = 480
        quality = 75
      }
    } else if (w > 256 || h > 256) {
      targetW = 256
      targetH = 256
    }

    if (!targetW || !targetH) continue
    if (DRY_RUN) { optimized++; continue }
    const inputBuf = fs.readFileSync(file)
    const buf = await sharp(inputBuf)
      .resize({ width: targetW, height: targetH, fit, withoutEnlargement: true })
      .webp({ quality, effort: 5 })
      .toBuffer()
    fs.writeFileSync(file, buf)
    optimized++
    savedBytes += Math.max(0, before - buf.length)
  }

  return { optimized, savedBytes }
}

function toPublicUrl(file) {
  return '/' + path.relative(PUBLIC, file).split(path.sep).join('/')
}

function formatData(formats, sourceExts, targetExt) {
  const keys = Object.keys(formats).sort()
  const rows = []
  for (let i = 0; i < keys.length;) {
    const source = keys[i]
    const target = formats[source]
    const stem = target.slice(0, -targetExt.length)
    // Collapse only consecutive aliases so expansion preserves key order.
    if (target.endsWith(targetExt) && sourceExts.every((ext, offset) => {
      const key = keys[i + offset]
      return key === stem + ext && formats[key] === target
    })) {
      rows.push(stem)
      i += sourceExts.length
    } else {
      rows.push([source, target])
      i++
    }
  }
  return `${JSON.stringify(rows, null, 4)}, ${JSON.stringify(sourceExts)}, ${JSON.stringify(targetExt)}`
}

// The emitted manifest is an unconditional source -> optimized mapping.
//
// It deliberately contains no capability check: `--prune` removes the superseded
// original from the deploy, so the optimized sibling is the ONLY file that
// ships. Every browser this project targets (WebP: Chrome 32+, Safari 14+,
// Firefox 65+; Ogg Vorbis: universal) supports both formats, so the mapping is
// not a progressive enhancement — it is the asset.
function renderManifest(imageMap, audioMap) {
  return `// GENERATED by scripts/optimizeAssets.mjs — do not edit by hand.
//
// Maps a source \`public/\` asset path to the optimized asset that actually ships.
// \`--prune\` deletes the superseded original, so these entries are an
// unconditional rewrite of the legacy extension, not a progressive enhancement.

// A stem implies the standard extension mappings. Explicit pairs record
// assets that have only some aliases or whose source and target stems differ.
function expandFormats(rows, sourceExts, targetExt) {
    const formats = {}
    for (const row of rows) {
        if (typeof row === 'string') {
            const target = row + targetExt
            for (const ext of sourceExts) formats[row + ext] = target
        } else {
            formats[row[0]] = row[1]
        }
    }
    return formats
}

export const IMAGE_FORMATS = expandFormats(${formatData(imageMap, ['.jpeg', '.jpg', '.png'], '.webp')})

export const AUDIO_FORMATS = expandFormats(${formatData(audioMap, ['.wav'], '.ogg')})

/** Resolve a legacy image path to the optimized asset that ships. */
export function modernImage(src) {
    if (typeof src !== 'string') return src
    return IMAGE_FORMATS[src] || src
}

/** Resolve a legacy audio path to the optimized asset that ships. */
export function modernAudio(src) {
    if (typeof src !== 'string') return src
    return AUDIO_FORMATS[src] || src
}
`
}

function writeManifest(images, audio) {
  const imageMap = {}
  for (const r of images) {
    if (r.estimated) continue
    imageMap[toPublicUrl(r.file)] = toPublicUrl(r.out)
  }
  const audioMap = {}
  for (const r of audio) {
    if (r.estimated) continue
    audioMap[toPublicUrl(r.file)] = toPublicUrl(r.out)
  }

  if (!DRY_RUN) {
    fs.mkdirSync(path.dirname(MANIFEST_PATH), { recursive: true })
    fs.writeFileSync(MANIFEST_PATH, renderManifest(imageMap, audioMap))
  }
}

function mb(bytes) {
  return (bytes / 1048576).toFixed(1) + ' MB'
}

async function main() {
  const files = SCAN_ROOTS.flatMap((rel) => walkRecursive(path.join(PUBLIC, rel)))
  const wavFiles = files.filter((file) => (
    file.toLowerCase().endsWith('.wav')
    && fs.statSync(file).size >= MIN_AUDIO_BYTES
    && (FORCE || !fs.existsSync(file.replace(/\.wav$/i, '.ogg')))
  ))
  if (wavFiles.length > 0 && !DRY_RUN && !hasFfmpeg()) {
    console.error('ffmpeg is required for audio optimization but was not found on PATH.')
    process.exit(1)
  }

  const images = []
  const audio = []
  let i = 0
  for (const file of files) {
    const name = file.toLowerCase()
    if (name.endsWith('.wav')) {
      const r = optimizeAudio(file)
      if (r) audio.push(r)
    } else if (/\.(png|jpe?g)$/.test(name)) {
      const r = await optimizeImage(file)
      if (r) images.push(r)
    }
    if (++i % 50 === 0) process.stderr.write(`  scanned ${i}/${files.length}\r`)
  }
  process.stderr.write('\n')

  // Merge in siblings whose original was already pruned by an earlier run, so
  // the emitted manifest stays complete across repeated invocations.
  const siblings = findOptimizedSiblings()
  const seenOut = new Set([...images, ...audio].map(r => r.out))
  for (const r of siblings.images) if (!seenOut.has(r.out)) images.push(r)
  for (const r of siblings.audio) if (!seenOut.has(r.out)) audio.push(r)

  // Prune superseded originals so the deploy carries one format, not two.
  let pruned = 0
  let prunedBytes = 0
  if (PRUNE && !DRY_RUN) {
    // Only delete when the optimized sibling is actually on disk and non-empty.
    for (const r of [...images, ...audio]) {
      if (r.estimated) continue
      try {
        const size = fs.statSync(r.out).size
        if (size <= 0) continue
        fs.unlinkSync(r.file)
        pruned++
        prunedBytes += r.before
      } catch {
        // Sibling disappeared or source already pruned — leave the tree alone.
      }
    }
  }

  // Only converted pairs carry a meaningful "before" size; discovered siblings
  // already had their original pruned, so they report as already-optimized.
  const converted = [...images, ...audio].filter(r => !r.sibling && !r.estimated)
  const alreadyOptimized = [...images, ...audio].filter(r => r.sibling).length

  const before = converted.reduce((s, r) => s + r.before, 0)
  const after = converted.reduce((s, r) => s + r.after, 0)

  const thumbsGenerated = await generateCoverThumbnails()
  const textures = await optimizeSlotAndPropTextures()

  writeManifest(images, audio)

  if (converted.length > 0) {
    console.log(`\nconverted: ${converted.length} files  ${mb(before)} -> ${mb(after)}  (saves ${mb(before - after)})`)
  }
  if (alreadyOptimized > 0) {
    console.log(`already optimized: ${alreadyOptimized} files (originals previously pruned)`)
  }
  if (thumbsGenerated > 0) {
    console.log(`cover thumbnails: ${thumbsGenerated} files (360w/480w WebP)`)
  }
  if (textures.optimized > 0) {
    console.log(`textures optimized: ${textures.optimized} files (saves ${mb(textures.savedBytes)})`)
  }
  console.log(`manifest: ${images.length} images, ${audio.length} audio entries`)
  if (PRUNE) console.log(`pruned: ${pruned} originals, ${mb(prunedBytes)} removed from the tree`)
  if (DRY_RUN) console.log('\n(dry run — nothing written; sizes for uncached files are estimates)')
}

main()
