const axios = require("axios");

const { GEMINI_API_KEY: PLATFORM_GEMINI_KEY, GEMINI_MODEL } = process.env;
const MODEL = GEMINI_MODEL || "gemini-3.5-flash-lite";
const ESCALATE_TOKEN = "[[NEED_CALL]]";
const MAX_HISTORY_MESSAGES = 8;

const DEFAULT_SYSTEM_PROMPT =
  "You are a helpful WhatsApp assistant for a business. Reply in the same language the user writes in. Keep replies short (1-2 lines) since this is a WhatsApp chat.";

function buildSystemPrompt(settings, preconditionContext) {
  let prompt = settings?.aiSystemPrompt || DEFAULT_SYSTEM_PROMPT;

  if (settings?.businessDomain && settings.businessDomain !== "general") {
    prompt += `\n\nBusiness domain: ${settings.businessDomain}. All responses must stay strictly relevant to this domain and its standard practices, policies, and terminology.`;
  }

  if (settings?.knowledgeBase) {
    prompt += `\n\nCompany knowledge base (use this to answer accurately, do not contradict it):\n${settings.knowledgeBase}`;
  }

  const questions = settings?.businessQuestions || [];
  if (questions.length) {
    prompt +=
      "\n\nCover these topics with the customer, in order, one question at a time:\n" +
      questions.map((q, i) => `${i + 1}. ${q}`).join("\n");
  }

  if (preconditionContext) {
    prompt += `\n\nAccount status context: ${preconditionContext}\nAddress this with the customer before continuing normally.`;
  }

  prompt += `\n\nIf the customer asks something outside your knowledge, or something complex/sensitive (pricing negotiation, complaints, legal, refunds), reply normally but append this exact marker at the very end (the customer will not see it): ${ESCALATE_TOKEN}`;

  return prompt;
}

async function getAIReply(history, settings, preconditionContext) {
  const apiKey = settings?.geminiApiKey || PLATFORM_GEMINI_KEY;
  if (!apiKey) {
    throw new Error("No Gemini API key configured for this account");
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
  const recentHistory = history.slice(-MAX_HISTORY_MESSAGES);
  const contents = recentHistory.map((m) => ({
    role: m.direction === "in" ? "user" : "model",
    parts: [{ text: m.text }],
  }));

  const systemPrompt = buildSystemPrompt(settings, preconditionContext);

  try {
    const response = await axios.post(
      url,
      {
        contents,
        systemInstruction: { parts: [{ text: systemPrompt }] },
        generationConfig: { maxOutputTokens: 120, temperature: 0.6 },
      },
      {
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        timeout: 12000,
      }
    );

    const raw = response.data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "";
    const needsCall = raw.includes(ESCALATE_TOKEN);
    const cleanReply = raw.replace(ESCALATE_TOKEN, "").trim() || "I didn't quite understand that, could you rephrase?";

    return { reply: cleanReply, needsCall };
  } catch (err) {
    const detail = err?.response?.data?.error?.message || err.message;
    throw new Error(`Gemini API error: ${detail}`);
  }
}

module.exports = { getAIReply, DEFAULT_SYSTEM_PROMPT };
