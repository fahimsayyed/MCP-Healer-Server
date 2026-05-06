/**
 * MCP Schema and TypeScript types for the Healer server.
 *
 * This file defines:
 * - Normalized snapshot format (stable, reduced representation of UI tree)
 * - Locator record structure (element identifier, strategy, value)
 * - Candidate match results (proposed healed locators with scoring)
 * - Tool/resource input/output types
 */

/**
 * Represents a single node in the normalized accessibility tree.
 * Designed to be stable across page reloads and minor DOM changes.
 */
export interface AccessibilityNode {
  /** Unique identifier for this node within the snapshot */
  id: string;

  /** ARIA role (e.g., "button", "textbox", "heading") */
  role: string;

  /** Accessible name (from aria-label, label, text content, etc.) */
  name: string;

  /** Node type (e.g., "element", "text") */
  type: "element" | "text";

  /** Optional: text content if this is a text node */
  text?: string;

  /** Optional: HTML tag name (e.g., "button", "input") */
  tagName?: string;

  /** Optional: CSS classes */
  classes?: string[];

  /** Optional: data attributes relevant to testing */
  dataAttributes?: Record<string, string>;

  /** Optional: ARIA attributes */
  ariaAttributes?: Record<string, string>;

  /** Optional: index among siblings with same role/name */
  index?: number;

  /** Parent node ID */
  parentId?: string;

  /** Child node IDs */
  childIds?: string[];

  /** Sibling node IDs (for context) */
  siblingIds?: string[];

  /** Optional: position metadata (x, y, width, height) */
  position?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };

  /** Optional: other attributes that might help identify the element */
  attributes?: Record<string, string>;
}

/**
 * Normalized snapshot of a Salesforce page.
 * Represents the accessibility tree in a reduced, stable format.
 */
export interface NormalizedSnapshot {
  /** Unique identifier for the page (e.g., "salesforce://org1/account-detail-page") */
  pageKey: string;

  /** Timestamp when snapshot was created */
  timestamp: string;

  /** Root node ID of the accessibility tree */
  rootId: string;

  /** All nodes in the tree, indexed by ID */
  nodes: Record<string, AccessibilityNode>;

  /** Optional: metadata about the page (e.g., URL, title, component names) */
  metadata?: {
    url?: string;
    title?: string;
    componentNames?: string[];
    [key: string]: unknown;
  };
}

/**
 * Represents a locator strategy and its value.
 * Supports multiple strategies: CSS, XPath, Playwright locator, accessibility locator.
 */
export interface LocatorRecord {
  /** Unique identifier for this locator record */
  id: string;

  /** Page key this locator belongs to */
  pageKey: string;

  /** Logical element name (e.g., "save_button", "email_input") */
  elementName: string;

  /** Locator strategy: "css", "xpath", "playwright", "accessibility" */
  strategy: "css" | "xpath" | "playwright" | "accessibility";

  /** The actual locator value */
  value: string;

  /** Optional: description of what this element represents */
  description?: string;

  /** Optional: context metadata (neighbors, ARIA labels, role, index, etc.) */
  context?: {
    role?: string;
    name?: string;
    parentRole?: string;
    nearbyElements?: string[];
    [key: string]: unknown;
  };

  /** Timestamp when this locator was created */
  createdAt: string;

  /** Timestamp when this locator was last updated */
  updatedAt: string;

  /** Optional: reason for the last update (e.g., "healed after attribute change") */
  updateReason?: string;

  /** Optional: confidence score if this was a healed locator (0-1) */
  confidenceScore?: number;
}

/**
 * Represents a candidate element that might match a failing locator.
 */
export interface CandidateMatch {
  /** Node ID in the new snapshot */
  nodeId: string;

  /** Proposed locator for this candidate */
  proposedLocator: LocatorRecord;

  /** Confidence score (0-1) */
  score: number;

  /** Reasons for the match (e.g., "same role", "similar label", "same position") */
  reasons: string[];

  /** Optional: detailed comparison metadata */
  details?: {
    roleMatch?: boolean;
    labelMatch?: boolean;
    positionMatch?: boolean;
    contextMatch?: boolean;
    [key: string]: unknown;
  };
}

/**
 * Result of a heal_locator operation.
 */
export interface HealLocatorResult {
  /** The healed locator */
  healedLocator: LocatorRecord;

  /** Confidence score (0-1) */
  confidenceScore: number;

  /** Explanation of why this locator was chosen */
  explanation: string;

  /** Top candidate matches (limited for token efficiency) */
  candidateMatches: CandidateMatch[];

  /** Whether the healed locator was persisted to the database */
  persisted: boolean;
}

/**
 * Locator history entry.
 */
export interface LocatorHistoryEntry {
  /** Timestamp of this version */
  timestamp: string;

  /** Locator value at this time */
  value: string;

  /** Strategy used */
  strategy: "css" | "xpath" | "playwright" | "accessibility";

  /** Reason for the change */
  reason: string;

  /** Confidence score if applicable */
  confidenceScore?: number;
}

/**
 * Result of a locator_history resource request.
 */
export interface LocatorHistoryResult {
  /** Page key */
  pageKey: string;

  /** Element name */
  elementName: string;

  /** Chronological list of locator versions */
  history: LocatorHistoryEntry[];

  /** Total number of changes */
  changeCount: number;
}

/**
 * Test failure context.
 */
export interface TestFailureContext {
  /** Error message from the test */
  errorMessage: string;

  /** Timestamp of the failure */
  timestamp: string;

  /** Optional: stack trace or additional context */
  stackTrace?: string;

  /** Optional: screenshot or DOM snapshot reference */
  snapshotReference?: string;

  /** Optional: other metadata */
  [key: string]: unknown;
}

/**
 * Result of a record_test_failure operation.
 */
export interface RecordTestFailureResult {
  /** Whether the failure was recorded */
  recorded: boolean;

  /** Optional: suggested healing action */
  suggestedHealing?: {
    elementName: string;
    reason: string;
  };

  /** Message */
  message: string;
}

/**
 * Patch proposal for a test file.
 */
export interface TestPatchProposal {
  /** Logical test file identifier */
  testFilePath: string;

  /** Element name being replaced */
  elementName: string;

  /** Old locator */
  oldLocator: LocatorRecord;

  /** New locator */
  newLocator: LocatorRecord;

  /** Unified diff format patch */
  patch: string;

  /** Optional: structured replacement instruction */
  replacement?: {
    find: string;
    replaceWith: string;
  };

  /** Message describing the change */
  message: string;
}

/**
 * UI Snapshot resource result.
 */
export interface UISnapshotResource {
  /** Page key */
  pageKey: string;

  /** Page metadata */
  metadata?: Record<string, unknown>;

  /** Summary of the snapshot (not full raw snapshot for token efficiency) */
  summary: {
    totalNodes: number;
    rootRole?: string;
    timestamp: string;
  };

  /** List of known logical elements and their current locators */
  elements: Array<{
    elementName: string;
    locator: LocatorRecord;
  }>;
}

/**
 * Configuration for healing strategy.
 */
export interface HealingStrategyConfig {
  /** Weight for role matching (0-1) */
  roleWeight?: number;

  /** Weight for label/name matching (0-1) */
  labelWeight?: number;

  /** Weight for position matching (0-1) */
  positionWeight?: number;

  /** Weight for context/neighborhood matching (0-1) */
  contextWeight?: number;

  /** Minimum confidence score to auto-persist (0-1) */
  confidenceThreshold?: number;

  /** Maximum number of candidate matches to return */
  maxCandidates?: number;
}
