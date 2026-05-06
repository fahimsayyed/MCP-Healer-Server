/**
 * Matching and scoring logic for candidate elements.
 *
 * Implements deterministic scoring of candidate elements based on:
 * - Role similarity
 * - Label/name similarity
 * - Position similarity\n * - Context/neighborhood similarity
 */

import { AccessibilityNode, NormalizedSnapshot } from "../mcp/schema.js";
import { HealingStrategyConfig } from "../mcp/schema.js";

/**
 * Feature vector for an element.
 */
export interface ElementFeatureVector {
  role: string;
  name: string;
  tagName?: string;
  classes?: string[];
  index?: number;
  position?: { x: number; y: number; width: number; height: number };
  parentRole?: string;
  siblingCount?: number;
}

/**
 * Extract feature vector from a node.
 */
export function extractFeatureVector(
  node: AccessibilityNode,
  snapshot: NormalizedSnapshot
): ElementFeatureVector {
  const parentNode = node.parentId
    ? snapshot.nodes[node.parentId]
    : undefined;

  return {
    role: node.role,
    name: node.name,
    tagName: node.tagName,
    classes: node.classes,
    index: node.index,
    position: node.position,
    parentRole: parentNode?.role,
    siblingCount: node.siblingIds?.length || 0,
  };
}

/**
 * Calculate similarity between two strings (0-1).
 * Uses simple token-based similarity.
 */
export function stringSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;

  const aTokens = a.toLowerCase().split(/\s+/);
  const bTokens = b.toLowerCase().split(/\s+/);

  const intersection = aTokens.filter((token) => bTokens.includes(token));
  const union = new Set([...aTokens, ...bTokens]).size;

  return intersection.length / union;
}

/**
 * Calculate position similarity (0-1).
 * Returns 1 if positions are very close, 0 if far apart.
 */
export function positionSimilarity(
  pos1: { x: number; y: number; width: number; height: number } | undefined,
  pos2: { x: number; y: number; width: number; height: number } | undefined
): number {
  if (!pos1 || !pos2) return 0.5; // Neutral if either is missing

  // Calculate distance between centers
  const center1 = { x: pos1.x + pos1.width / 2, y: pos1.y + pos1.height / 2 };
  const center2 = { x: pos2.x + pos2.width / 2, y: pos2.y + pos2.height / 2 };

  const distance = Math.sqrt(
    Math.pow(center1.x - center2.x, 2) + Math.pow(center1.y - center2.y, 2)
  );

  // Normalize: assume positions within 100px are very similar
  const maxDistance = 100;
  return Math.max(0, 1 - distance / maxDistance);
}

/**
 * Calculate context similarity (0-1).
 * Compares parent role and sibling count.
 */
export function contextSimilarity(
  vec1: ElementFeatureVector,
  vec2: ElementFeatureVector
): number {
  let score = 0;
  let count = 0;

  // Parent role match
  if (vec1.parentRole && vec2.parentRole) {
    score += vec1.parentRole === vec2.parentRole ? 1 : 0;
    count++;
  }

  // Sibling count similarity
  if (vec1.siblingCount !== undefined && vec2.siblingCount !== undefined) {
    const diff = Math.abs(vec1.siblingCount - vec2.siblingCount);
    score += Math.max(0, 1 - diff / 10); // Normalize to 10 siblings
    count++;
  }

  return count > 0 ? score / count : 0.5;
}

/**
 * Calculate overall similarity score between two feature vectors.
 */
export function calculateSimilarity(
  oldVector: ElementFeatureVector,
  newVector: ElementFeatureVector,
  config: HealingStrategyConfig
): {
  score: number;
  reasons: string[];
} {
  const reasons: string[] = [];

  // Role matching (highest weight)
  const roleMatch = oldVector.role === newVector.role ? 1 : 0;
  if (roleMatch === 1) {
    reasons.push(`Same role: ${oldVector.role}`);
  }

  // Label/name matching
  const labelScore = stringSimilarity(oldVector.name, newVector.name);
  if (labelScore > 0.7) {
    reasons.push(`Similar name: "${oldVector.name}" ≈ "${newVector.name}"`);
  }

  // Position matching
  const posScore = positionSimilarity(oldVector.position, newVector.position);
  if (posScore > 0.7) {
    reasons.push("Similar position on page");
  }

  // Context matching
  const contextScore = contextSimilarity(oldVector, newVector);
  if (contextScore > 0.7) {
    reasons.push("Similar context (parent/siblings)");
  }

  // Weighted score
  const weights = {
    role: config.roleWeight || 0.3,
    label: config.labelWeight || 0.4,
    position: config.positionWeight || 0.15,
    context: config.contextWeight || 0.15,
  };

  const totalScore =
    roleMatch * weights.role +
    labelScore * weights.label +
    posScore * weights.position +
    contextScore * weights.context;

  return {
    score: totalScore,
    reasons,
  };
}

