/**
 * SQLite database initialization and query layer for the Healer server.
 * Uses sql.js (pure JavaScript SQLite) for portability.
 *
 * Manages:
 * - Database connection and schema initialization
 * - Snapshot storage and retrieval
 * - Locator record CRUD operations
 * - Failure event logging
 */

import initSqlJs, { Database as SqlJsDatabase } from "sql.js";
import * as fs from "fs";
import { logger } from "../lib/logger.js";

let SQL: Awaited<ReturnType<typeof initSqlJs>> | null = null;

export interface DatabaseConfig {
  path: string;
}

/**
 * Initialize SQLite database with schema.
 */
export async function initializeDatabase(
  config: DatabaseConfig
): Promise<SqlJsDatabase> {
  // Initialize sql.js if not already done
  if (!SQL) {
    SQL = await initSqlJs();
  }

  let db: SqlJsDatabase;

  // Try to load existing database from file
  if (fs.existsSync(config.path)) {
    const fileBuffer = fs.readFileSync(config.path);
    db = new SQL.Database(fileBuffer);
    logger.debug("Loaded existing database", { path: config.path });
  } else {
    // Create new database
    db = new SQL.Database();
    logger.debug("Created new database", { path: config.path });
  }

  // Create tables if they don't exist
  db.run(`
    CREATE TABLE IF NOT EXISTS snapshots (
      id TEXT PRIMARY KEY,
      page_key TEXT NOT NULL UNIQUE,
      snapshot_json TEXT NOT NULL,
      metadata_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS locators (
      id TEXT PRIMARY KEY,
      page_key TEXT NOT NULL,
      element_name TEXT NOT NULL,
      strategy TEXT NOT NULL,
      value TEXT NOT NULL,
      description TEXT,
      context_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      update_reason TEXT,
      confidence_score REAL,
      UNIQUE(page_key, element_name),
      FOREIGN KEY(page_key) REFERENCES snapshots(page_key)
    );

    CREATE TABLE IF NOT EXISTS locator_history (
      id TEXT PRIMARY KEY,
      locator_id TEXT NOT NULL,
      page_key TEXT NOT NULL,
      element_name TEXT NOT NULL,
      strategy TEXT NOT NULL,
      value TEXT NOT NULL,
      reason TEXT NOT NULL,
      confidence_score REAL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(locator_id) REFERENCES locators(id)
    );

    CREATE TABLE IF NOT EXISTS test_failures (
      id TEXT PRIMARY KEY,
      page_key TEXT NOT NULL,
      element_name TEXT NOT NULL,
      locator_id TEXT,
      error_message TEXT NOT NULL,
      context_json TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY(page_key) REFERENCES snapshots(page_key),
      FOREIGN KEY(locator_id) REFERENCES locators(id)
    );

    CREATE INDEX IF NOT EXISTS idx_locators_page_key ON locators(page_key);
    CREATE INDEX IF NOT EXISTS idx_locators_element_name ON locators(element_name);
    CREATE INDEX IF NOT EXISTS idx_locator_history_locator_id ON locator_history(locator_id);
    CREATE INDEX IF NOT EXISTS idx_test_failures_page_key ON test_failures(page_key);
    CREATE INDEX IF NOT EXISTS idx_test_failures_element_name ON test_failures(element_name);
  `);

  logger.info("Database initialized", { path: config.path });
  return db;
}

/**
 * Save database to file.
 */
export function saveDatabase(db: SqlJsDatabase, path: string): void {
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(path, buffer);
  logger.debug("Database saved", { path });
}

/**
 * Close database connection and save.
 */
export function closeDatabase(db: SqlJsDatabase, path: string): void {
  saveDatabase(db, path);
  db.close();
  logger.info("Database closed and saved", { path });
}

/**
 * Check if database is healthy.
 */
export function healthCheck(db: SqlJsDatabase): boolean {
  try {
    const result = db.exec("SELECT 1");
    return result.length > 0;
  } catch (error) {
    logger.error("Database health check failed", error);
    return false;
  }
}

/**
 * Get database statistics.
 */
export function getStats(db: SqlJsDatabase): {
  snapshots: number;
  locators: number;
  failures: number;
} {
  const snapshots = db.exec("SELECT COUNT(*) as count FROM snapshots")[0]
    ?.values[0][0] as number;
  const locators = db.exec("SELECT COUNT(*) as count FROM locators")[0]
    ?.values[0][0] as number;
  const failures = db.exec("SELECT COUNT(*) as count FROM test_failures")[0]
    ?.values[0][0] as number;

  return {
    snapshots: snapshots || 0,
    locators: locators || 0,
    failures: failures || 0,
  };
}
