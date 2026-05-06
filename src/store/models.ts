/**
 * Data models and repository layer for snapshots and locators.
 * Uses sql.js for portability.
 *
 * Provides high-level operations:
 * - Snapshot CRUD
 * - Locator CRUD with history tracking
 * - Failure event logging
 */

import { Database as SqlJsDatabase } from "sql.js";
import { randomUUID } from "crypto";
import {
  NormalizedSnapshot,
  LocatorRecord,
  LocatorHistoryEntry,
  TestFailureContext,
} from "../mcp/schema.js";
import { logger } from "../lib/logger.js";

/**
 * Snapshot repository.
 */
export class SnapshotRepository {
  constructor(private db: SqlJsDatabase) {}

  /**
   * Store or update a snapshot.
   */
  upsert(snapshot: NormalizedSnapshot): void {
    const id = randomUUID();
    const now = new Date().toISOString();

    const existing = this.db.exec(
      "SELECT id FROM snapshots WHERE page_key = ?",
      [snapshot.pageKey]
    );

    if (existing.length > 0 && existing[0].values.length > 0) {
      this.db.run(
        `UPDATE snapshots 
         SET snapshot_json = ?, metadata_json = ?, updated_at = ? 
         WHERE page_key = ?`,
        [
          JSON.stringify(snapshot),
          JSON.stringify(snapshot.metadata || null),
          now,
          snapshot.pageKey,
        ]
      );
      logger.debug("Snapshot updated", { pageKey: snapshot.pageKey });
    } else {
      this.db.run(
        `INSERT INTO snapshots (id, page_key, snapshot_json, metadata_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          id,
          snapshot.pageKey,
          JSON.stringify(snapshot),
          JSON.stringify(snapshot.metadata || null),
          now,
          now,
        ]
      );
      logger.debug("Snapshot created", { pageKey: snapshot.pageKey });
    }
  }

  /**
   * Get a snapshot by page key.
   */
  getByPageKey(pageKey: string): NormalizedSnapshot | null {
    const result = this.db.exec(
      "SELECT snapshot_json FROM snapshots WHERE page_key = ?",
      [pageKey]
    );

    if (result.length === 0 || result[0].values.length === 0) {
      return null;
    }

    const snapshotJson = result[0].values[0][0] as string;
    return JSON.parse(snapshotJson) as NormalizedSnapshot;
  }

  /**
   * Get all page keys.
   */
  getAllPageKeys(): string[] {
    const result = this.db.exec(
      "SELECT page_key FROM snapshots ORDER BY updated_at DESC"
    );

    if (result.length === 0) return [];

    return result[0].values.map((row) => row[0] as string);
  }

  /**
   * Delete a snapshot by page key.
   */
  delete(pageKey: string): void {
    this.db.run("DELETE FROM snapshots WHERE page_key = ?", [pageKey]);
    logger.debug("Snapshot deleted", { pageKey });
  }
}

/**
 * Locator repository.
 */
export class LocatorRepository {
  constructor(private db: SqlJsDatabase) {}

  /**
   * Store or update a locator.
   */
  upsert(locator: LocatorRecord): void {
    const existing = this.db.exec(
      "SELECT id FROM locators WHERE page_key = ? AND element_name = ?",
      [locator.pageKey, locator.elementName]
    );

    const existingId =
      existing.length > 0 && existing[0].values.length > 0
        ? (existing[0].values[0][0] as string)
        : null;

    if (existingId) {
      this.db.run(
        `UPDATE locators 
         SET strategy = ?, value = ?, description = ?, context_json = ?, 
             updated_at = ?, update_reason = ?, confidence_score = ?
         WHERE page_key = ? AND element_name = ?`,
        [
          locator.strategy,
          locator.value,
          locator.description || null,
          JSON.stringify(locator.context || null),
          locator.updatedAt,
          locator.updateReason || null,
          locator.confidenceScore || null,
          locator.pageKey,
          locator.elementName,
        ]
      );
      logger.debug("Locator updated", {
        pageKey: locator.pageKey,
        elementName: locator.elementName,
      });

      // Record in history
      this.recordHistory(existingId, locator);
    } else {
      const id = randomUUID();
      this.db.run(
        `INSERT INTO locators 
         (id, page_key, element_name, strategy, value, description, context_json, created_at, updated_at, update_reason, confidence_score)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          locator.pageKey,
          locator.elementName,
          locator.strategy,
          locator.value,
          locator.description || null,
          JSON.stringify(locator.context || null),
          locator.createdAt,
          locator.updatedAt,
          locator.updateReason || null,
          locator.confidenceScore || null,
        ]
      );
      logger.debug("Locator created", {
        pageKey: locator.pageKey,
        elementName: locator.elementName,
      });

      // Record in history
      this.recordHistory(id, locator);
    }
  }

  /**
   * Get a locator by page key and element name.
   */
  get(pageKey: string, elementName: string): LocatorRecord | null {
    const result = this.db.exec(
      `SELECT id, page_key, element_name, strategy, value, description, context_json, 
              created_at, updated_at, update_reason, confidence_score
       FROM locators WHERE page_key = ? AND element_name = ?`,
      [pageKey, elementName]
    );

    if (result.length === 0 || result[0].values.length === 0) {
      return null;
    }

    const row = result[0].values[0] as unknown[];
    return {
      id: row[0] as string,
      pageKey: row[1] as string,
      elementName: row[2] as string,
      strategy: row[3] as LocatorRecord["strategy"],
      value: row[4] as string,
      description: (row[5] as string | null) || undefined,
      context: row[6] ? JSON.parse(row[6] as string) : undefined,
      createdAt: row[7] as string,
      updatedAt: row[8] as string,
      updateReason: (row[9] as string | null) || undefined,
      confidenceScore: (row[10] as number | null) || undefined,
    };
  }

  /**
   * Get all locators for a page.
   */
  getByPageKey(pageKey: string): LocatorRecord[] {
    const result = this.db.exec(
      `SELECT id, page_key, element_name, strategy, value, description, context_json,
              created_at, updated_at, update_reason, confidence_score
       FROM locators WHERE page_key = ? ORDER BY element_name`,
      [pageKey]
    );

    if (result.length === 0) return [];

    return result[0].values.map((row: unknown[]) => ({
      id: row[0] as string,
      pageKey: row[1] as string,
      elementName: row[2] as string,
      strategy: row[3] as LocatorRecord["strategy"],
      value: row[4] as string,
      description: (row[5] as string | null) || undefined,
      context: row[6] ? JSON.parse(row[6] as string) : undefined,
      createdAt: row[7] as string,
      updatedAt: row[8] as string,
      updateReason: (row[9] as string | null) || undefined,
      confidenceScore: (row[10] as number | null) || undefined,
    }));
  }

  /**
   * Get history for a locator.
   */
  getHistory(pageKey: string, elementName: string): LocatorHistoryEntry[] {
    const result = this.db.exec(
      `SELECT strategy, value, reason, confidence_score, created_at
       FROM locator_history 
       WHERE page_key = ? AND element_name = ?
       ORDER BY created_at ASC`,
      [pageKey, elementName]
    );

    if (result.length === 0) return [];

    return result[0].values.map((row: unknown[]) => ({
      timestamp: row[4] as string,
      value: row[1] as string,
      strategy: row[0] as LocatorRecord["strategy"],
      reason: row[2] as string,
      confidenceScore: (row[3] as number | null) || undefined,
    }));
  }

  /**
   * Delete a locator.
   */
  delete(pageKey: string, elementName: string): void {
    this.db.run("DELETE FROM locators WHERE page_key = ? AND element_name = ?", [
      pageKey,
      elementName,
    ]);
    logger.debug("Locator deleted", { pageKey, elementName });
  }

  /**
   * Record a locator change in history.
   */
  private recordHistory(locatorId: string, locator: LocatorRecord): void {
    const id = randomUUID();
    const now = new Date().toISOString();

    this.db.run(
      `INSERT INTO locator_history 
       (id, locator_id, page_key, element_name, strategy, value, reason, confidence_score, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        locatorId,
        locator.pageKey,
        locator.elementName,
        locator.strategy,
        locator.value,
        locator.updateReason || "manual update",
        locator.confidenceScore || null,
        now,
      ]
    );
  }
}

/**
 * Test failure repository.
 */
export class TestFailureRepository {
  constructor(private db: SqlJsDatabase) {}

  /**
   * Record a test failure.
   */
  record(
    pageKey: string,
    elementName: string,
    locatorId: string | null,
    context: TestFailureContext
  ): string {
    const id = randomUUID();
    const now = new Date().toISOString();

    this.db.run(
      `INSERT INTO test_failures 
       (id, page_key, element_name, locator_id, error_message, context_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        pageKey,
        elementName,
        locatorId || null,
        context.errorMessage,
        JSON.stringify(context),
        now,
      ]
    );

    logger.info("Test failure recorded", { pageKey, elementName });
    return id;
  }

  /**
   * Get recent failures for an element.
   */
  getRecent(
    pageKey: string,
    elementName: string,
    limit: number = 10
  ): Array<{
    id: string;
    errorMessage: string;
    context: TestFailureContext;
    createdAt: string;
  }> {
    const result = this.db.exec(
      `SELECT id, error_message, context_json, created_at
       FROM test_failures 
       WHERE page_key = ? AND element_name = ?
       ORDER BY created_at DESC
       LIMIT ?`,
      [pageKey, elementName, limit]
    );

    if (result.length === 0) return [];

    return result[0].values.map((row: unknown[]) => ({
      id: row[0] as string,
      errorMessage: row[1] as string,
      context: JSON.parse(row[2] as string) as TestFailureContext,
      createdAt: row[3] as string,
    }));
  }
}
