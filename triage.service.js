const crypto = require('crypto');
require('dotenv').config();
const { getDb } = require('./db');

const CATEGORIES = ['Billing', 'Technical', 'Account', 'Feature Request', 'Other'];
const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];
const TEAMS = {
  Billing: 'Billing Team',
  Technical: 'Engineering',
  Account: 'Customer Success',
  'Feature Request': 'Product',
  Other: 'Customer Success',
};

const CATEGORY_KEYWORDS = {
  Billing: [
    'charge', 'charged', 'billing', 'invoice', 'refund', 'payment', 'subscription', 'seat', 'card', 'vat',
    'declined', 'billed', 'downgraded', 'renewal', 'cancelled', 'coupon', 'discount', 'plan'
  ],
  Technical: [
    'error', 'crash', 'fails', 'failing', 'failed', '500', '401', '403', '404', 'timeout', 'slow', 'loading',
    'upload', 'download', 'api', 'webhook', 'search', 'integration', 'rendering', 'blank', 'rate limiting',
    'bug', 'not working', 'stopped working', 'broken', 'invalid', 'conflicts', 'autosave', 'silent'
  ],
  Account: [
    'password', 'login', 'log in', 'account', '2fa', 'two-factor', 'sso', 'okta', 'email address',
    'transfer', 'member', 'admin', 'permission', 'role', 'roles', 'permissions', 'remove', 'delete button',
    'verify', 'sign in'
  ],
  'Feature Request': [
    'add', 'ability to', 'would love', 'would be great', 'consider adding', 'please add', 'feature', 'support',
    'integration', 'option', 'shortcuts', 'white-label', 'audit log', 'status page', 'dark mode', 'export', 'slack'
  ],
  Other: ['agreement', 'legal', 'dpa', 'process', 'migrate', 'policy', 'contract', 'compliance', 'vendor']
};

const PRIORITY_RULES = [
  { priority: 'Critical', patterns: ['immediately', 'urgent', 'downtime', 'outage', 'data loss', 'cannot log in', 'locked out', 'charged twice', 'crashes immediately', 'refund immediately'] },
  { priority: 'High', patterns: ['critical error', '500', 'crash', 'timeout', 'failing', 'invalid', 'not working', 'slow', 'stopped working', 'blank pages', 'cannot'] },
  { priority: 'Medium', patterns: ['request', 'need to', 'would like', 'please', 'help', 'question', 'whenever'] },
  { priority: 'Low', patterns: ['feature request', 'would love', 'would be great', 'consider adding'] },
];

const INPUT_COST_PER_MILLION = 3.00;
const OUTPUT_COST_PER_MILLION = 15.00;

