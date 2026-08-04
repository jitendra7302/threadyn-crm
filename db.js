const { Pool } = require("pg");

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function createUser(email, passwordHash, businessName) {
  const result = await pool.query(
    "INSERT INTO users (email, password_hash, business_name) VALUES ($1, $2, $3) RETURNING *",
    [email.toLowerCase().trim(), passwordHash, businessName || ""]
  );
  const user = result.rows[0];
  await pool.query("INSERT INTO tenant_settings (user_id) VALUES ($1)", [user.id]);
  return user;
}

async function getUserByEmail(email) {
  const result = await pool.query("SELECT * FROM users WHERE email = $1", [email.toLowerCase().trim()]);
  return result.rows[0];
}

async function getUserById(id) {
  const result = await pool.query("SELECT * FROM users WHERE id = $1", [id]);
  return result.rows[0];
}

async function getUserByPhoneNumberId(phoneNumberId) {
  const result = await pool.query(
    "SELECT u.* FROM users u JOIN tenant_settings t ON t.user_id = u.id WHERE t.phone_number_id = $1",
    [phoneNumberId]
  );
  return result.rows[0];
}

function mapSettingsRow(row) {
  if (!row) return null;
  return {
    whatsappToken: row.whatsapp_token,
    phoneNumberId: row.phone_number_id,
    verifyToken: row.verify_token,
    geminiApiKey: row.gemini_api_key,
    businessDomain: row.business_domain,
    aiSystemPrompt: row.ai_system_prompt,
    businessQuestions: row.business_questions || [],
    knowledgeBase: row.knowledge_base,
    preconditionWebhookUrl: row.precondition_webhook_url,
    minProfileCompletionPercent: row.min_profile_completion_percent,
    requireAadharVerification: row.require_aadhar_verification,
    requireSelfieVerification: row.require_selfie_verification,
    availableSlots: row.available_slots || [],
    requiredFields: row.required_fields || [],
  };
}

async function getSettings(userId) {
  const result = await pool.query("SELECT * FROM tenant_settings WHERE user_id = $1", [userId]);
  return mapSettingsRow(result.rows[0]);
}

const SETTINGS_COLUMN_MAP = {
  whatsappToken: "whatsapp_token",
  phoneNumberId: "phone_number_id",
  verifyToken: "verify_token",
  geminiApiKey: "gemini_api_key",
  businessDomain: "business_domain",
  aiSystemPrompt: "ai_system_prompt",
  businessQuestions: "business_questions",
  knowledgeBase: "knowledge_base",
  preconditionWebhookUrl: "precondition_webhook_url",
  minProfileCompletionPercent: "min_profile_completion_percent",
  requireAadharVerification: "require_aadhar_verification",
  requireSelfieVerification: "require_selfie_verification",
  availableSlots: "available_slots",
  requiredFields: "required_fields",
};

const JSON_FIELDS = new Set(["businessQuestions", "availableSlots", "requiredFields"]);

async function updateSettings(userId, fields) {
  const setClauses = [];
  const values = [];
  let i = 1;

  for (const [key, value] of Object.entries(fields)) {
    const column = SETTINGS_COLUMN_MAP[key];
    if (!column) continue;
    setClauses.push(`${column} = $${i}`);
    values.push(JSON_FIELDS.has(key) ? JSON.stringify(value) : value);
    i++;
  }

  if (!setClauses.length) return getSettings(userId);

  values.push(userId);
  await pool.query(`UPDATE tenant_settings SET ${setClauses.join(", ")} WHERE user_id = $${i}`, values);
  return getSettings(userId);
}

function mapLeadRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    phone: row.phone,
    name: row.name,
    email: row.email,
    status: row.status,
    subscriptionPlan: row.subscription_plan,
    quotationAmount: row.quotation_amount ? Number(row.quotation_amount) : null,
    tags: row.tags || [],
    notes: row.notes || "",
    currentQuestion: row.current_question,
    pendingSlotOffer: row.pending_slot_offer,
    lastInboundAt: row.last_inbound_at,
    lastOutboundAt: row.last_outbound_at,
    followUpStage: row.follow_up_stage,
    createdAt: row.created_at,
  };
}

async function getOrCreateLead(userId, phone) {
  const existing = await pool.query("SELECT * FROM leads WHERE user_id = $1 AND phone = $2", [userId, phone]);
  if (existing.rows[0]) return mapLeadRow(existing.rows[0]);

  const inserted = await pool.query(
    "INSERT INTO leads (user_id, phone) VALUES ($1, $2) RETURNING *",
    [userId, phone]
  );
  return mapLeadRow(inserted.rows[0]);
}

async function getLead(userId, phone) {
  const result = await pool.query("SELECT * FROM leads WHERE user_id = $1 AND phone = $2", [userId, phone]);
  return mapLeadRow(result.rows[0]);
}

