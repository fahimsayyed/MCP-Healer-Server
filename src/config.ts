/**
 * Configuration for the Healer MCP server.
 *
 * Environment variables:
 * - HEALER_DB_PATH: Path to SQLite database (default: ./healer.db)
 * - HEALER_LOG_LEVEL: Log level (default: info)
 * - HEALER_CONFIDENCE_THRESHOLD: Minimum confidence to auto-persist (default: 0.7)
 * - HEALER_MAX_CANDIDATES: Max candidate matches to return (default: 5)
 */

export interface Config {
  /** Path to SQLite database file */
  dbPath: string;

  /** Log level */
  logLevel: "debug" | "info" | "warn" | "error";

  /** Healing strategy configuration */
  healing: {
    /** Weight for role matching (0-1) */
    roleWeight: number;

    /** Weight for label/name matching (0-1) */
    labelWeight: number;

    /** Weight for position matching (0-1) */
    positionWeight: number;

    /** Weight for context/neighborhood matching (0-1) */
    contextWeight: number;

    /** Minimum confidence score to auto-persist (0-1) */
    confidenceThreshold: number;

    /** Maximum number of candidate matches to return */
    maxCandidates: number;
  };

  /** Whether to enable auto-healing on test failures */
  autoHealOnFailure: boolean;
}

/**
 * Load configuration from environment variables with defaults.
 */
export function loadConfig(): Config {
  return {
    dbPath: process.env.HEALER_DB_PATH || "./healer.db",
    logLevel: (process.env.HEALER_LOG_LEVEL || "info") as Config["logLevel"],
    healing: {
      roleWeight: parseFloat(process.env.HEALER_ROLE_WEIGHT || "0.3"),
      labelWeight: parseFloat(process.env.HEALER_LABEL_WEIGHT || "0.4"),
      positionWeight: parseFloat(process.env.HEALER_POSITION_WEIGHT || "0.15"),
      contextWeight: parseFloat(process.env.HEALER_CONTEXT_WEIGHT || "0.15"),
      confidenceThreshold: parseFloat(
        process.env.HEALER_CONFIDENCE_THRESHOLD || "0.7"
      ),
      maxCandidates: parseInt(process.env.HEALER_MAX_CANDIDATES || "5", 10),
    },
    autoHealOnFailure: process.env.HEALER_AUTO_HEAL_ON_FAILURE !== "false",
  };
}

/**
 * Validate configuration.
 */
export function validateConfig(config: Config): void {
  const weights = [
    config.healing.roleWeight,
    config.healing.labelWeight,
    config.healing.positionWeight,
    config.healing.contextWeight,
  ];

  for (const weight of weights) {
    if (weight < 0 || weight > 1) {
      throw new Error(`Healing weight must be between 0 and 1, got ${weight}`);
    }
  }

  if (
    config.healing.confidenceThreshold < 0 ||
    config.healing.confidenceThreshold > 1
  ) {
    throw new Error(
      `Confidence threshold must be between 0 and 1, got ${config.healing.confidenceThreshold}`
    );
  }

  if (config.healing.maxCandidates < 1) {
    throw new Error(
      `Max candidates must be at least 1, got ${config.healing.maxCandidates}`
    );
  }
}