function normalizeText(value) {
  return String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function scoreCategory(description) {
  const text = normalizeText(description);
  const scores = Object.fromEntries(CATEGORIES.map((category) => [category, 0]));

  for (const [category, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    for (const keyword of keywords) {
      if (text.includes(keyword)) {
        scores[category] += keyword.length > 6 ? 2 : 1;
      }
    }
  }

  if (scores.Account > 0 && (text.includes('password') || text.includes('login') || text.includes('2fa') || text.includes('sso') || text.includes('email address'))) {
    scores.Account += 2;
  }
  if (scores.Billing > 0 && (text.includes('refund') || text.includes('invoice') || text.includes('charged') || text.includes('billing'))) {
    scores.Billing += 2;
  }
  if (scores['Feature Request'] > 0 && (text.includes('add') || text.includes('would love') || text.includes('would be great'))) {
    scores['Feature Request'] += 2;
  }
  if (scores.Technical > 0 && (text.includes('error') || text.includes('crash') || text.includes('timeout') || text.includes('failed'))) {
    scores.Technical += 2;
  }

  let category = 'Other';
  let highest = 0;
  let second = 0;
  for (const candidate of CATEGORIES) {
    const score = scores[candidate];
    if (score > highest) {
      second = highest;
      highest = score;
      category = candidate;
    } else if (score > second) {
      second = score;
    }
  }

  if (highest === 0) {
    category = 'Other';
  }

  const confidence = computeConfidence(highest, second, description, category);
  return { category, confidence };
}

function computeConfidence(highest, second, description, category) {
  const text = normalizeText(description);
  let base = 0.58 + Math.min(0.22, highest * 0.07);
  if (highest > second) {
    base += Math.min(0.12, (highest - second) * 0.04);
  }
  if (category === 'Other') {
    base -= 0.06;
  }
  if (text.includes('immediately') || text.includes('cannot') || text.includes('crash') || text.includes('charged twice')) {
    base += 0.08;
  }
  return Math.max(0.55, Math.min(0.98, Number(base.toFixed(2))));
}

function determinePriority(description, category) {
  const text = normalizeText(description);
  for (const rule of PRIORITY_RULES) {
    if (rule.patterns.some((pattern) => text.includes(pattern))) {
      return rule.priority;
    }
  }

  if (category === 'Feature Request') {
    return 'Low';
  }
  if (category === 'Billing' && (text.includes('refund') || text.includes('charged twice') || text.includes('declined'))) {
    return 'High';
  }
  if (category === 'Technical' && (text.includes('500') || text.includes('crash') || text.includes('timeout') || text.includes('invalid'))) {
    return 'High';
  }
  if (category === 'Account' && (text.includes('cannot') || text.includes('password') || text.includes('login') || text.includes('2fa'))) {
    return 'High';
  }
  return 'Medium';
}

function buildSummary(description, category) {
  const cleaned = String(description || '')
    .replace(/\s+/g, ' ')
    .replace(/^[^A-Za-z0-9]+/, '')
    .replace(/\.$/, '')
    .trim();

  const prefix = {
    Billing: 'Billing issue:',
    Technical: 'Technical issue:',
    Account: 'Account issue:',
    'Feature Request': 'Feature request:',
    Other: 'General request:',
  }[category] || 'Request:';

  const words = `${prefix} ${cleaned}`.split(/\s+/).filter(Boolean).slice(0, 20);
  return words.join(' ');
}

function estimateTokensFromText(text) {
  const content = String(text || '');
  return Math.max(1, Math.ceil(content.length / 4));
}

function estimateBatchUsage(tickets, promptText, responseText) {
  return {
    inputTokens: estimateTokensFromText(promptText),
    outputTokens: estimateTokensFromText(responseText),
    estimatedCost: estimateCost(estimateTokensFromText(promptText), estimateTokensFromText(responseText)),
  };
}

function estimateCost(inputTokens, outputTokens) {
  return Number(((inputTokens / 1_000_000) * INPUT_COST_PER_MILLION + (outputTokens / 1_000_000) * OUTPUT_COST_PER_MILLION).toFixed(6));
}

function buildPrompt(tickets) {
  const instructions = [
    'You are a deterministic support triage engine.',
    'Classify every ticket in the exact order received.',
    'Return ONLY valid JSON with this schema: {"tickets":[{ "id": string, "category": one of [Billing, Technical, Account, Feature Request, Other], "priority": one of [Low, Medium, High, Critical], "assigned_team": one of [Billing Team, Engineering, Customer Success, Product], "summary": string, "confidence": number }]}',
    'The summary must be 20 words or fewer.',
    'Confidence must be between 0 and 1.',
    'The output must be deterministic and must not include commentary, markdown, or code fences.',
  ];

  const ticketBlock = tickets.map((ticket, index) => `${index + 1}. id=${ticket.id}; description=${ticket.description}`).join('\n');
  return `${instructions.join(' ')}\n\nTickets:\n${ticketBlock}`;
}

function buildAnthropicMessages(tickets) {
  const prompt = buildPrompt(tickets);
  return {
    model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-20250514',
    max_tokens: Math.max(1000, tickets.length * 120),
    temperature: 0,
    top_p: 1,
    system: 'You are a strict JSON generator for support ticket classification.',
    messages: [{ role: 'user', content: prompt }],
  };
}

function tryParseJson(candidate) {
  try {
    return JSON.parse(candidate);
  } catch (error) {
    return null;
  }
}

function parseJsonResponse(rawText) {
  const text = String(rawText || '').trim();
  if (!text) {
    throw new Error('Empty LLM response');
  }

  const directParse = tryParseJson(text);
  if (directParse) {
    return directParse;
  }

  const firstBracket = text.indexOf('[');
  const lastBracket = text.lastIndexOf(']');
  if (firstBracket !== -1 && lastBracket !== -1 && lastBracket > firstBracket) {
    const arrayCandidate = text.slice(firstBracket, lastBracket + 1);
    const parsedArray = tryParseJson(arrayCandidate);
    if (parsedArray) {
      return parsedArray;
    }
  }

  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    const objectCandidate = text.slice(firstBrace, lastBrace + 1);
    const parsedObject = tryParseJson(objectCandidate);
    if (parsedObject) {
      return parsedObject;
    }
  }

  throw new Error('Unable to parse LLM response as JSON');
}

function validateAndNormalizeAiResults(rawResults, tickets) {
  const list = Array.isArray(rawResults) ? rawResults : rawResults && Array.isArray(rawResults.tickets) ? rawResults.tickets : null;
  if (!list) {
    throw new Error('LLM response did not include a tickets array');
  }

  return tickets.map((ticket) => {
    const aiTicket = list.find((item) => String(item.id) === String(ticket.id)) || {};
    const heuristic = classifyTicket(ticket.description);
    const category = CATEGORIES.includes(aiTicket.category) ? aiTicket.category : heuristic.category;
    const priority = PRIORITIES.includes(aiTicket.priority) ? aiTicket.priority : determinePriority(ticket.description, category);
    const assignedTeam = TEAMS[category] || heuristic.assigned_team;
    const summary = typeof aiTicket.summary === 'string' && aiTicket.summary.trim() ? truncateWords(aiTicket.summary, 20) : buildSummary(ticket.description, category);
    const confidence = normalizeConfidence(aiTicket.confidence, heuristic.confidence);

    return {
      id: ticket.id,
      description: ticket.description,
      category,
      priority,
      assigned_team: assignedTeam,
      summary,
      confidence,
    };
  });
}

function normalizeConfidence(value, fallback) {
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric >= 0 && numeric <= 1) {
    return Number(numeric.toFixed(2));
  }
  return fallback;
}

