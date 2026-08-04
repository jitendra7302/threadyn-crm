require("dotenv").config();
const express = require("express");
const path = require("path");
const crypto = require("crypto");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

const db = require("./db");
const { sendTextMessage } = require("./whatsapp");
const { startScheduler, runFollowUpCheck } = require("./scheduler");
const { hashPassword, verifyPassword, issueToken, verifyToken } = require("./auth");
const { enqueueIncomingMessage } = require("./queue");

const { VERIFY_TOKEN, META_APP_SECRET, PORT = 3000, JWT_SECRET } = process.env;

if (!JWT_SECRET) {
  console.error("FATAL: JWT_SECRET is not set. Generate one with: openssl rand -hex 32");
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("FATAL: DATABASE_URL is not set.");
  process.exit(1);
}

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection (server stays alive):", reason);
});
process.on("uncaughtException", (err) => {
  console.error("Uncaught exception (server stays alive):", err);
});

function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

const app = express();

app.use(helmet({ contentSecurityPolicy: false }));

app.use(
  express.json({
    verify: (req, res, buf) => {
      req.rawBody = buf;
    },
  })
);

app.use(express.static(path.join(__dirname, "public")));

const apiLimiter = rateLimit({ windowMs: 60 * 1000, max: 120 });
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20 });
app.use("/api", apiLimiter);

function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Unauthorized" });
  const decoded = verifyToken(token);
  if (!decoded) return res.status(401).json({ error: "Invalid or expired session" });
  req.user = decoded;
  next();
}

function verifyMetaSignature(req) {
  if (!META_APP_SECRET) return true;
  const signature = req.headers["x-hub-signature-256"];
  if (!signature || !req.rawBody) return false;
  const expected = "sha256=" + crypto.createHmac("sha256", META_APP_SECRET).update(req.rawBody).digest("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  } catch {
    return false;
  }
}

app.post(
  "/api/signup",
  authLimiter,
  asyncHandler(async (req, res) => {
    const { email, password, businessName } = req.body;
    if (!email || !password || password.length < 8) {
      return res.status(400).json({ error: "Valid email and password (min 8 characters) required" });
    }
    const existing = await db.getUserByEmail(email);
    if (existing) return res.status(409).json({ error: "An account with this email already exists" });

    const user = await db.createUser(email, hashPassword(password), businessName);
    const token = issueToken(user);
    res.json({ token, email: user.email, businessName: user.business_name });
  })
);

app.post(
  "/api/login",
  authLimiter,
  asyncHandler(async (req, res) => {
    const { email, password } = req.body;
    const user = await db.getUserByEmail(email || "");
    if (!user || !verifyPassword(password || "", user.password_hash)) {
      return res.status(401).json({ error: "Invalid email or password" });
    }
    const token = issueToken(user);
    res.json({ token, email: user.email, businessName: user.business_name });
  })
);

app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  if (mode === "subscribe" && token === VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});
const fs = require("fs");
app.post("/webhook", async (req, res) => {

  fs.writeFileSync(
    "last-webhook.json",
    JSON.stringify(req.body, null, 2)
  );

  console.log("Webhook saved");
  console.log("===== WEBHOOK HIT =====");
  console.log(JSON.stringify(req.body, null, 2));
  
  if (!verifyMetaSignature(req)) {
    return res.sendStatus(401);
  }
  res.sendStatus(200);

  try {
    const entry = req.body.entry?.[0];
    const change = entry?.changes?.[0];
    const message = change?.value?.messages?.[0];
    const contact = change?.value?.contacts?.[0];
    const phoneNumberId = change?.value?.metadata?.phone_number_id;

    if (!message || !phoneNumberId) return;

    const tenant = await db.getUserByPhoneNumberId(phoneNumberId);
    if (!tenant) {
      console.error(`No tenant found for phone_number_id: ${phoneNumberId}`);
      return;
    }

    const settings = await db.getSettings(tenant.id);
    const rawText = extractRawText(message);

    await enqueueIncomingMessage({
      userId: tenant.id,
      whatsappToken: settings.whatsappToken,
      phoneNumberId,
      from: message.from,
      rawText,
      contactName: contact?.profile?.name || null,
    });
  } catch (err) {
    console.error("Webhook error:", err.message);
  }
});

function extractRawText(message) {
  if (message.type === "text") return message.text.body;
  if (message.type === "interactive" && message.interactive?.button_reply) {
    return message.interactive.button_reply.title;
  }
  return "[unsupported message type]";
}

app.get(
  "/api/leads",
  requireAuth,
  asyncHandler(async (req, res) => {
    const leads = await db.getAllLeads(req.user.userId);
    const withCompleteness = await Promise.all(
      leads.map(async (lead) => ({ ...lead, completeness: await db.getProfileCompleteness(req.user.userId, lead) }))
    );
    res.json(withCompleteness);
  })
);

