# AI Customer Support Triage

Express + SQLite support triage service with human feedback storage and per-category accuracy reporting.

## Getting started

1. Install dependencies:

   ```bash
   npm install
   ```

2. Configure `.env` if needed.

3. Start the service:

   ```bash
   npm start
   ```

4. Generate the required sample artifacts:

   ```bash
   npm run generate:artifacts
   ```

## Environment variables

- `PORT` — HTTP port, defaults to `3000`
- `DATABASE_PATH` — SQLite file path, defaults to `./data/triage.sqlite`
- `ANTHROPIC_API_KEY` — optional live Claude key
- `ANTHROPIC_MODEL` — defaults to `claude-sonnet-4-20250514`

## API reference

### `POST /triage`

Classifies a batch of tickets.

#### Request body

```json
{
  "tickets": [
    {
      "id": "T001",
      "description": "I was charged twice for my subscription this month and need a refund immediately."
    }
  ]
}
```

#### Response

```json
{
  "batch_id": "...",
  "model": "claude-sonnet-4-20250514",
  "processing_time_ms": 12,
  "usage": {
    "input_tokens": 1234,
    "output_tokens": 567,
    "estimated_cost": 0.012345
  },
  "tickets": [
    {
      "id": "T001",
      "category": "Billing",
      "priority": "Critical",
      "assigned_team": "Billing Team",
      "summary": "Billing issue: I was charged twice for my subscription this month and need a refund immediately.",
      "confidence": 0.98
    }
  ]
}
```

### `GET /triage/stats`

Returns last-24-hour operational metrics from the SQLite database.

### `POST /triage/:id/feedback`

Stores one human correction for a previously classified ticket.

#### Request body

```json
{
  "corrected_category": "Account",
  "corrected_priority": "Medium",
  "reviewer_id": "agent-001"
}
```

Rules:

- The ticket must exist
- Duplicate feedback for the same ticket is rejected
- The original AI classification is stored with the correction
- The delta is recorded as `category`, `priority`, `both`, or `none`

### `GET /triage/accuracy`

Returns per-category precision, correction patterns, and categories that need prompt refinement.

## Data model

- `batches` — batch-level metadata and token usage
- `tickets` — every classified ticket and its AI output
- `feedback` — one human correction per ticket with foreign-key reference to the ticket row

## Included artifacts

Running `npm run generate:artifacts` creates:

- `triage_results.json`
- `accuracy_report.json`
- `cost_comparison.md`

Assignment Completed