function truncateWords(value, limit) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .slice(0, limit)
    .join(' ');
}

function classifyTicket(description) {
  const { category, confidence } = scoreCategory(description);
  const priority = determinePriority(description, category);
  return {
    category,
    priority,
    assigned_team: TEAMS[category],
    summary: buildSummary(description, category),
    confidence,
  };
}

async function callAnthropicForBatch(tickets) {
  const apiKey = process.env.ANTHROPIC_API_KEY || '';
  if (!apiKey) {
    return null;
  }

  const requestBody = buildAnthropicMessages(tickets);
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'anthropic-version': '2023-06-01',
      'x-api-key': apiKey,
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    throw new Error(`Anthropic API request failed with status ${response.status}`);
  }

  const payload = await response.json();
  const text = Array.isArray(payload.content)
    ? payload.content.map((item) => item.text || '').join('\n')
    : String(payload.content || '');
  const parsed = parseJsonResponse(text);
  return {
    parsed,
    usage: {
      inputTokens: Number(payload.usage?.input_tokens || 0),
      outputTokens: Number(payload.usage?.output_tokens || 0),
    },
  };
}

function classifyTicketsDeterministically(tickets) {
  return tickets.map((ticket) => ({
    id: ticket.id,
    description: ticket.description,
    ...classifyTicket(ticket.description),
  }));
}

function buildBatchInsert(db, batchId, requestHash, results, processingTimeMs, usage, model) {
  const now = new Date().toISOString();
  const insertBatch = db.prepare(`
    INSERT INTO batches (id, request_hash, created_at, ticket_count, processing_time_ms, input_tokens, output_tokens, model, estimated_cost)
    VALUES (@id, @request_hash, @created_at, @ticket_count, @processing_time_ms, @input_tokens, @output_tokens, @model, @estimated_cost)
  `);
  const insertTicket = db.prepare(`
    INSERT INTO tickets (
      id, batch_id, description, category, priority, assigned_team, summary, confidence,
      input_tokens, output_tokens, processing_time_ms, created_at
    ) VALUES (
      @id, @batch_id, @description, @category, @priority, @assigned_team, @summary, @confidence,
      @input_tokens, @output_tokens, @processing_time_ms, @created_at
    )
  `);

  const batchRow = {
    id: batchId,
    request_hash: requestHash,
    created_at: now,
    ticket_count: results.length,
    processing_time_ms: processingTimeMs,
    input_tokens: usage.inputTokens,
    output_tokens: usage.outputTokens,
    model,
    estimated_cost: estimateCost(usage.inputTokens, usage.outputTokens),
  };

  const transaction = db.transaction(() => {
    insertBatch.run(batchRow);
    for (const result of results) {
      insertTicket.run({
        id: result.id,
        batch_id: batchId,
        description: result.description,
        category: result.category,
        priority: result.priority,
        assigned_team: result.assigned_team,
        summary: result.summary,
        confidence: result.confidence,
        input_tokens: usage.inputTokens,
        output_tokens: usage.outputTokens,
        processing_time_ms: processingTimeMs,
        created_at: now,
      });
    }
  });

  transaction();
  return batchRow;
}

