/**
 * The kind of a line (`dp.kind`): the one set on it, or the one its technology names. Read by the colours of a diagram
 * (ui/src/lineColours.ts) and by the rule about long chains of calls (src/core/rules/runtime.ts), so that both take a line for the same thing.
 *
 * Pure: no Node and no DOM imports.
 */

/** The kinds a line can be given (CONNECTOR_KINDS in src/core/modelEdits.ts has their labels). */
export const LINE_KINDS = ["sync-api", "async-message", "stream", "data-pipeline", "batch", "db-connection", "file-transfer", "cloud-service", "other"] as const;
export type LineKind = (typeof LINE_KINDS)[number];
const isLineKind = (kind: string): kind is LineKind => (LINE_KINDS as readonly string[]).includes(kind);

const TECH_KIND: readonly [RegExp, LineKind][] = [
  [/\b(kafka|amqp|rabbitmq|mq|sqs|sns|pub\/?sub|nats|mqtt|jms|kinesis|event ?bridge)\b/i, "async-message"],
  [/\b(jdbc|odbc|sql|postgres(ql)?|mysql|mariadb|oracle|mongo(db)?|redis|memcached|cassandra|dynamodb)\b/i, "db-connection"],
  [/\b(sftp|ftps?|scp|ssh|s3|blob)\b/i, "file-transfer"],
  [/\b(https?|rest|grpc|graphql|soap|rpc|websocket)\b/i, "sync-api"],
];

/**
 * A line with no connection kind takes one from its technology when the technology names a well-known one (HTTPS,
 * SQL, Kafka, SFTP ...). This is a guess: nothing is written to the model, and a kind set on the line always wins.
 * The first match counts, so a message queue is not taken for an API because of "JSON". "" when nothing says it.
 */
export function kindOfLine(kind: string, technologies: readonly string[]): LineKind | "" {
  if (isLineKind(kind)) return kind;
  const tech = technologies.join(" ");
  return TECH_KIND.find(([re]) => re.test(tech))?.[1] ?? "";
}
