# MCP Healer Server

A production-grade **Model Context Protocol (MCP) server** that acts as a state-store and self-healing locator service for Salesforce UI tests. This server enables intelligent recovery from broken test locators through deterministic healing heuristics, persistence, and comprehensive failure tracking.

## Overview

The Healer Server solves a critical problem in Salesforce test automation: **UI element locators break frequently** due to DOM changes, CSS updates, or accessibility improvements. Rather than requiring manual locator updates, this server:

1. **Stores normalized UI snapshots** of Salesforce pages
2. **Tracks locator history** with confidence scores and reasoning
3. **Heals broken locators** using multi-strategy matching (XPath similarity, DOM structure, accessibility attributes)
4. **Proposes test patches** with unified diff format
5. **Records test failures** for analytics and learning

## Architecture

### Core Components

| Component | Purpose |
|-----------|---------|
| **MCP Server** (`src/server.ts`) | Exposes tools and resources via Model Context Protocol |
| **Healing Engine** (`src/healer/heuristics.ts`) | Implements multi-strategy locator healing with confidence scoring |
| **Matching Engine** (`src/healer/matching.ts`) | Computes similarity scores between candidate elements and previous locators |
| **SQLite Store** (`src/store/db.ts`, `src/store/models.ts`) | Persists snapshots, locators, and failure events |
| **Configuration** (`src/config.ts`) | Loads and validates healing strategy parameters |
| **Logger** (`src/lib/logger.js`) | Structured logging with configurable levels |

### Data Model

```typescript
// Normalized UI Snapshot
interface NormalizedSnapshot {
  rootId: string;
  timestamp: string;
  metadata: Record<string, any>;
  nodes: Record<string, UINode>;
}

// Locator Record
interface LocatorRecord {
  id: string;
  pageKey: string;
  elementName: string;
  strategy: "xpath" | "css" | "aria" | "testid";
  value: string;
  confidenceScore?: number;
  reason?: string;
  createdAt: string;
  updatedAt: string;
}

// Test Failure Event
interface TestFailureContext {
  errorMessage: string;
  timestamp: string;
  testName?: string;
  stackTrace?: string;
}
```

## MCP Interface

### Tools

#### 1. `upsert_snapshot`
Store or update a normalized UI snapshot for a Salesforce page.

**Input:**
```json
{
  "pageKey": "salesforce://org1/account-detail-page",
  "snapshot": {
    "rootId": "root-123",
    "timestamp": "2026-05-06T12:00:00Z",
    "metadata": { "org": "org1", "locale": "en_US" },
    "nodes": { /* normalized DOM tree */ }
  },
  "locators": [
    {
      "id": "loc-1",
      "pageKey": "salesforce://org1/account-detail-page",
      "elementName": "SaveButton",
      "strategy": "xpath",
      "value": "//button[@aria-label='Save']",
      "confidenceScore": 0.95,
      "createdAt": "2026-05-06T12:00:00Z",
      "updatedAt": "2026-05-06T12:00:00Z"
    }
  ]
}
```

**Output:**
```json
{
  "success": true,
  "message": "Snapshot for salesforce://org1/account-detail-page stored successfully",
  "nodeCount": 245,
  "locatorCount": 1
}
```

#### 2. `heal_locator`
Compute a healed locator given a failing locator and fresh snapshot.

**Input:**
```json
{
  "pageKey": "salesforce://org1/account-detail-page",
  "elementName": "SaveButton",
  "previousLocator": {
    "id": "loc-1",
    "strategy": "xpath",
    "value": "//button[@aria-label='Save']",
    "elementName": "SaveButton"
  },
  "liveSnapshot": { /* fresh snapshot */ },
  "strategyConfig": {
    "xpathWeight": 0.4,
    "structureWeight": 0.3,
    "ariaWeight": 0.3,
    "confidenceThreshold": 0.7
  }
}
```

**Output:**
```json
{
  "healedLocator": {
    "id": "loc-1-healed",
    "strategy": "xpath",
    "value": "//button[@aria-label='Save' and contains(@class, 'slds-button')]",
    "elementName": "SaveButton",
    "confidenceScore": 0.88
  },
  "confidenceScore": 0.88,
  "explanation": "Matched via XPath similarity (0.85) + DOM structure (0.90). Added class constraint for specificity.",
  "candidateMatches": [
    { "score": 0.88, "strategy": "xpath", "value": "..." },
    { "score": 0.82, "strategy": "aria", "value": "..." }
  ],
  "persisted": true
}
```

#### 3. `propose_test_patch`
Generate a patch for updating a test file.

**Input:**
```json
{
  "testFilePath": "tests/account-detail.spec.ts",
  "elementName": "SaveButton",
  "oldLocator": {
    "strategy": "xpath",
    "value": "//button[@aria-label='Save']"
  },
  "newLocator": {
    "strategy": "xpath",
    "value": "//button[@aria-label='Save' and contains(@class, 'slds-button')]"
  }
}
```

