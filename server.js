const express = require('express');
require('dotenv').config();

const { getDb } = require('./db');
const { triageTickets, getBatchesSince, getTicketsSince } = require('./triage.service');
const { submitFeedback } = require('./feedback.service');
const { buildAccuracyReport } = require('./accuracy.service');

const app = express();

app.use(express.json({ limit: '1mb' }));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.post('/triage', async (req, res, next) => {
  try {
    const result = await triageTickets(req.body?.tickets || req.body);
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
});

app.get('/triage/stats', (_req, res, next) => {
  try {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const batches = getBatchesSince(cutoff);
    const tickets = getTicketsSince(cutoff);
    const totalTickets = tickets.length;
    const totalBatches = batches.length;
    const averageProcessingTimeMs = totalBatches
      ? Number((batches.reduce((sum, batch) => sum + batch.processing_time_ms, 0) / totalBatches).toFixed(2))
      : 0;
    const estimatedCost = Number(batches.reduce((sum, batch) => sum + Number(batch.estimated_cost || 0), 0).toFixed(6));
    const categoryCounts = tickets.reduce((acc, ticket) => {
      acc[ticket.category] = (acc[ticket.category] || 0) + 1;
      return acc;
    }, {});

    const distribution = Object.entries(categoryCounts)
      .map(([category, count]) => ({
        category,
        count,
        percentage: totalTickets ? Number(((count / totalTickets) * 100).toFixed(2)) : 0,
      }))
      .sort((left, right) => right.count - left.count || left.category.localeCompare(right.category));

    res.json({
      window_hours: 24,
      total_tickets_processed: totalTickets,
      total_batches_processed: totalBatches,
      average_processing_time_ms: averageProcessingTimeMs,
      estimated_cost_last_24_hours: estimatedCost,
      category_distribution: distribution,
    });
  } catch (error) {
    next(error);
  }
});

app.post('/triage/:id/feedback', (req, res, next) => {
  try {
    const result = submitFeedback({
      ticketId: req.params.id,
      correctedCategory: req.body?.corrected_category,
      correctedPriority: req.body?.corrected_priority,
      reviewerId: req.body?.reviewer_id,
    });

    res.status(201).json({
      ticket_id: result.ticket_id,
      reviewer_id: result.reviewer_id,
      original_category: result.original_category,
      original_priority: result.original_priority,
      corrected_category: result.corrected_category,
      corrected_priority: result.corrected_priority,
      delta: result.delta,
      category_wrong: Boolean(result.category_wrong),
      priority_wrong: Boolean(result.priority_wrong),
      created_at: result.created_at,
    });
  } catch (error) {
    next(error);
  }
});

app.get('/triage/accuracy', (_req, res, next) => {
  try {
    res.json(buildAccuracyReport());
  } catch (error) {
    next(error);
  }
});

app.use((error, _req, res, _next) => {
  const status = error.statusCode || error.status || 400;
  res.status(status).json({
    error: error.message || 'Unexpected error',
  });
});

function startServer(port = Number(process.env.PORT || 3000)) {
  getDb();
  return app.listen(port, () => {
    // eslint-disable-next-line no-console
    console.log(`AI triage service listening on port ${port}`);
  });
}

if (require.main === module) {
  startServer();
}

module.exports = {
  app,
  startServer,
};