app.get(
  "/api/leads/export",
  requireAuth,
  asyncHandler(async (req, res) => {
    const leads = await db.getAllLeads(req.user.userId);
    const columns = [
      "Phone", "Name", "Email", "Status", "Subscription Plan", "Quotation Amount", "Tags", "Notes", "Created At",
    ];

    function csvEscape(value) {
      const str = value === null || value === undefined ? "" : String(value);
      if (/[",\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
      return str;
    }

    const rows = leads.map((l) =>
      [l.phone, l.name || "", l.email || "", l.status || "", l.subscriptionPlan || "", l.quotationAmount ?? "", (l.tags || []).join("; "), l.notes || "", l.createdAt || ""]
        .map(csvEscape)
        .join(",")
    );

    const csv = [columns.join(","), ...rows].join("\n");
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="leads-export-${Date.now()}.csv"`);
    res.send(csv);
  })
);

app.post(
  "/api/leads/import",
  requireAuth,
  asyncHandler(async (req, res) => {
    const { rows } = req.body;
    if (!Array.isArray(rows)) return res.status(400).json({ error: "rows array required" });
    const result = await db.importLeadsFromRows(req.user.userId, rows);
    res.json({ success: true, ...result });
  })
);

app.get(
  "/api/leads/:phone",
  requireAuth,
  asyncHandler(async (req, res) => {
    const lead = await db.getLeadWithHistory(req.user.userId, req.params.phone);
    if (!lead) return res.status(404).json({ error: "Lead not found" });
    res.json({ ...lead, completeness: await db.getProfileCompleteness(req.user.userId, lead) });
  })
);

app.put(
  "/api/leads/:phone",
  requireAuth,
  asyncHandler(async (req, res) => {
    const allowed = ["name", "email", "status", "subscriptionPlan", "quotationAmount", "tags", "notes"];
    const fields = {};
    for (const key of allowed) if (key in req.body) fields[key] = req.body[key];
    const updated = await db.updateLeadFields(req.user.userId, req.params.phone, fields);
    res.json(updated);
  })
);

app.post(
  "/api/leads/:phone/message",
  requireAuth,
  asyncHandler(async (req, res) => {
    const { text } = req.body;
    const phone = req.params.phone;
    const settings = await db.getSettings(req.user.userId);
    if (!settings.whatsappToken || !settings.phoneNumberId) {
      return res.status(400).json({ error: "WhatsApp is not connected for this account yet" });
    }
    await sendTextMessage(phone, text, settings.whatsappToken, settings.phoneNumberId);
    await db.addOutboundMessage(req.user.userId, phone, text);
    res.json({ success: true });
  })
);

app.post(
  "/api/leads/:phone/send-missing-info",
  requireAuth,
  asyncHandler(async (req, res) => {
    const phone = req.params.phone;
    const lead = await db.getLead(req.user.userId, phone);
    if (!lead) return res.status(404).json({ error: "Lead not found" });

    const { missingFields } = await db.getProfileCompleteness(req.user.userId, lead);
    if (!missingFields.length) return res.json({ success: true, message: "Profile is already complete." });

    const labels = missingFields.map((f) => f.label).join(", ");
    const text = `Hi${lead.name ? " " + lead.name : ""}! Your profile is incomplete — we need: ${labels}. Please reply with these details.`;

    const settings = await db.getSettings(req.user.userId);
    await sendTextMessage(phone, text, settings.whatsappToken, settings.phoneNumberId);
    await db.addOutboundMessage(req.user.userId, phone, text);
    res.json({ success: true, sentText: text });
  })
);

app.get(
  "/api/analytics",
  requireAuth,
  asyncHandler(async (req, res) => {
    const leads = await db.getAllLeads(req.user.userId);
    const statusCounts = {};
    const monthCounts = {};
    const revenueByStatus = {};
    const tagCounts = {};
    let totalQuotation = 0;

    for (const lead of leads) {
      statusCounts[lead.status] = (statusCounts[lead.status] || 0) + 1;
      const month = new Date(lead.createdAt).toLocaleString("en-IN", { month: "short", year: "2-digit" });
      monthCounts[month] = (monthCounts[month] || 0) + 1;
      const amount = Number(lead.quotationAmount) || 0;
      totalQuotation += amount;
      revenueByStatus[lead.status] = (revenueByStatus[lead.status] || 0) + amount;
      (lead.tags || []).forEach((tag) => (tagCounts[tag] = (tagCounts[tag] || 0) + 1));
    }

    const converted = statusCounts["converted"] || 0;
    res.json({
      total: leads.length,
      converted,
      conversionRate: leads.length ? Math.round((converted / leads.length) * 100) : 0,
      totalQuotation,
      statusCounts,
      monthCounts,
      revenueByStatus,
      tagCounts,
    });
  })
);

app.get(
  "/api/settings",
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json(await db.getSettings(req.user.userId));
  })
);

app.put(
  "/api/settings",
  requireAuth,
  asyncHandler(async (req, res) => {
    const allowed = [
      "whatsappToken", "phoneNumberId", "geminiApiKey",
      "businessDomain", "aiSystemPrompt", "businessQuestions", "knowledgeBase",
      "preconditionWebhookUrl", "minProfileCompletionPercent",
      "requireAadharVerification", "requireSelfieVerification",
      "availableSlots", "requiredFields",
    ];
    const fields = {};
    for (const key of allowed) if (key in req.body) fields[key] = req.body[key];
    res.json(await db.updateSettings(req.user.userId, fields));
  })
);

app.get(
  "/api/scheduled-calls",
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json(await db.getAllScheduledCalls(req.user.userId));
  })
);

app.put(
  "/api/scheduled-calls/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const allowed = ["status", "day", "time"];
    const fields = {};
    for (const key of allowed) if (key in req.body) fields[key] = req.body[key];
    res.json(await db.updateScheduledCall(req.user.userId, req.params.id, fields));
  })
);

app.post(
  "/api/test-followup",
  requireAuth,
  asyncHandler(async (req, res) => {
    const log = await runFollowUpCheck();
    res.json({ success: true, log });
  })
);

app.use((req, res) => {
  res.status(404).json({ error: "Not found" });
});

app.use((err, req, res, next) => {
  console.error("Request error:", err.message);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: "Something went wrong. Please try again." });
});

(async () => {
  try {
    await db.initializeDatabase();

    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
      startScheduler();
    });
  } catch (err) {
    console.error("Database initialization failed:", err);
    process.exit(1);
  }
})();
