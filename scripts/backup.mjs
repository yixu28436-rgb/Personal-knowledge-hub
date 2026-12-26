#!/usr/bin/env node
/**
 * Personal Knowledge Hub — phase 1 logical backup helper.
 *
 * This is intentionally a small, dependency-free CLI (system `tar` is used for
 * the archive container). It takes a consistent SQLite snapshot with
 * VACUUM INTO while the Harness process may still be running, copies the
 * immutable objects and derived files, and writes a manifest + SHA-256 sidecar.
 * It never modifies or deletes source data. Restore remains a manual/phase 4
 * procedure; see docs/backup-restore.md.
 *
 * Usage:
 *   node scripts/backup.mjs
 *   node scripts/backup.mjs --out ~/pkh-backups/pkh-backup.tar.gz
 *   node scripts/backup.mjs --data-dir /path/to/knowledge-hub --out /tmp/x.tar.gz
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

function parseArgs(argv) {
  const args = { dataDir: undefined, out: undefined }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--data-dir') {
      args.dataDir = argv[i + 1]
      i += 1
    } else if (arg === '--out') {
      args.out = argv[i + 1]
      i += 1
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/backup.mjs [--data-dir <dir>] [--out <file.tar.gz>]')
      process.exit(0)
    } else {
      throw new Error(`unknown argument: ${arg}`)
    }
  }
  return args
}

function defaultDataDir() {
  const home = process.env.DSH_HOME && process.env.DSH_HOME.trim() !== ''
    ? resolve(process.env.DSH_HOME.trim().replace(/^~(?=$|[\\/])/, homedir()))
    : join(homedir(), '.dsh')
  return join(home, 'knowledge-hub')
}

function timestampForFile(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function countFiles(dir) {
  if (!existsSync(dir)) return 0
  let count = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name)
    if (entry.isDirectory()) count += countFiles(p)
    else if (entry.isFile()) count += 1
  }
  return count
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const dataDir = resolve(args.dataDir ?? defaultDataDir())
  const dbPath = join(dataDir, 'db', 'knowledge.sqlite')
  if (!existsSync(dbPath)) {
    throw new Error(`knowledge database not found: ${dbPath}`)
  }
  const stamp = timestampForFile()
  const out = resolve(args.out ?? join(dataDir, 'backups', `personal-knowledge-hub-${stamp}.tar.gz`))
  mkdirSync(dirname(out), { recursive: true, mode: 0o700 })
  const stage = mkdtempSync(join(tmpdir(), 'pkh-backup-'))
  try {
    // 1) Consistent SQLite snapshot. VACUUM INTO does not alter the source.
    const snapshotDir = join(stage, 'db')
    mkdirSync(snapshotDir, { recursive: true, mode: 0o700 })
    const snapshotPath = join(snapshotDir, 'knowledge.sqlite')
    const db = new DatabaseSync(dbPath)
    try {
      db.exec(`VACUUM INTO '${snapshotPath.replace(/'/g, "''")}'`)
      const userVersion = db.prepare('PRAGMA user_version').get()?.user_version ?? 0
      let migrationVersion = 0
      try {
        migrationVersion = Number(db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get()?.v ?? 0)
      } catch {
        migrationVersion = 0
      }
      let pluginVersion = ''
      try {
        pluginVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version ?? ''
      } catch {
        pluginVersion = ''
      }
      const manifest = {
        format: 'pkh-backup',
        formatVersion: 1,
        createdAt: new Date().toISOString(),
        pluginVersion,
        sourceDataDir: dataDir,
        schema: { version: migrationVersion, userVersion },
        counts: {
          documents: db.prepare('SELECT COUNT(*) AS n FROM documents').get().n,
          revisions: db.prepare('SELECT COUNT(*) AS n FROM document_revisions').get().n,
          auditEntries: db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n,
        },
        archive: basename(out),
      }
      // 2) Copy immutable originals and derived text. tmp/ and backups/ are not part of a backup.
      for (const name of ['objects', 'derived']) {
        const src = join(dataDir, name)
        if (existsSync(src)) {
          cpSync(src, join(stage, name), { recursive: true, dereference: false, preserveTimestamps: true })
        }
      }
      manifest.counts.objectFiles = countFiles(join(stage, 'objects'))
      manifest.counts.derivedFiles = countFiles(join(stage, 'derived'))
      writeFileSync(join(stage, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 })
      // 3) tar.gz. `tar` is present in the target runtime; fail clearly when it is not.
      const tar = spawnSync('tar', ['-czf', out, '-C', stage, '.'], { stdio: 'inherit' })
      if (tar.error) throw new Error(`tar is required for backup: ${tar.error.message}`)
      if (tar.status !== 0) throw new Error(`tar failed with exit code ${tar.status}`)
      // 4) Sidecar checksum, computed only after the archive exists.
      const digest = sha256File(out)
      writeFileSync(`${out}.sha256`, `${digest}  ${basename(out)}\n`, { mode: 0o600 })
      console.log(JSON.stringify({ ok: true, backup: out, sha256: digest, bytes: statSync(out).size, manifest }, null, 2))
    } finally {
      db.close()
    }
  } catch (error) {
    try {
      if (existsSync(out)) rmSync(out, { force: true })
      if (existsSync(`${out}.sha256`)) rmSync(`${out}.sha256`, { force: true })
    } catch {
      // Preserve the original failure; cleanup is best effort.
    }
    throw error
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

try {
  main()
} catch (error) {
  console.error(`backup failed: ${error?.message ?? String(error)}`)
  process.exitCode = 1
}
