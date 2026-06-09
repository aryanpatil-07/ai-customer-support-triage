const { getDb } = require('./db');
const { getTicketById, getFeedbackByTicketId } = require('./triage.service');

const VALID_CATEGORIES = new Set(['Billing', 'Technical', 'Account', 'Feature Request', 'Other']);
const VALID_PRIORITIES = new Set(['Low', 'Medium', 'High', 'Critical']);

function determineDelta(originalCategory, originalPriority, correctedCategory, correctedPriority) {
  const categoryWrong = originalCategory !== correctedCategory ? 1 : 0;
  const priorityWrong = originalPriority !== correctedPriority ? 1 : 0;

  let delta = 'none';
  if (categoryWrong && priorityWrong) {
    delta = 'both';
  } else if (categoryWrong) {
    delta = 'category';
  } else if (priorityWrong) {
    delta = 'priority';
  }

  return { categoryWrong, priorityWrong, delta };
}

function submitFeedback({ ticketId, correctedCategory, correctedPriority, reviewerId }) {
  if (!ticketId || !correctedCategory || !correctedPriority || !reviewerId) {
    throw new Error('ticketId, correctedCategory, correctedPriority, and reviewerId are required');
  }

  if (!VALID_CATEGORIES.has(correctedCategory)) {
    const error = new Error('corrected_category must be one of Billing, Technical, Account, Feature Request, Other');
    error.statusCode = 400;
    throw error;
  }

  if (!VALID_PRIORITIES.has(correctedPriority)) {
    const error = new Error('corrected_priority must be one of Low, Medium, High, Critical');
    error.statusCode = 400;
    throw error;
  }

  const ticket = getTicketById(ticketId);
  if (!ticket) {
    const error = new Error(`Ticket ${ticketId} not found`);
    error.statusCode = 404;
    throw error;
  }

  const existingFeedback = getFeedbackByTicketId(ticketId);
  if (existingFeedback) {
    const error = new Error(`Feedback already exists for ticket ${ticketId}`);
    error.statusCode = 409;
    throw error;
  }

  const { categoryWrong, priorityWrong, delta } = determineDelta(
    ticket.category,
    ticket.priority,
    correctedCategory,
    correctedPriority,
  );

  const createdAt = new Date().toISOString();
  const record = {
    ticket_id: ticketId,
    reviewer_id: reviewerId,
    original_category: ticket.category,
    original_priority: ticket.priority,
    corrected_category: correctedCategory,
    corrected_priority: correctedPriority,
    category_wrong: categoryWrong,
    priority_wrong: priorityWrong,
    delta,
    created_at: createdAt,
  };

  getDb().prepare(`
    INSERT INTO feedback (
      ticket_id, reviewer_id, original_category, original_priority,
      corrected_category, corrected_priority, category_wrong, priority_wrong, delta, created_at
    ) VALUES (
      @ticket_id, @reviewer_id, @original_category, @original_priority,
      @corrected_category, @corrected_priority, @category_wrong, @priority_wrong, @delta, @created_at
    )
  `).run(record);

  return record;
}

module.exports = {
  determineDelta,
  submitFeedback,
};
