/**
 * Core self-healing heuristics engine.
 *
 * Implements the main healing logic:
 * - Compare old and new snapshots
 * - Find candidate matches for failing locators
 * - Compute healed locators with confidence scores
 * - Generate explanations
 */

import { randomUUID } from "crypto";
import {
  NormalizedSnapshot,
  LocatorRecord,
  CandidateMatch,
  HealingStrategyConfig,
} from "../mcp/schema.js";
import { logger } from "../lib/logger.js";
import {
  extractFeatureVector,
  findCandidates,
  generateCSSSelector,
  generateXPath,
  generateAccessibilityLocator,
} from "./matching.js";

/**
 * Healing engine.
 */
export class HealingEngine {
  constructor(private config: HealingStrategyConfig) {}

  /**
   * Heal a failing locator given old and new snapshots.
   *
   * Returns:
   * - Healed locator with confidence score
   * - List of candidate matches
   * - Explanation of the healing decision
   */
  heal(
    oldSnapshot: NormalizedSnapshot,
    oldLocator: LocatorRecord,
    newSnapshot: NormalizedSnapshot
  ): {
    healedLocator: LocatorRecord;
    candidateMatches: CandidateMatch[];
    explanation: string;
    confidenceScore: number;
  } {
    logger.debug("Starting heal operation", {
      pageKey: oldLocator.pageKey,
      elementName: oldLocator.elementName,
    });

    // Find the old element in the old snapshot
    const oldElement = this.findElementByLocator(oldLocator, oldSnapshot);
    if (!oldElement) {
      logger.warn("Could not find old element in snapshot", {
        locator: oldLocator.value,
      });
      throw new Error("Could not locate element in old snapshot");
    }

    // Extract feature vector from old element
    const oldVector = extractFeatureVector(oldElement, oldSnapshot);

    // Find candidates in new snapshot
    const candidates = findCandidates(oldVector, newSnapshot, this.config);

    if (candidates.length === 0) {
      logger.warn("No candidates found for healing", {
        elementName: oldLocator.elementName,
      });
      throw new Error("No suitable candidate elements found in new snapshot");
    }

    // Select best candidate
    const bestCandidate = candidates[0];
    const newElement = bestCandidate.node;

    // Generate new locator based on best candidate
    const newLocator = this.generateLocator(
      oldLocator,
      newElement,
      newSnapshot
    );

    // Build explanation
    const explanation = this.buildExplanation(
      oldLocator,
      newLocator,
      bestCandidate,
      candidates.length
    );

    // Prepare candidate matches for response
    const candidateMatches = candidates.map((c) =>
      this.buildCandidateMatch(c, oldLocator, newSnapshot)
    );

    const confidenceScore = bestCandidate.score;

    logger.info("Locator healed successfully", {
      elementName: oldLocator.elementName,
      confidenceScore,
      candidateCount: candidates.length,
    });

    return {
      healedLocator: newLocator,
      candidateMatches,
      explanation,
      confidenceScore,
    };
  }

  /**
   * Find an element in a snapshot by locator.
   * This is a simplified implementation that searches by role and name.
   */
  private findElementByLocator(
    locator: LocatorRecord,
    snapshot: NormalizedSnapshot
  ): AccessibilityNode | null {
    // Try to find by context metadata first
    if (locator.context?.role && locator.context?.name) {
      for (const node of Object.values(snapshot.nodes)) {
        if (node.role === locator.context.role && node.name === locator.context.name) {
          return node;
        }
      }
    }

    // Fall back to searching by name
    if (locator.context?.name) {
      for (const node of Object.values(snapshot.nodes)) {
        if (node.name === locator.context.name) {
          return node;
        }
      }
    }

    // Last resort: return root
    return snapshot.nodes[snapshot.rootId] || null;
  }

  /**
   * Generate a new locator for an element.
   */
  private generateLocator(
    oldLocator: LocatorRecord,
    element: AccessibilityNode,
    snapshot: NormalizedSnapshot
  ): LocatorRecord {
    const now = new Date().toISOString();
    let value: string;

    // Generate locator based on strategy
    switch (oldLocator.strategy) {
      case "css":
        value = generateCSSSelector(element, snapshot);
        break;
      case "xpath":
        value = generateXPath(element, snapshot);
        break;
      case "accessibility":
        value = generateAccessibilityLocator(element);
        break;
      case "playwright":
        // Playwright locator: use accessibility locator as fallback
        value = generateAccessibilityLocator(element);
        break;
      default:
        value = generateCSSSelector(element, snapshot);
    }

    return {
      id: randomUUID(),
      pageKey: oldLocator.pageKey,
      elementName: oldLocator.elementName,
      strategy: oldLocator.strategy,
      value,
      description: oldLocator.description,
      context: {
        role: element.role,
        name: element.name,
        parentRole: snapshot.nodes[element.parentId!]?.role,
        nearbyElements: element.siblingIds?.slice(0, 3),
      },
      createdAt: now,
      updatedAt: now,
      updateReason: "healed",
    };
  }

  /**
   * Build explanation for healing decision.
   */
  private buildExplanation(
    oldLocator: LocatorRecord,
    newLocator: LocatorRecord,
    bestCandidate: {
      nodeId: string;
      score: number;
      reasons: string[];
    },
    totalCandidates: number
  ): string {
    const lines = [
      `Healed locator for element "${oldLocator.elementName}".`,
      `Old locator: ${oldLocator.value}`,
      `New locator: ${newLocator.value}`,
      `Confidence: ${(bestCandidate.score * 100).toFixed(1)}%`,
      `Reasons: ${bestCandidate.reasons.join("; ")}`,
      `Evaluated ${totalCandidates} candidate(s).`,
    ];

    return lines.join(" ");
  }

  /**
   * Build candidate match object for response.
   */
  private buildCandidateMatch(
    candidate: {
      nodeId: string;
      node: AccessibilityNode;
      score: number;
      reasons: string[];
    },
    oldLocator: LocatorRecord,
    snapshot: NormalizedSnapshot
  ): CandidateMatch {
    const proposedLocator: LocatorRecord = {
      id: randomUUID(),
      pageKey: oldLocator.pageKey,
      elementName: oldLocator.elementName,
      strategy: oldLocator.strategy,
      value: generateCSSSelector(candidate.node, snapshot),
      context: {
        role: candidate.node.role,
        name: candidate.node.name,
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    return {
      nodeId: candidate.nodeId,
      proposedLocator,
      score: candidate.score,
      reasons: candidate.reasons,
      details: {
        roleMatch: candidate.node.role === oldLocator.context?.role,
        labelMatch: candidate.node.name === oldLocator.context?.name,
      },
    };
  }
}

/**
 * Type for accessibility node (imported for reference).
 */
import { AccessibilityNode } from "../mcp/schema.js";
