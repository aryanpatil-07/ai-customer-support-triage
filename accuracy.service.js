const { getDb } = require('./db');

function buildCorrectionPattern(entry) {
  const categoryChanged = entry.original_category !== entry.corrected_category;
  const priorityChanged = entry.original_priority !== entry.corrected_priority;

  if (categoryChanged && priorityChanged) {
    return `Model classified as ${entry.original_category} (${entry.original_priority}), human corrected to ${entry.corrected_category} (${entry.corrected_priority})`;
  }

  if (categoryChanged) {
    return `Model classified as ${entry.original_category}, human corrected to ${entry.corrected_category}`;
  }

  if (priorityChanged) {
    return `Model classified as ${entry.original_category} (${entry.original_priority}), human kept category but corrected priority to ${entry.corrected_priority}`;
  }

  return `Model classified as ${entry.original_category}, human agreed`;
}

function buildAccuracyReport() {
  const db = getDb();
  const entries = db.prepare(`
    SELECT f.*, t.description
    FROM feedback f
    INNER JOIN tickets t ON t.id = f.ticket_id
    ORDER BY f.created_at ASC, f.ticket_id ASC
  `).all();

  const totalReviewed = entries.length;
  const overallCorrect = entries.filter((entry) => entry.category_wrong === 0 && entry.priority_wrong === 0).length;
  const overallPrecision = totalReviewed ? Number(((overallCorrect / totalReviewed) * 100).toFixed(2)) : 0;

  const groups = new Map();
  for (const entry of entries) {
    const key = entry.original_category;
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(entry);
  }

  const categoryReports = {};
  const needsPromptRefinement = [];

  for (const [category, rows] of groups.entries()) {
    const correct = rows.filter((row) => row.category_wrong === 0 && row.priority_wrong === 0).length;
    const precision = rows.length ? Number(((correct / rows.length) * 100).toFixed(2)) : 0;
    const patternCounts = new Map();

    for (const row of rows) {
      const pattern = buildCorrectionPattern(row);
      patternCounts.set(pattern, (patternCounts.get(pattern) || 0) + 1);
    }

    const patterns = [...patternCounts.entries()]
      .map(([pattern, count]) => ({ pattern, count }))
      .sort((left, right) => right.count - left.count || left.pattern.localeCompare(right.pattern));

    categoryReports[category] = {
      total_reviewed: rows.length,
      correct_ai_classifications: correct,
      precision_percent: precision,
      correction_patterns: patterns,
    };

    if (precision < 70) {
      needsPromptRefinement.push({
        category,
        precision_percent: precision,
        total_reviewed: rows.length,
      });
    }
  }

  needsPromptRefinement.sort((left, right) => left.precision_percent - right.precision_percent || right.total_reviewed - left.total_reviewed);

  return {
    generated_at: new Date().toISOString(),
    overall_precision_percent: overallPrecision,
    total_reviewed_tickets: totalReviewed,
    categories: categoryReports,
    needs_prompt_refinement: needsPromptRefinement,
  };
}

module.exports = {
  buildCorrectionPattern,
  buildAccuracyReport,
};
