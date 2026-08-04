const db = require("./db");
const followUpRules = require("./followupRules");
const { sendTextMessage } = require("./whatsapp");
const { sendEmail } = require("./email");

const CHECK_INTERVAL_MS = 15 * 60 * 1000;

async function sendFollowUpForLead(lead, rule) {
  const results = { whatsapp: null, email: null };
  const sendWA = rule.channel === "whatsapp" || rule.channel === "both";
  const sendMail = rule.channel === "email" || rule.channel === "both";

  const settings = await db.getSettings(lead.userId);

  if (sendWA && rule.whatsappMessage && settings.whatsappToken && settings.phoneNumberId) {
    try {
      await sendTextMessage(lead.phone, rule.whatsappMessage, settings.whatsappToken, settings.phoneNumberId);
      await db.addOutboundMessage(lead.userId, lead.phone, rule.whatsappMessage);
      results.whatsapp = "sent";
    } catch (err) {
      results.whatsapp = "failed: " + (err?.response?.data?.error?.message || err.message);
    }
  }

  if (sendMail && rule.emailBody) {
    if (!lead.email) {
      results.email = "skipped: no email on file";
    } else {
      try {
        await sendEmail(lead.email, rule.emailSubject, rule.emailBody);
        results.email = "sent";
      } catch (err) {
        results.email = "failed: " + err.message;
      }
    }
  }

  return results;
}

async function runFollowUpCheck() {
  const dueList = await db.getLeadsForFollowUp(followUpRules);
  const log = [];

  for (const { lead, rule } of dueList) {
    const results = await sendFollowUpForLead(lead, rule);
    await db.markFollowUpSent(lead.id, rule.stage);
    log.push({ phone: lead.phone, stage: rule.stage, results });
  }

  return log;
}

function startScheduler() {
  setInterval(runFollowUpCheck, CHECK_INTERVAL_MS);
}

module.exports = { startScheduler, runFollowUpCheck };