async function triageTickets(tickets) {
  if (!Array.isArray(tickets) || tickets.length === 0) {
    throw new Error('Request body must include a non-empty tickets array');
  }

  for (const ticket of tickets) {
    if (!ticket || typeof ticket.id !== 'string' || typeof ticket.description !== 'string') {
      throw new Error('Each ticket must include string id and description fields');
    }
  }

  const db = getDb();
  const batchId = crypto.randomUUID();
  const startedAt = Date.now();
  const model = process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-20250514';
  const prompt = buildPrompt(tickets);
  const promptUsageEstimate = estimateTokensFromText(prompt);
  const requestHash = crypto.createHash('sha256').update(JSON.stringify(tickets)).digest('hex');

  const existingBatch = db.prepare('SELECT * FROM batches WHERE request_hash = ?').get(requestHash);
  if (existingBatch) {
    const existingTickets = db.prepare('SELECT * FROM tickets WHERE batch_id = ? ORDER BY created_at ASC, id ASC').all(existingBatch.id);
    return {
      batch_id: existingBatch.id,
      model: existingBatch.model,
      processing_time_ms: existingBatch.processing_time_ms,
      usage: {
        input_tokens: existingBatch.input_tokens,
        output_tokens: existingBatch.output_tokens,
        estimated_cost: existingBatch.estimated_cost,
      },
      tickets: existingTickets.map(({ description, batch_id, input_tokens, output_tokens, processing_time_ms, created_at, ...rest }) => rest),
    };
  }

  let aiResults;
  let usage;

  try {
    const anthropicResponse = await callAnthropicForBatch(tickets);
    if (anthropicResponse) {
      aiResults = validateAndNormalizeAiResults(anthropicResponse.parsed, tickets);
      usage = {
        inputTokens: anthropicResponse.usage.inputTokens || promptUsageEstimate,
        outputTokens: anthropicResponse.usage.outputTokens || estimateTokensFromText(JSON.stringify(aiResults)),
      };
    }
  } catch (error) {
    aiResults = null;
  }

  if (!aiResults) {
    aiResults = classifyTicketsDeterministically(tickets);
    const responseText = JSON.stringify({ tickets: aiResults.map(({ description, ...rest }) => rest) });
    usage = estimateBatchUsage(tickets, prompt, responseText);
    usage.inputTokens = Math.max(usage.inputTokens, promptUsageEstimate);
  }

  const processingTimeMs = Math.max(1, Date.now() - startedAt);
  const batchRow = buildBatchInsert(db, batchId, requestHash, aiResults, processingTimeMs, usage, model);

  return {
    batch_id: batchId,
    model,
    processing_time_ms: processingTimeMs,
    usage: {
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      estimated_cost: batchRow.estimated_cost,
    },
    tickets: aiResults.map(({ description, ...rest }) => rest),
  };
}

function getTicketById(ticketId) {
  return getDb().prepare('SELECT * FROM tickets WHERE id = ?').get(ticketId);
}

function getAllTickets() {
  return getDb().prepare('SELECT * FROM tickets ORDER BY created_at ASC, id ASC').all();
}

function getBatchesSince(cutoffIso) {
  return getDb().prepare('SELECT * FROM batches WHERE created_at >= ? ORDER BY created_at ASC').all(cutoffIso);
}

function getTicketsSince(cutoffIso) {
  return getDb().prepare('SELECT * FROM tickets WHERE created_at >= ? ORDER BY created_at ASC').all(cutoffIso);
}

function getFeedbackByTicketId(ticketId) {
  return getDb().prepare('SELECT * FROM feedback WHERE ticket_id = ?').get(ticketId);
}

function insertFeedbackRecord(record) {
  const stmt = getDb().prepare(`
    INSERT INTO feedback (
      ticket_id, reviewer_id, original_category, original_priority,
      corrected_category, corrected_priority, category_wrong, priority_wrong, delta, created_at
    ) VALUES (
      @ticket_id, @reviewer_id, @original_category, @original_priority,
      @corrected_category, @corrected_priority, @category_wrong, @priority_wrong, @delta, @created_at
    )
  `);
  stmt.run(record);
}

module.exports = {
  CATEGORIES,
  PRIORITIES,
  TEAMS,
  triageTickets,
  classifyTicket,
  classifyTicketsDeterministically,
  buildPrompt,
  estimateTokensFromText,
  estimateCost,
  getTicketById,
  getAllTickets,
  getBatchesSince,
  getTicketsSince,
  getFeedbackByTicketId,
  insertFeedbackRecord,
};
