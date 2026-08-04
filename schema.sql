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
  ai_system_prompt TEXT DEFAULT 'You are a helpful assistant. Reply in the user''s language.',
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
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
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
  lead_id INT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  direction TEXT NOT NULL,
  text TEXT NOT NULL,
  at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS scheduled_calls (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  phone TEXT NOT NULL,
  lead_name TEXT,
  day TEXT,
  time TEXT,
  status TEXT DEFAULT 'pending',
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_leads_user_id ON leads(user_id);
CREATE INDEX IF NOT EXISTS idx_leads_phone ON leads(phone);
CREATE INDEX IF NOT EXISTS idx_messages_lead_id ON messages(lead_id);
CREATE INDEX IF NOT EXISTS idx_scheduled_calls_user_id ON scheduled_calls(user_id);
CREATE INDEX IF NOT EXISTS idx_tenant_settings_phone_number_id ON tenant_settings(phone_number_id);
