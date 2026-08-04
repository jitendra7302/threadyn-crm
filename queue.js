const { Queue } = require("bullmq");
const IORedis = require("ioredis");

const connection = new IORedis(process.env.REDIS_URL || "redis://localhost:6379", {
  maxRetriesPerRequest: null,
});

const messageQueue = new Queue("whatsapp-messages", { connection });

async function enqueueIncomingMessage(payload) {
  await messageQueue.add("process-message", payload, {
    attempts: 3,
    backoff: { type: "exponential", delay: 2000 },
    removeOnComplete: 500,
    removeOnFail: 1000,
  });
}

module.exports = { messageQueue, enqueueIncomingMessage, connection };
