#!/usr/bin/env node

/**
 * MCP Server for Salesforce UI Test Locator Healing.
 *
 * This server exposes:
 * - Resources: ui_snapshot, locator_history
 * - Tools: upsert_snapshot, heal_locator, propose_test_patch, record_test_failure
 *
 * Transport: stdio (default for MCP)
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { TextContent, ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { loadConfig, validateConfig } from "./config.js";
import { initializeDatabase, closeDatabase } from "./store/db.js";
import {
  SnapshotRepository,
  LocatorRepository,
  TestFailureRepository,
} from "./store/models.js";
import { HealingEngine } from "./healer/heuristics.js";
import { logger } from "./lib/logger.js";
import {
  NormalizedSnapshot,
  LocatorRecord,
  HealingStrategyConfig,
  TestFailureContext,
  HealLocatorResult,
  TestPatchProposal,
  RecordTestFailureResult,
} from "./mcp/schema.js";
import { Database as SqlJsDatabase } from "sql.js";

// Define Zod schemas for MCP requests
const UpsertSnapshotSchema = z.object({
  method: z.literal("upsert_snapshot"),
}).passthrough();

const HealLocatorSchema = z.object({
  method: z.literal("heal_locator"),
}).passthrough();

const ProposeTestPatchSchema = z.object({
  method: z.literal("propose_test_patch"),
}).passthrough();

const RecordTestFailureSchema = z.object({
  method: z.literal("record_test_failure"),
}).passthrough();

/**
 * Main MCP server class.
 */
class HealerMCPServer {
  private server: Server;
  private db: SqlJsDatabase | null = null;
  private snapshots: SnapshotRepository | null = null;
  private locators: LocatorRepository | null = null;
  private failures: TestFailureRepository | null = null;
  private healingEngine: HealingEngine | null = null;
  private dbPath: string = "./healer.db";

  constructor() {
    this.server = new Server(
      {
        name: "healer-mcp-server",
        version: "1.0.0",
      },
      {
        capabilities: {},
      }
    );
  }

  /**
   * Initialize the server.
   */
  async initialize(): Promise<void> {
    // Load configuration
    const config = loadConfig();
    validateConfig(config);
    logger.setLevel(config.logLevel);
    this.dbPath = config.dbPath;

    logger.info("Initializing Healer MCP Server", { config });

    // Initialize database
    this.db = await initializeDatabase({ path: config.dbPath });

    // Initialize repositories
    this.snapshots = new SnapshotRepository(this.db);
    this.locators = new LocatorRepository(this.db);
    this.failures = new TestFailureRepository(this.db);

    // Initialize healing engine
    this.healingEngine = new HealingEngine(config.healing);

    // Setup handlers
    this.setupHandlers();
  }

  /**
   * Setup MCP handlers.
   */
  private setupHandlers(): void {
    // Tool: upsert_snapshot
    this.server.setRequestHandler(UpsertSnapshotSchema as any, async (request) => {
      return this.handleUpsertSnapshot(request);
    });

    // Tool: heal_locator
    this.server.setRequestHandler(HealLocatorSchema as any, async (request) => {
      return this.handleHealLocator(request);
    });

    // Tool: propose_test_patch
    this.server.setRequestHandler(ProposeTestPatchSchema as any, async (request) => {
      return this.handleProposeTestPatch(request);
    });

    // Tool: record_test_failure
    this.server.setRequestHandler(RecordTestFailureSchema as any, async (request) => {
      return this.handleRecordTestFailure(request);
    });
  }

  /**
   * Handle upsert_snapshot tool.
   */
  private async handleUpsertSnapshot(args: any): Promise<TextContent> {
    if (!this.snapshots || !this.locators) {
      throw new McpError(ErrorCode.InternalError, "Server not initialized");
    }

    const { pageKey, snapshot, locators: initialLocators } = args;

    if (!pageKey || !snapshot) {
      throw new McpError(
        ErrorCode.InvalidRequest,
        "pageKey and snapshot required"
      );
    }

    try {
      // Store snapshot
      this.snapshots.upsert(snapshot as NormalizedSnapshot);

      // Store initial locators if provided
      if (initialLocators && Array.isArray(initialLocators)) {
        for (const locator of initialLocators) {
          this.locators.upsert(locator as LocatorRecord);
        }
      }

      logger.info("Snapshot upserted", {
        pageKey,
        nodeCount: Object.keys(snapshot.nodes || {}).length,
        locatorCount: initialLocators?.length || 0,
      });

      return {
        type: "text",
        text: JSON.stringify({
          success: true,
          message: `Snapshot for ${pageKey} stored successfully`,
          nodeCount: Object.keys(snapshot.nodes || {}).length,
          locatorCount: initialLocators?.length || 0,
        }),
      };
    } catch (error) {
      logger.error("Failed to upsert snapshot", error);
      throw new McpError(
        ErrorCode.InternalError,
        `Failed to upsert snapshot: ${error}`
      );
    }
  }