**Output:**
```json
{
  "testFilePath": "tests/account-detail.spec.ts",
  "elementName": "SaveButton",
  "patch": "--- SaveButton.locator\n+++ SaveButton.locator\n@@ -1 +1 @@\n-//button[@aria-label='Save']\n+//button[@aria-label='Save' and contains(@class, 'slds-button')]",
  "replacement": {
    "find": "//button[@aria-label='Save']",
    "replaceWith": "//button[@aria-label='Save' and contains(@class, 'slds-button')]"
  },
  "message": "Replace locator for SaveButton in tests/account-detail.spec.ts"
}
```

#### 4. `record_test_failure`
Record a test failure event for analytics and healing suggestions.

**Input:**
```json
{
  "pageKey": "salesforce://org1/account-detail-page",
  "elementName": "SaveButton",
  "previousLocator": {
    "id": "loc-1",
    "strategy": "xpath",
    "value": "//button[@aria-label='Save']"
  },
  "failureContext": {
    "errorMessage": "Element not found: //button[@aria-label='Save']",
    "timestamp": "2026-05-06T12:05:00Z",
    "testName": "should save account details",
    "stackTrace": "..."
  }
}
```

**Output:**
```json
{
  "recorded": true,
  "message": "Test failure recorded for SaveButton",
  "suggestedHealing": {
    "elementName": "SaveButton",
    "reason": "Locator may need healing after this failure"
  }
}
```

### Resources

#### 1. `healer://ui_snapshot`
Retrieve stored UI snapshot and locators for a page.

**Query:** `?pageKey=salesforce://org1/account-detail-page`

**Response:**
```json
{
  "pageKey": "salesforce://org1/account-detail-page",
  "metadata": { "org": "org1", "locale": "en_US" },
  "summary": {
    "totalNodes": 245,
    "rootRole": "main",
    "timestamp": "2026-05-06T12:00:00Z"
  },
  "elements": [
    {
      "elementName": "SaveButton",
      "locator": {
        "id": "loc-1",
        "strategy": "xpath",
        "value": "//button[@aria-label='Save']",
        "confidenceScore": 0.95
      }
    }
  ]
}
```

#### 2. `healer://locator_history`
Retrieve history of locator changes.

**Query:** `?pageKey=salesforce://org1/account-detail-page&elementName=SaveButton`

**Response:**
```json
{
  "pageKey": "salesforce://org1/account-detail-page",
  "elementName": "SaveButton",
  "changeCount": 3,
  "history": [
    {
      "timestamp": "2026-05-06T12:00:00Z",
      "strategy": "xpath",
      "value": "//button[@aria-label='Save']",
      "reason": "Initial locator"
    },
    {
      "timestamp": "2026-05-06T12:05:00Z",
      "strategy": "xpath",
      "value": "//button[@aria-label='Save' and contains(@class, 'slds-button')]",
      "reason": "Healed after test failure"
    }
  ]
}
```

## Configuration

The server reads configuration from `healer.config.json` or environment variables:

```json
{
  "dbPath": "./healer.db",
  "logLevel": "info",
  "healing": {
    "xpathWeight": 0.4,
    "structureWeight": 0.3,
    "ariaWeight": 0.3,
    "confidenceThreshold": 0.7,
    "maxCandidates": 10
  }
}
```

### Environment Variables

- `HEALER_DB_PATH` - Path to SQLite database (default: `./healer.db`)
- `HEALER_LOG_LEVEL` - Log level: `debug`, `info`, `warn`, `error` (default: `info`)
- `HEALER_XPATH_WEIGHT` - Weight for XPath similarity (0-1, default: 0.4)
- `HEALER_STRUCTURE_WEIGHT` - Weight for DOM structure matching (0-1, default: 0.3)
- `HEALER_ARIA_WEIGHT` - Weight for accessibility attribute matching (0-1, default: 0.3)
- `HEALER_CONFIDENCE_THRESHOLD` - Minimum confidence to persist healed locators (0-1, default: 0.7)

## Installation

### Prerequisites

- Node.js 18+
- npm or pnpm

### Setup

```bash
# Clone or download the project
cd mcp-healer-server

# Install dependencies
pnpm install

# Build TypeScript
pnpm build

# Run the server
node dist/server.js
```

## Usage

### As an MCP Server (Stdio Transport)

The server runs on stdio by default, making it compatible with any MCP client:

```bash
node dist/server.js
```

### Integration with MCP Clients

**Example: Using with Claude Desktop**

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "healer": {
      "command": "node",
      "args": ["/path/to/mcp-healer-server/dist/server.js"]
    }
  }
}
```

**Example: Using with Python MCP Client**

```python
import subprocess
import json

# Start the server
process = subprocess.Popen(
    ["node", "dist/server.js"],
    stdin=subprocess.PIPE,
    stdout=subprocess.PIPE,
    stderr=subprocess.PIPE,
    text=True
)

