require("dotenv").config();
const { Worker } = require("bullmq");
const { connection } = require("./queue");
const db = require("./db");
const { sendTextMessage } = require("./whatsapp");
const { getAIReply } = require("./ai");
const axios = require("axios");

const CONCURRENCY = Number(process.env.WORKER_CONCURRENCY) || 5;

async function processMessage(job) {
  const { userId, whatsappToken, phoneNumberId, from, rawText, contactName } = job.data;

  const lead = await db.getOrCreateLead(userId, from);
  if (contactName && !lead.name) {
    await db.updateLeadFields(userId, from, { name: contactName });
  }

  await db.addInboundMessage(userId, from, rawText);
  const updatedLead = await db.getLeadWithHistory(userId, from);

  if (updatedLead.pendingSlotOffer && updatedLead.pendingSlotOffer.length) {
    const choice = parseInt(rawText.trim(), 10);
    const chosenSlot = updatedLead.pendingSlotOffer[choice - 1];
    if (chosenSlot) {
      await db.createScheduledCall(userId, from, updatedLead.name, chosenSlot);
      await db.updateLeadFields(userId, from, { pendingSlotOffer: null, status: "qualified" });
      const confirmText = `Your call is scheduled for ${chosenSlot.day}, ${chosenSlot.time}. Our team will call you at this time.`;
      await sendTextMessage(from, confirmText, whatsappToken, phoneNumberId);
      await db.addOutboundMessage(userId, from, confirmText);
      return;
    }
  }

  const settings = await db.getSettings(userId);
  let preconditionContext = null;

  if (settings.preconditionWebhookUrl) {
    try {
      const pcRes = await axios.get(settings.preconditionWebhookUrl, {
        params: { phone: from },
        timeout: 5000,
      });
      const pc = pcRes.data || {};
      const gateMessages = [];

      const minPercent = settings.minProfileCompletionPercent || 0;
      if (typeof pc.profileCompletionPercent === "number" && pc.profileCompletionPercent < minPercent) {
        gateMessages.push(
          `Your profile is currently ${pc.profileCompletionPercent}% complete. A minimum of ${minPercent}% is required before you can go live.`
        );
      }
      if (settings.requireAadharVerification && pc.aadharVerified === false) {
        gateMessages.push("Aadhar verification is still pending on your account.");
      }
      if (settings.requireSelfieVerification && pc.selfieVerified === false) {
        gateMessages.push("Selfie verification is still pending on your account.");
      }

      if (gateMessages.length) {
        const gateText = gateMessages.join(" ");
        await sendTextMessage(from, gateText, whatsappToken, phoneNumberId);
        await db.addOutboundMessage(userId, from, gateText);
      }

      const contextParts = [];
      if (pc.note) contextParts.push(pc.note);
      if (gateMessages.length) contextParts.push(gateMessages.join(" "));
      preconditionContext = contextParts.length ? contextParts.join(" ") : null;
    } catch (pcErr) {
      console.error(`[tenant ${userId}] Precondition webhook error:`, pcErr.message);
    }
  }

  let replyText, needsCall;
  try {
    const result = await getAIReply(updatedLead.history, settings, preconditionContext);
    replyText = result.reply;
    needsCall = result.needsCall;
  } catch (aiErr) {
    console.error(`[tenant ${userId}] AI error:`, aiErr.message);
    replyText = "Sorry, we're experiencing a technical issue. Our team will reach out to you shortly.";
    needsCall = false;
  }

  await sendTextMessage(from, replyText, whatsappToken, phoneNumberId);
  await db.addOutboundMessage(userId, from, replyText);

  if (needsCall) {
    const slots = settings.availableSlots || [];
    if (slots.length) {
      const slotText =
        "It would help to discuss this over a call. Please reply with a number to choose a time:\n\n" +
        slots.map((s, i) => `${i + 1}. ${s.day}, ${s.time}`).join("\n");
      await sendTextMessage(from, slotText, whatsappToken, phoneNumberId);
      await db.addOutboundMessage(userId, from, slotText);
      await db.updateLeadFields(userId, from, { pendingSlotOffer: slots, status: "in_progress" });
    }
  }
}

const worker = new Worker(
  "whatsapp-messages",
  async (job) => {
    try {
      await processMessage(job);
    } catch (err) {
      console.error("Job processing failed:", err.message);
      throw err;
    }
  },
  { connection, concurrency: CONCURRENCY }
);

worker.on("completed", (job) => {
  console.log(`Processed message for ${job.data.from}`);
});

worker.on("failed", (job, err) => {
  console.error(`Failed message for ${job?.data?.from}:`, err.message);
});

console.log(`Worker started with concurrency ${CONCURRENCY}`);
