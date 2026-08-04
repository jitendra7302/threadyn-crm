const followUpRules = [
  {
    stage: 1,
    afterHours: 24,
    channel: "both",
    whatsappMessage: "Hi! We noticed you haven't replied. Would you like more information about our service?",
    emailSubject: "Following up on your inquiry",
    emailBody: "Hi,\n\nWe noticed you haven't replied to our WhatsApp message. Would you like more information?\n\nThanks.",
  },
  {
    stage: 2,
    afterHours: 72,
    channel: "whatsapp",
    whatsappMessage: "Hi! Just checking in again - are you still interested? Let us know.",
    emailSubject: "",
    emailBody: "",
  },
  {
    stage: 3,
    afterHours: 168,
    channel: "both",
    whatsappMessage: "Hello! No worries if you're not interested right now. Feel free to reach out anytime in the future.",
    emailSubject: "Checking in one last time",
    emailBody: "Hi,\n\nNo worries if you're not interested right now. Feel free to reach out via WhatsApp or email anytime.\n\nThanks.",
  },
];

module.exports = followUpRules;