async function getLeadWithHistory(userId, phone) {
  const lead = await getLead(userId, phone);
  if (!lead) return null;
  const history = await getMessageHistory(lead.id);
  return { ...lead, history };
}

async function getAllLeads(userId) {
  const result = await pool.query(
    "SELECT * FROM leads WHERE user_id = $1 ORDER BY last_inbound_at DESC",
    [userId]
  );
  return result.rows.map(mapLeadRow);
}

const LEAD_COLUMN_MAP = {
  name: "name",
  email: "email",
  status: "status",
  subscriptionPlan: "subscription_plan",
  quotationAmount: "quotation_amount",
  tags: "tags",
  notes: "notes",
  currentQuestion: "current_question",
  pendingSlotOffer: "pending_slot_offer",
  followUpStage: "follow_up_stage",
};
const LEAD_JSON_FIELDS = new Set(["tags", "pendingSlotOffer"]);

async function updateLeadFields(userId, phone, fields) {
  const setClauses = [];
  const values = [];
  let i = 1;

  for (const [key, value] of Object.entries(fields)) {
    const column = LEAD_COLUMN_MAP[key];
    if (!column) continue;
    setClauses.push(`${column} = $${i}`);
    values.push(LEAD_JSON_FIELDS.has(key) && value !== null ? JSON.stringify(value) : value);
    i++;
  }
  if (!setClauses.length) return getLead(userId, phone);

  values.push(userId, phone);
  await pool.query(
    `UPDATE leads SET ${setClauses.join(", ")} WHERE user_id = $${i} AND phone = $${i + 1}`,
    values
  );
  return getLead(userId, phone);
}

async function getMessageHistory(leadId) {
  const result = await pool.query("SELECT * FROM messages WHERE lead_id = $1 ORDER BY at ASC", [leadId]);
  return result.rows.map((r) => ({ direction: r.direction, text: r.text, at: r.at }));
}

async function addInboundMessage(userId, phone, text) {
  const lead = await getOrCreateLead(userId, phone);
  await pool.query("INSERT INTO messages (lead_id, direction, text) VALUES ($1, 'in', $2)", [lead.id, text]);
  await pool.query(
    "UPDATE leads SET last_inbound_at = now(), follow_up_stage = 0 WHERE id = $1",
    [lead.id]
  );
}

async function addOutboundMessage(userId, phone, text) {
  const lead = await getLead(userId, phone);
  await pool.query("INSERT INTO messages (lead_id, direction, text) VALUES ($1, 'out', $2)", [lead.id, text]);
  await pool.query("UPDATE leads SET last_outbound_at = now() WHERE id = $1", [lead.id]);
}

async function getLeadsForFollowUp(followUpRules) {
  const result = await pool.query(
    `SELECT l.*, u.id as owner_id FROM leads l
     JOIN users u ON u.id = l.user_id
     WHERE l.status NOT IN ('converted', 'closed')`
  );

  const now = Date.now();
  const due = [];
  for (const row of result.rows) {
    const lead = mapLeadRow(row);
    lead.userId = row.owner_id;
    const nextStageIndex = lead.followUpStage || 0;
    const rule = followUpRules[nextStageIndex];
    if (!rule) continue;
    const hoursSinceInbound = (now - new Date(lead.lastInboundAt).getTime()) / (1000 * 60 * 60);
    if (hoursSinceInbound >= rule.afterHours) due.push({ lead, rule });
  }
  return due;
}

async function markFollowUpSent(leadId, stage) {
  await pool.query("UPDATE leads SET follow_up_stage = $1 WHERE id = $2", [stage, leadId]);
}

function mapCallRow(row) {
  return {
    id: row.id,
    phone: row.phone,
    leadName: row.lead_name,
    day: row.day,
    time: row.time,
    status: row.status,
    createdAt: row.created_at,
  };
}

async function createScheduledCall(userId, phone, leadName, slot) {
  const result = await pool.query(
    "INSERT INTO scheduled_calls (user_id, phone, lead_name, day, time) VALUES ($1, $2, $3, $4, $5) RETURNING *",
    [userId, phone, leadName || "Unknown", slot.day, slot.time]
  );
  return mapCallRow(result.rows[0]);
}

async function getAllScheduledCalls(userId) {
  const result = await pool.query(
    "SELECT * FROM scheduled_calls WHERE user_id = $1 ORDER BY created_at DESC",
    [userId]
  );
  return result.rows.map(mapCallRow);
}

async function updateScheduledCall(userId, id, fields) {
  const allowed = { status: "status", day: "day", time: "time" };
  const setClauses = [];
  const values = [];
  let i = 1;
  for (const [key, value] of Object.entries(fields)) {
    const column = allowed[key];
    if (!column) continue;
    setClauses.push(`${column} = $${i}`);
    values.push(value);
    i++;
  }
  if (!setClauses.length) return null;
  values.push(userId, id);
  const result = await pool.query(
    `UPDATE scheduled_calls SET ${setClauses.join(", ")} WHERE user_id = $${i} AND id = $${i + 1} RETURNING *`,
    values
  );
  return mapCallRow(result.rows[0]);
}

