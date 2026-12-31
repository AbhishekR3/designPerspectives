/** Replay Tool: sends failed messages to the outcomes topic again, once the cause is fixed. Run by hand. */

import { Kafka } from "kafkajs";
import { checkMessage } from "./schema_check";

const FAILED = "payments.outcomes.v1.failed";
const OUTCOMES = "payments.outcomes.v1";

export async function replay(from: Date): Promise<void> {
  const kafka = new Kafka({ brokers: (process.env.KAFKA_BROKERS ?? "").split(",") });
  const consumer = kafka.consumer({ groupId: "replay-tool" });
  const producer = kafka.producer();
  await Promise.all([consumer.connect(), producer.connect()]);
  await consumer.subscribe({ topic: FAILED, fromBeginning: true });
  await consumer.run({
    eachMessage: async ({ message }) => {
      if (Number(message.timestamp) < from.getTime() || !message.value) return;
      if (checkMessage(message.value).length) return; // still wrong: it stays where it is
      await producer.send({ topic: OUTCOMES, messages: [{ key: message.key, value: message.value }] });
    },
  });
}