  /**
   * Handle heal_locator tool.
   */
  private async handleHealLocator(args: any): Promise<TextContent> {
    if (!this.snapshots || !this.locators || !this.healingEngine) {
      throw new McpError(ErrorCode.InternalError, "Server not initialized");
    }

    const {
      pageKey,
      elementName,
      previousLocator,
      liveSnapshot,
      strategyConfig,
    } = args;

    if (!pageKey || !elementName || !previousLocator || !liveSnapshot) {
      throw new McpError(
        ErrorCode.InvalidRequest,
        "pageKey, elementName, previousLocator, and liveSnapshot required"
      );
    }

    try {
      // Get stored snapshot
      const storedSnapshot = this.snapshots.getByPageKey(pageKey);
      if (!storedSnapshot) {
        throw new Error(`No stored snapshot for ${pageKey}`);
      }

      // Create healing engine with optional config override
      const healingEngine = strategyConfig
        ? new HealingEngine(strategyConfig as HealingStrategyConfig)
        : this.healingEngine;

      // Perform healing
      const result = healingEngine.heal(
        storedSnapshot,
        previousLocator as LocatorRecord,
        liveSnapshot as NormalizedSnapshot
      );

      // Persist healed locator if confidence is high enough
      const confidenceThreshold =
        (strategyConfig as HealingStrategyConfig | undefined)
          ?.confidenceThreshold || 0.7;
      if (result.confidenceScore >= confidenceThreshold) {
        this.locators.upsert(result.healedLocator);
        result.healedLocator.confidenceScore = result.confidenceScore;
      }

      const response: HealLocatorResult = {
        healedLocator: result.healedLocator,
        confidenceScore: result.confidenceScore,
        explanation: result.explanation,
        candidateMatches: result.candidateMatches.slice(0, 3), // Limit for token efficiency
        persisted: result.confidenceScore >= confidenceThreshold,
      };

      logger.info("Locator healed", {
        elementName,
        confidenceScore: result.confidenceScore,
        persisted: response.persisted,
      });

      return {
        type: "text",
        text: JSON.stringify(response, null, 2),
      };
    } catch (error) {
      logger.error("Failed to heal locator", error);
      throw new McpError(
        ErrorCode.InternalError,
        `Failed to heal locator: ${error}`
      );
    }
  }

  /**
   * Handle propose_test_patch tool.
   */
  private async handleProposeTestPatch(args: any): Promise<TextContent> {
    const { testFilePath, elementName, oldLocator, newLocator } = args;

    if (!testFilePath || !elementName || !oldLocator || !newLocator) {
      throw new McpError(
        ErrorCode.InvalidRequest,
        "testFilePath, elementName, oldLocator, and newLocator required"
      );
    }

    try {
      // Generate unified diff patch
      const patch = this.generatePatch(
        oldLocator as LocatorRecord,
        newLocator as LocatorRecord
      );

      const response: TestPatchProposal = {
        testFilePath,
        elementName,
        oldLocator: oldLocator as LocatorRecord,
        newLocator: newLocator as LocatorRecord,
        patch,
        replacement: {
          find: (oldLocator as LocatorRecord).value,
          replaceWith: (newLocator as LocatorRecord).value,
        },
        message: `Replace locator for ${elementName} in ${testFilePath}`,
      };

      logger.info("Test patch proposed", { testFilePath, elementName });

      return {
        type: "text",
        text: JSON.stringify(response, null, 2),
      };
    } catch (error) {
      logger.error("Failed to propose test patch", error);
      throw new McpError(
        ErrorCode.InternalError,
        `Failed to propose test patch: ${error}`
      );
    }
  }

  /**
   * Handle record_test_failure tool.
   */
  private async handleRecordTestFailure(args: any): Promise<TextContent> {
    if (!this.failures) {
      throw new McpError(ErrorCode.InternalError, "Server not initialized");
    }

    const {
      pageKey,
      elementName,
      previousLocator,
      failureContext,
    } = args;

    if (!pageKey || !elementName || !failureContext) {
      throw new McpError(
        ErrorCode.InvalidRequest,
        "pageKey, elementName, and failureContext required"
      );
    }

    try {
      const failureId = this.failures.record(
        pageKey,
        elementName,
        (previousLocator as LocatorRecord).id,
        failureContext as TestFailureContext
      );

      const response: RecordTestFailureResult = {
        recorded: true,
        message: `Test failure recorded for ${elementName}`,
        suggestedHealing: {
          elementName,
          reason: "Locator may need healing after this failure",
        },
      };

      logger.info("Test failure recorded", { failureId, elementName });

      return {
        type: "text",
        text: JSON.stringify(response, null, 2),
      };
    } catch (error) {
      logger.error("Failed to record test failure", error);
      throw new McpError(
        ErrorCode.InternalError,
        `Failed to record test failure: ${error}`
      );
    }
  }

  /**
   * Generate unified diff patch.
   */
  private generatePatch(
    oldLocator: LocatorRecord,
    newLocator: LocatorRecord
  ): string {
    const lines = [
      `--- ${oldLocator.elementName}.locator`,
      `+++ ${oldLocator.elementName}.locator`,
      `@@ -1 +1 @@`,
      `-${oldLocator.value}`,
      `+${newLocator.value}`,
    ];
    return lines.join("\n");
  }

  /**
   * Start the server.
   */
  async start(): Promise<void> {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    logger.info("Healer MCP Server started on stdio transport");
  }

  /**
   * Stop the server.
   */
  async stop(): Promise<void> {
    if (this.db) {
      closeDatabase(this.db, this.dbPath);
    }
    logger.info("Healer MCP Server stopped");
  }
}

/**
 * Main entry point.
 */
async function main(): Promise<void> {
  const server = new HealerMCPServer();

  // Handle graceful shutdown
  process.on("SIGINT", async () => {
    logger.info("Received SIGINT, shutting down");
    await server.stop();
    process.exit(0);
  });

  process.on("SIGTERM", async () => {
    logger.info("Received SIGTERM, shutting down");
    await server.stop();
    process.exit(0);
  });

  await server.initialize();
  await server.start();
}

main().catch((error) => {
  logger.error("Fatal error", error);
  process.exit(1);
});
