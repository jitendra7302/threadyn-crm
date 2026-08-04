const axios = require("axios");

function apiUrl(phoneNumberId) {
  return `https://graph.facebook.com/v20.0/${phoneNumberId}/messages`;
}

async function callWhatsAppAPI(payload, token, phoneNumberId) {
  return axios.post(apiUrl(phoneNumberId), payload, {
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
  });
}

async function sendTextMessage(to, bodyText, token, phoneNumberId) {
  const payload = {
    messaging_product: "whatsapp",
    to,
    type: "text",
    text: { body: bodyText },
  };
  return callWhatsAppAPI(payload, token, phoneNumberId);
}

module.exports = { sendTextMessage };