# Send MCP requests via stdin
request = {
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/call",
    "params": {
        "name": "upsert_snapshot",
        "arguments": {
            "pageKey": "salesforce://org1/account-detail-page",
            "snapshot": { /* ... */ }
        }
    }
}

process.stdin.write(json.dumps(request) + "\n")
process.stdin.flush()

# Read response
response = process.stdout.readline()
print(json.loads(response))
```

## Development

### Project Structure

```
src/
  mcp/
    schema.ts           # TypeScript interfaces for all data types
  store/
    db.ts               # SQLite initialization and query layer
    models.ts           # Repository pattern for data access
  healer/
    heuristics.ts       # Main healing engine
    matching.ts         # Similarity scoring algorithms
  lib/
    logger.ts           # Structured logging utility
  config.ts             # Configuration loading and validation
  server.ts             # MCP server entry point
dist/                   # Compiled JavaScript (generated)
healer.config.json      # Configuration file (optional)
```

### Scripts

```bash
# Development
pnpm dev              # Run with ts-node (if configured)
pnpm build            # Compile TypeScript to dist/
pnpm check            # Type check without emitting
pnpm format           # Format code with Prettier
pnpm lint             # Lint with ESLint

# Testing
pnpm test             # Run tests (vitest)
```

### Adding New Healing Strategies

1. Implement a scoring function in `src/healer/matching.ts`:

```typescript
export function myCustomStrategy(
  previousLocator: LocatorRecord,
  candidate: UINode
): number {
  // Return score between 0 and 1
  return score;
}
```

2. Update the healing engine in `src/healer/heuristics.ts` to include the new strategy in the weighted scoring.

3. Add configuration for the new strategy weight in `src/config.ts`.

## Healing Heuristics

The server uses a **multi-strategy approach** to heal broken locators:

### 1. XPath Similarity (40% weight by default)
- Compares XPath strings using Levenshtein distance
- Identifies candidates with similar predicates
- Robust to minor DOM structure changes

### 2. DOM Structure Matching (30% weight by default)
- Analyzes parent-child relationships
- Matches role, tag, and class patterns
- Resilient to CSS class reordering

### 3. Accessibility Attributes (30% weight by default)
- Prioritizes `aria-label`, `aria-describedby`, `data-testid`
- Matches semantic meaning over syntax
- Aligns with accessibility best practices

### Confidence Scoring

Each healed locator receives a **confidence score** (0-1):

- **0.9-1.0**: High confidence (multiple strategies agree)
- **0.7-0.9**: Medium confidence (primary strategy matches)
- **0.5-0.7**: Low confidence (partial matches only)
- **< 0.5**: Not persisted (requires manual review)

## Database Schema

The SQLite database contains three main tables:

### `snapshots`
```sql
CREATE TABLE snapshots (
  id TEXT PRIMARY KEY,
  pageKey TEXT UNIQUE NOT NULL,
  snapshot JSON NOT NULL,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
```

### `locators`
```sql
CREATE TABLE locators (
  id TEXT PRIMARY KEY,
  pageKey TEXT NOT NULL,
  elementName TEXT NOT NULL,
  strategy TEXT NOT NULL,
  value TEXT NOT NULL,
  confidenceScore REAL,
  reason TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  UNIQUE(pageKey, elementName, strategy, value)
);
```

### `test_failures`
```sql
CREATE TABLE test_failures (
  id TEXT PRIMARY KEY,
  pageKey TEXT NOT NULL,
  elementName TEXT NOT NULL,
  locatorId TEXT NOT NULL,
  errorMessage TEXT NOT NULL,
  context JSON NOT NULL,
  createdAt TEXT NOT NULL,
  FOREIGN KEY(locatorId) REFERENCES locators(id)
);
```

## Performance Considerations

- **Snapshot Storage**: Normalized snapshots are stored as JSON; consider compression for large DOMs
- **Locator Matching**: O(n) complexity where n = candidate elements; use `maxCandidates` to limit
- **Database Queries**: Indexed on `pageKey` and `elementName` for fast lookups
- **Memory**: sql.js keeps database in memory; suitable for < 100MB snapshots

## Error Handling

The server returns MCP error codes for common failures:

| Error | Code | Cause |
|-------|------|-------|
| `InvalidRequest` | -32600 | Missing required parameters |
| `MethodNotFound` | -32601 | Unknown tool or resource |
| `InternalError` | -32603 | Database or healing engine failure |

## Logging

Logs are written to stdout with structured JSON format:

```json
{
  "timestamp": "2026-05-06T12:00:00.123Z",
  "level": "info",
  "message": "Locator healed",
  "context": {
    "elementName": "SaveButton",
    "confidenceScore": 0.88,
    "persisted": true
  }
}
```

Set `HEALER_LOG_LEVEL=debug` for verbose output.

## License

MIT

## Contributing

Contributions are welcome! Please:

1. Write tests for new features
2. Follow the existing code style (enforced by ESLint)
3. Update documentation for API changes
4. Ensure TypeScript compiles cleanly

## Support

For issues, questions, or feature requests, please open an issue on the project repository.
