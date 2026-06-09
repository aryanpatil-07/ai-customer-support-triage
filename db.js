const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
require('dotenv').config();

let dbInstance;

function resolveDatabasePath() {
  const configured = process.env.DATABASE_PATH || './data/triage.sqlite';
  const resolved = path.isAbsolute(configured) ? configured : path.resolve(process.cwd(), configured);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  return resolved;
}

function initializeSchema(db) {
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS batches (
      id TEXT PRIMARY KEY,
      request_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      ticket_count INTEGER NOT NULL,
      processing_time_ms INTEGER NOT NULL,
      input_tokens INTEGER NOT NULL,
      output_tokens INTEGER NOT NULL,
      model TEXT NOT NULL,
      estimated_cost REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT NOT NULL,
      priority TEXT NOT NULL,
      assigned_team TEXT NOT NULL,
      summary TEXT NOT NULL,
      confidence REAL NOT NULL,
      input_tokens INTEGER NOT NULL,
      output_tokens INTEGER NOT NULL,
      processing_time_ms INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (batch_id) REFERENCES batches(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id TEXT NOT NULL UNIQUE,
      reviewer_id TEXT NOT NULL,
      original_category TEXT NOT NULL,
      original_priority TEXT NOT NULL,
      corrected_category TEXT NOT NULL,
      corrected_priority TEXT NOT NULL,
      category_wrong INTEGER NOT NULL,
      priority_wrong INTEGER NOT NULL,
      delta TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_batches_created_at ON batches(created_at);
    CREATE INDEX IF NOT EXISTS idx_tickets_batch_id ON tickets(batch_id);
    CREATE INDEX IF NOT EXISTS idx_tickets_created_at ON tickets(created_at);
    CREATE INDEX IF NOT EXISTS idx_feedback_created_at ON feedback(created_at);
    CREATE INDEX IF NOT EXISTS idx_feedback_original_category ON feedback(original_category);
  `);
}

function getDb() {
  if (!dbInstance) {
    dbInstance = new Database(resolveDatabasePath());
    initializeSchema(dbInstance);
  }
  return dbInstance;
}

function resetDb() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = undefined;
  }
}

module.exports = {
  getDb,
  resetDb,
  resolveDatabasePath,
  initializeSchema,
};