/**
 * Find candidate nodes in a snapshot that might match an old element.
 */
export function findCandidates(
  oldVector: ElementFeatureVector,
  newSnapshot: NormalizedSnapshot,
  config: HealingStrategyConfig
): Array<{
  nodeId: string;
  node: AccessibilityNode;
  score: number;
  reasons: string[];
}> {
  const candidates: Array<{
    nodeId: string;
    node: AccessibilityNode;
    score: number;
    reasons: string[];
  }> = [];

  // Search through all nodes in new snapshot
  for (const [nodeId, node] of Object.entries(newSnapshot.nodes)) {
    // Skip text nodes
    if (node.type === "text") continue;

    const newVector = extractFeatureVector(node, newSnapshot);
    const { score, reasons } = calculateSimilarity(oldVector, newVector, config);

    // Only include candidates with reasonable scores
    if (score > 0.3) {
      candidates.push({
        nodeId,
        node,
        score,
        reasons,
      });
    }
  }

  // Sort by score descending
  candidates.sort((a, b) => b.score - a.score);

  // Limit to max candidates
  const maxCandidates = config.maxCandidates || 5;
  return candidates.slice(0, maxCandidates);
}

/**
 * Generate a CSS selector for a node.
 * This is a simple implementation; more robust selectors can be generated
 * based on specific needs.
 */
export function generateCSSSelector(
  node: AccessibilityNode,
  snapshot: NormalizedSnapshot
): string {
  const parts: string[] = [];

  let current: AccessibilityNode | undefined = node;

  while (current) {
    let selector = current.tagName || "div";

    if (current.classes && current.classes.length > 0) {
      selector += "." + current.classes.join(".");
    }

    if (current.id && current.id.startsWith("id_")) {
      // Use data attributes if available
      const dataAttrs = Object.entries(current.dataAttributes || {})
        .map(([k, v]) => `[data-${k}="${v}"]`)
        .join("");
      selector += dataAttrs;
    }

    parts.unshift(selector);
    current = current.parentId ? snapshot.nodes[current.parentId] : undefined;
  }

  return parts.join(" > ");
}

/**
 * Generate an XPath for a node.
 * This is a simple implementation.
 */
export function generateXPath(
  node: AccessibilityNode,
  snapshot: NormalizedSnapshot
): string {
  const parts: string[] = [];

  let current: AccessibilityNode | undefined = node;

  while (current) {
    let xpath = current.tagName || "*";

    // Add predicates for uniqueness
    if (current.id) {
      xpath += `[@id="${current.id}"]`;
    } else if (current.name) {
      xpath += `[@aria-label="${current.name}"]`;
    } else if (current.classes && current.classes.length > 0) {
      xpath += `[@class="${current.classes.join(" ")}"]`;
    }

    parts.unshift(xpath);
    current = current.parentId ? snapshot.nodes[current.parentId] : undefined;
  }

  return "//" + parts.join("/");
}

/**
 * Generate an accessibility locator for a node.
 */
export function generateAccessibilityLocator(node: AccessibilityNode): string {
  // Prefer aria-label, then role + name
  if (node.ariaAttributes?.["aria-label"]) {
    return `[aria-label="${node.ariaAttributes["aria-label"]}"]`;
  }

  if (node.role && node.name) {
    return `[role="${node.role}"][aria-label="${node.name}"]`;
  }

  if (node.role) {
    return `[role="${node.role}"]`;
  }

  return `[aria-label="${node.name}"]`;
}
