import { DatabaseSync, backup } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FORMULA_VERSION, statistics, themeRank } from './domain.mjs';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA = process.env.STOCK_DATA_DIR || path.join(ROOT, 'data');
export function openDatabase(dir = DATA) {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'stock.sqlite'));
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=10000; PRAGMA foreign_keys=ON;');
  db.exec(`CREATE TABLE IF NOT EXISTS migrations(version INTEGER PRIMARY KEY,applied_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS snapshots(date TEXT PRIMARY KEY,meta TEXT NOT NULL,stats TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS quotes(date TEXT NOT NULL,code TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(date,code));
 CREATE INDEX IF NOT EXISTS quotes_code_date ON quotes(code,date);
 CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS calendar(date TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,status TEXT NOT NULL,started TEXT NOT NULL,finished TEXT,progress TEXT NOT NULL,cancel INTEGER NOT NULL DEFAULT 0);
 CREATE UNIQUE INDEX IF NOT EXISTS one_running_job ON jobs(status) WHERE status='running';
 CREATE TABLE IF NOT EXISTS histories(code TEXT PRIMARY KEY,updated TEXT NOT NULL,payload TEXT NOT NULL);
 INSERT OR IGNORE INTO migrations VALUES(1,datetime('now'));`);
  return db;
}
export function getSettings(db) {
  return {
    auto: true,
    time: '18:00',
    ...Object.fromEntries(
      db
        .prepare('SELECT * FROM settings')
        .all()
        .map((r) => [r.key, JSON.parse(r.value)]),
    ),
  };
}
export function setSettings(db, settings) {
  const s = db.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)');
  for (const [k, v] of Object.entries(settings)) s.run(k, JSON.stringify(v));
  return getSettings(db);
}
export function rowsOn(db, date) {
  return db
    .prepare('SELECT payload FROM quotes WHERE date=? ORDER BY code')
    .all(date)
    .map((r) => JSON.parse(r.payload));
}
export function metaOn(db, date) {
  const row = db.prepare('SELECT * FROM snapshots WHERE date=?').get(date);
  return row ? { date, ...JSON.parse(row.meta), stats: JSON.parse(row.stats) } : null;
}
export function snapshot(db, date) {
  const meta = metaOn(db, date);
  if (!meta) return null;
  const rows = rowsOn(db, date);
  return { ...meta, rows, themes: themeRank(rows) };
}
export function saveSnapshot(db, date, rows, meta) {
  const stats = statistics(rows, meta.full);
  if (!meta.full && meta.poolAvailability) {
    if (!meta.poolAvailability[0]) stats.up = null;
    if (!meta.poolAvailability[1]) stats.broken = null;
    if (!meta.poolAvailability[2]) stats.down = null;
    if (stats.up === null || stats.broken === null) stats.seal = null;
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM quotes WHERE date=?').run(date);
    const insert = db.prepare('INSERT INTO quotes VALUES(?,?,?)');
    for (const r of rows) insert.run(date, r.code, JSON.stringify(r));
    db.prepare('INSERT OR REPLACE INTO snapshots VALUES(?,?,?)').run(
      date,
      JSON.stringify({ ...meta, formulaVersion: FORMULA_VERSION }),
      JSON.stringify(stats),
    );
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
export const dates = (db) =>
  db
    .prepare('SELECT date FROM snapshots ORDER BY date DESC')
    .all()
    .map((r) => r.date);
export function previousDays(db, date, count = 2) {
  return db
    .prepare('SELECT date FROM calendar WHERE date<? ORDER BY date DESC LIMIT ?')
    .all(date, count)
    .map((r) => r.date);
}
export async function backupDatabase(db) {
  const dir = path.join(DATA, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const name = 'stock-' + new Date().toISOString().replace(/[:.]/g, '-') + '.sqlite';
  await backup(db, path.join(dir, name));
  return name;
}
export function recoverJobs(db) {
  db.prepare(
    "UPDATE jobs SET status='interrupted',finished=? WHERE status='running' AND started<?",
  ).run(new Date().toISOString(), new Date(Date.now() - 45 * 60000).toISOString());
}
export function listJobs(db) {
  return db
    .prepare('SELECT * FROM jobs ORDER BY started DESC LIMIT 20')
    .all()
    .map((r) => ({ ...r, progress: JSON.parse(r.progress) }));
}
