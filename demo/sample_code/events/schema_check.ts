/** Schema Check: the broker runs this before it takes a message, so a wrong one never reaches a consumer. */

import Ajv from "ajv/dist/2020";
import schema from "../payments/events.schema.json";

const valid = new Ajv({ allErrors: true }).compile(schema);

export function checkMessage(value: Buffer): string[] {
  let message: unknown;
  try {
    message = JSON.parse(value.toString());
  } catch {
    return ["The message is not JSON."];
  }
  return valid(message) ? [] : (valid.errors ?? []).map((e) => `${e.instancePath || "the message"} ${e.message}`);
}