const FIELD_LABELS = {
  name: "Name",
  email: "Email",
  subscriptionPlan: "Subscription Plan",
  quotationAmount: "Quotation Amount",
  notes: "Notes",
  tags: "Tags",
};

async function getProfileCompleteness(userId, lead) {
  const settings = await getSettings(userId);
  const requiredFields = settings.requiredFields || [];
  if (!requiredFields.length) return { percent: 100, missingFields: [] };

  const missingFields = [];
  for (const field of requiredFields) {
    const value = lead[field];
    const isEmpty =
      value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
    if (isEmpty) missingFields.push({ key: field, label: FIELD_LABELS[field] || field });
  }

  const percent = Math.round(((requiredFields.length - missingFields.length) / requiredFields.length) * 100);
  return { percent, missingFields };
}

async function importLeadsFromRows(userId, rows) {
  let created = 0;
  let updated = 0;

  for (const row of rows) {
    const phone = (row.phone || row.Phone || "").replace(/\D/g, "");
    if (!phone) continue;

    const existing = await getLead(userId, phone);
    const fields = {
      name: row.name || row.Name || null,
      email: row.email || row.Email || null,
      status: row.status || row.Status || "new_lead",
      subscriptionPlan: row.subscriptionPlan || row["Subscription Plan"] || null,
      quotationAmount: Number(row.quotationAmount || row["Quotation Amount"]) || null,
      notes: row.notes || row.Notes || "",
    };

    if (existing) {
      await updateLeadFields(userId, phone, fields);
      updated++;
    } else {
      await pool.query(
        `INSERT INTO leads (user_id, phone, name, email, status, subscription_plan, quotation_amount, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [userId, phone, fields.name, fields.email, fields.status, fields.subscriptionPlan, fields.quotationAmount, fields.notes]
      );
      created++;
    }
  }

  return { created, updated };
}

async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      business_name TEXT,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS tenant_settings (
      user_id INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      whatsapp_token TEXT,
      phone_number_id TEXT UNIQUE,
      verify_token TEXT,
      gemini_api_key TEXT,
      business_domain TEXT DEFAULT 'general',
      ai_system_prompt TEXT DEFAULT 'You are a helpful assistant.',
      business_questions JSONB DEFAULT '[]',
      knowledge_base TEXT DEFAULT '',
      precondition_webhook_url TEXT DEFAULT '',
      min_profile_completion_percent INT DEFAULT 70,
      require_aadhar_verification BOOLEAN DEFAULT false,
      require_selfie_verification BOOLEAN DEFAULT false,
      available_slots JSONB DEFAULT '[]',
      required_fields JSONB DEFAULT '["name","email"]'
    );

    CREATE TABLE IF NOT EXISTS leads (
      id SERIAL PRIMARY KEY,
      user_id INT REFERENCES users(id) ON DELETE CASCADE,
      phone TEXT NOT NULL,
      name TEXT,
      email TEXT,
      status TEXT DEFAULT 'new_lead',
      subscription_plan TEXT,
      quotation_amount NUMERIC,
      tags JSONB DEFAULT '[]',
      notes TEXT DEFAULT '',
      current_question TEXT DEFAULT 'start',
      pending_slot_offer JSONB,
      last_inbound_at TIMESTAMPTZ DEFAULT now(),
      last_outbound_at TIMESTAMPTZ,
      follow_up_stage INT DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT now(),
      UNIQUE(user_id, phone)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id SERIAL PRIMARY KEY,
      lead_id INT REFERENCES leads(id) ON DELETE CASCADE,
      direction TEXT,
      text TEXT,
      at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS scheduled_calls (
      id SERIAL PRIMARY KEY,
      user_id INT REFERENCES users(id) ON DELETE CASCADE,
      phone TEXT,
      lead_name TEXT,
      day TEXT,
      time TEXT,
      status TEXT DEFAULT 'pending',
      created_at TIMESTAMPTZ DEFAULT now()
    );
  `);

  console.log("✅ Database initialized");
}

module.exports = {
  createUser,
  getUserByEmail,
  getUserById,
  getUserByPhoneNumberId,
  getOrCreateLead,
  getLead,
  getLeadWithHistory,
  getAllLeads,
  updateLeadFields,
  getMessageHistory,
  addInboundMessage,
  addOutboundMessage,
  getLeadsForFollowUp,
  markFollowUpSent,
  createScheduledCall,
  getAllScheduledCalls,
  updateScheduledCall,
  getSettings,
  updateSettings,
  getProfileCompleteness,
  importLeadsFromRows,
  initializeDatabase,
  pool,
};
