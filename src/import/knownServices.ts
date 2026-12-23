/**
 * A shipped lookup list of well-known external products (third-party services and infrastructure images).
 * The scan uses it to turn a dependency name (npm, PyPI, Go module, Maven, Cargo, gem, Composer, NuGet), a container image or a host name in a
 * configuration sample into a named external system. It makes the first C1 and C2 candidates deterministic.
 *
 * It is a lookup, not a claim: a match says "this code mentions that product", not that it is used the way
 * the list's category suggests. The list needs upkeep (COD-02); a project adds or overrides entries in the
 * intake (`services`). Entries of the intake are looked at first.
 *
 * Matching rules (`matchService`):
 * - npm and go: the name equals an entry or lies under it ("@sentry/node" matches "@sentry", "github.com/stripe/stripe-go/v76"
 *   matches "github.com/stripe/stripe-go");
 * - pypi: the normalised name (lower case, runs of "-", "_" and "." as "-") equals an entry;
 * - maven: "group:artifact" equals an entry, or the entry is its whole group ("io.sentry" matches "io.sentry:sentry-spring-boot");
 * - cargo, gem, composer, nuget: the name equals an entry, letter case ignored (a composer vendor alone matches nothing);
 * - image: the image without registry tag or digest equals an entry or ends with "/<entry>" ("docker.io/library/postgres:16" matches "postgres");
 * - host: the host equals an entry or is a sub-domain of it ("api.stripe.com" matches "stripe.com").
 * An exact match beats a prefix match, then the longer entry wins.
 */

import { slugify } from "../core/modelEdits.js";
import type { KnownService } from "../shared/types.js";

export type { KnownService };
export type ServiceKind = keyof KnownService["match"];

type Entry = [system: string, category: string, archType: string | undefined, match: KnownService["match"]];

const TABLE: Entry[] = [
  [
    "Adyen",
    "payments",
    "cloud",
    {
      npm: ["@adyen/api-library"],
      pypi: ["adyen"],
      maven: ["com.adyen:adyen-java-api-library"],
      gem: ["adyen-ruby-api-library"],
      composer: ["adyen/php-api-library"],
      nuget: ["Adyen"],
      host: ["adyen.com"],
    },
  ],
  [
    "Algolia",
    "search",
    "cloud",
    {
      npm: ["algoliasearch", "@algolia"],
      pypi: ["algoliasearch"],
      maven: ["com.algolia:algoliasearch", "com.algolia:algoliasearch-core"],
      gem: ["algolia", "algoliasearch"],
      composer: ["algolia/algoliasearch-client-php"],
      nuget: ["Algolia.Search"],
      host: ["algolia.net", "algolia.com"],
    },
  ],
  ["Amplitude", "analytics", "cloud", { npm: ["@amplitude", "amplitude-js"], pypi: ["amplitude-analytics"], maven: ["com.amplitude:java-sdk", "com.amplitude:android-sdk"], host: ["amplitude.com"] }],
  [
    "Anthropic API",
    "llm",
    "cloud",
    {
      npm: ["@anthropic-ai/sdk"],
      pypi: ["anthropic"],
      go: ["github.com/anthropics/anthropic-sdk-go"],
      maven: ["com.anthropic:anthropic-java"],
      gem: ["anthropic"],
      composer: ["anthropic-ai/sdk"],
      nuget: ["Anthropic"],
      host: ["api.anthropic.com"],
    },
  ],
  ["Apache Cassandra", "database", "database", { image: ["cassandra"] }],
  ["Apache Kafka", "queue", "queue", { image: ["apache/kafka", "bitnami/kafka", "confluentinc/cp-kafka"] }],
  [
    "Auth0",
    "identity",
    "cloud",
    {
      npm: ["auth0", "@auth0"],
      pypi: ["auth0-python"],
      maven: ["com.auth0:auth0", "com.auth0:mvc-auth-commons"],
      gem: ["auth0", "omniauth-auth0"],
      composer: ["auth0/auth0-php"],
      nuget: ["Auth0.ManagementApi", "Auth0.AuthenticationApi", "Auth0.AspNetCore.Authentication"],
      host: ["auth0.com"],
    },
  ],
  [
    "Bugsnag",
    "error-tracking",
    "cloud",
    { npm: ["@bugsnag"], pypi: ["bugsnag"], maven: ["com.bugsnag"], gem: ["bugsnag"], composer: ["bugsnag/bugsnag", "bugsnag/bugsnag-laravel"], nuget: ["Bugsnag"], host: ["bugsnag.com"] },
  ],
  ["ClickHouse", "database", "database", { image: ["clickhouse/clickhouse-server", "yandex/clickhouse-server"] }],
  ["Clerk", "identity", "cloud", { npm: ["@clerk"], maven: ["com.clerk:backend-api"], gem: ["clerk-sdk-ruby"], composer: ["clerkinc/backend-php"], nuget: ["Clerk.BackendAPI"], host: ["clerk.com"] }],
  ["Cohere", "llm", "cloud", { npm: ["cohere-ai"], pypi: ["cohere"], maven: ["com.cohere:cohere-java"], host: ["api.cohere.ai", "api.cohere.com"] }],
  ["CockroachDB", "database", "database", { image: ["cockroachdb/cockroach"] }],
  [
    "Datadog",
    "monitoring",
    "cloud",
    {
      npm: ["dd-trace", "datadog-metrics", "hot-shots"],
      pypi: ["ddtrace", "datadog"],
      maven: ["com.datadoghq:dd-trace-api", "com.datadoghq:java-dogstatsd-client", "com.datadoghq:datadog-api-client"],
      cargo: ["datadog-api-client"],
      gem: ["datadog", "ddtrace", "dogstatsd-ruby", "datadog_api_client"],
      composer: ["datadog/dd-trace", "datadog/php-datadogstatsd"],
      nuget: ["Datadog.Trace", "Datadog.Trace.Bundle", "DogStatsD-CSharp-Client"],
      host: ["datadoghq.com"],
    },
  ],
  [
    "Elasticsearch",
    "search",
    "database",
    {
      npm: ["@elastic/elasticsearch"],
      pypi: ["elasticsearch"],
      maven: ["co.elastic.clients:elasticsearch-java", "org.elasticsearch.client:elasticsearch-rest-client", "org.elasticsearch.client:elasticsearch-rest-high-level-client"],
      cargo: ["elasticsearch"],
      gem: ["elasticsearch"],
      composer: ["elasticsearch/elasticsearch"],
      nuget: ["Elastic.Clients.Elasticsearch", "NEST", "Elasticsearch.Net"],
      image: ["elasticsearch", "elastic/elasticsearch", "docker.elastic.co/elasticsearch/elasticsearch"],
    },
  ],
  [
    "Firebase",
    "identity",
    "cloud",
    { npm: ["firebase", "firebase-admin", "@firebase"], pypi: ["firebase-admin"], maven: ["com.google.firebase:firebase-admin"], nuget: ["FirebaseAdmin"], host: ["firebaseio.com"] },
  ],
  ["Google Maps", "maps", "cloud", { npm: ["@googlemaps", "@react-google-maps/api"], pypi: ["googlemaps"], maven: ["com.google.maps:google-maps-services"], host: ["maps.googleapis.com"] }],
  ["Hugging Face", "llm", "cloud", { npm: ["@huggingface"], pypi: ["huggingface-hub"], cargo: ["hf-hub"], host: ["huggingface.co"] }],
  ["InfluxDB", "database", "database", { image: ["influxdb"] }],
  [
    "LaunchDarkly",
    "feature-flags",
    "cloud",
    {
      npm: ["launchdarkly-node-server-sdk", "launchdarkly-js-client-sdk", "@launchdarkly"],
      pypi: ["launchdarkly-server-sdk"],
      maven: ["com.launchdarkly:launchdarkly-java-server-sdk", "com.launchdarkly:launchdarkly-android-client-sdk"],
      cargo: ["launchdarkly-server-sdk"],
      gem: ["launchdarkly-server-sdk"],
      composer: ["launchdarkly/server-sdk"],
      nuget: ["LaunchDarkly.ServerSdk", "LaunchDarkly.ClientSdk"],
      host: ["launchdarkly.com"],
    },
  ],
  ["Mailchimp", "email", "cloud", { npm: ["@mailchimp"], pypi: ["mailchimp-marketing", "mailchimp3"], gem: ["MailchimpMarketing"], composer: ["mailchimp/marketing"], host: ["mailchimp.com"] }],
  [
    "Mailgun",
    "email",
    "cloud",
    { npm: ["mailgun.js", "mailgun-js"], pypi: ["mailgun"], maven: ["com.mailgun:mailgun-java"], gem: ["mailgun-ruby"], composer: ["mailgun/mailgun-php"], host: ["mailgun.net", "mailgun.com"] },
  ],
  ["Mapbox", "maps", "cloud", { npm: ["mapbox-gl", "@mapbox"], host: ["api.mapbox.com"] }],
  [
    "Meilisearch",
    "search",
    "database",
    {
      npm: ["meilisearch"],
      pypi: ["meilisearch"],
      maven: ["com.meilisearch.sdk:meilisearch-java"],
      cargo: ["meilisearch-sdk"],
      gem: ["meilisearch"],
      composer: ["meilisearch/meilisearch-php"],
      nuget: ["MeiliSearch"],
      image: ["getmeili/meilisearch"],
    },
  ],
  ["Memcached", "cache", "cache", { image: ["memcached"] }],
  ["Mistral AI", "llm", "cloud", { npm: ["@mistralai/mistralai"], pypi: ["mistralai"], host: ["api.mistral.ai"] }],
  [
    "Mixpanel",
    "analytics",
    "cloud",
    {
      npm: ["mixpanel", "mixpanel-browser"],
      pypi: ["mixpanel"],
      maven: ["com.mixpanel:mixpanel-java", "com.mixpanel.android:mixpanel-android"],
      gem: ["mixpanel-ruby"],
      composer: ["mixpanel/mixpanel-php"],
      host: ["mixpanel.com"],
    },
  ],
  ["MinIO", "object-storage", "storage", { image: ["minio/minio"] }],
  ["MongoDB", "database", "database", { image: ["mongo", "mongodb/mongodb-community-server"] }],
  ["MySQL", "database", "database", { image: ["mysql", "bitnami/mysql"] }],
  ["MariaDB", "database", "database", { image: ["mariadb", "bitnami/mariadb"] }],
  ["NATS", "queue", "queue", { image: ["nats"] }],
  ["Neo4j", "database", "database", { image: ["neo4j"] }],
  [
    "New Relic",
    "monitoring",
    "cloud",
    {
      npm: ["newrelic"],
      pypi: ["newrelic"],
      go: ["github.com/newrelic/go-agent"],
      maven: ["com.newrelic.agent.java:newrelic-api"],
      gem: ["newrelic_rpm"],
      nuget: ["NewRelic.Agent", "NewRelic.Agent.Api"],
      host: ["newrelic.com"],
    },
  ],
  [
    "Okta",
    "identity",
    "cloud",
    { npm: ["@okta"], pypi: ["okta"], maven: ["com.okta.sdk:okta-sdk-api", "com.okta.spring:okta-spring-boot-starter"], nuget: ["Okta.Sdk", "Okta.AspNetCore"], host: ["okta.com"] },
  ],
  [
    "OpenAI API",
    "llm",
    "cloud",
    {
      npm: ["openai"],
      pypi: ["openai"],
      go: ["github.com/openai/openai-go", "github.com/sashabaranov/go-openai"],
      maven: ["com.openai:openai-java"],
      gem: ["openai"],
      nuget: ["OpenAI"],
      host: ["api.openai.com"],
    },
  ],
  ["OpenSearch", "search", "database", { image: ["opensearchproject/opensearch"] }],
  [
    "PayPal",
    "payments",
    "cloud",
    {
      npm: ["paypal-rest-sdk", "@paypal"],
      pypi: ["paypalrestsdk", "paypal-checkout-serversdk"],
      maven: ["com.paypal.sdk:rest-api-sdk", "com.paypal.sdk:checkout-sdk", "com.paypal.sdk:paypal-server-sdk"],
      gem: ["paypal-sdk-rest", "paypal-server-sdk"],
      composer: ["paypal/rest-api-sdk-php", "paypal/paypal-checkout-sdk", "paypal/paypal-server-sdk"],
      nuget: ["PayPal", "PayPalCheckoutSdk", "PayPalServerSDK"],
      host: ["paypal.com"],
    },
  ],
  ["PostgreSQL", "database", "database", { image: ["postgres", "postgis/postgis", "bitnami/postgresql", "timescale/timescaledb"] }],
  [
    "PostHog",
    "analytics",
    "cloud",
    {
      npm: ["posthog-js", "posthog-node"],
      pypi: ["posthog"],
      maven: ["com.posthog.java:posthog", "com.posthog:posthog-server"],
      cargo: ["posthog-rs"],
      gem: ["posthog-ruby"],
      composer: ["posthog/posthog-php"],
      nuget: ["PostHog"],
      host: ["posthog.com"],
    },
  ],
  [
    "Postmark",
    "email",
    "cloud",
    {
      npm: ["postmark"],
      pypi: ["postmarker"],
      maven: ["com.postmarkapp:postmark"],
      gem: ["postmark", "postmark-rails"],
      composer: ["wildbit/postmark-php"],
      nuget: ["Postmark"],
      host: ["postmarkapp.com"],
    },
  ],
  ["RabbitMQ", "queue", "queue", { image: ["rabbitmq", "bitnami/rabbitmq"] }],
  ["Redis", "cache", "cache", { image: ["redis", "redis/redis-stack", "bitnami/redis", "valkey/valkey"] }],
  ["Rollbar", "error-tracking", "cloud", { npm: ["rollbar"], pypi: ["rollbar"], maven: ["com.rollbar"], gem: ["rollbar"], composer: ["rollbar/rollbar"], nuget: ["Rollbar"], host: ["rollbar.com"] }],
  [
    "Segment",
    "analytics",
    "cloud",
    {
      npm: ["@segment", "analytics-node"],
      pypi: ["analytics-python", "segment-analytics-python"],
      maven: ["com.segment.analytics.java:analytics"],
      gem: ["analytics-ruby"],
      composer: ["segmentio/analytics-php"],
      nuget: ["Segment.Analytics.CSharp"],
      host: ["segment.io", "segment.com"],
    },
  ],
  [
    "SendGrid",
    "email",
    "cloud",
    {
      npm: ["@sendgrid"],
      pypi: ["sendgrid"],
      maven: ["com.sendgrid:sendgrid-java"],
      gem: ["sendgrid-ruby"],
      composer: ["sendgrid/sendgrid"],
      nuget: ["SendGrid"],
      host: ["sendgrid.com", "sendgrid.net"],
    },
  ],
  [
    "Sentry",
    "error-tracking",
    "cloud",
    {
      npm: ["@sentry"],
      pypi: ["sentry-sdk"],
      go: ["github.com/getsentry/sentry-go"],
      maven: ["io.sentry"],
      cargo: ["sentry"],
      gem: ["sentry-ruby", "sentry-rails", "sentry-raven"],
      composer: ["sentry/sentry", "sentry/sentry-laravel", "sentry/sentry-symfony"],
      nuget: ["Sentry", "Sentry.AspNetCore"],
      host: ["sentry.io"],
    },
  ],
  ["Square", "payments", "cloud", { npm: ["square"], pypi: ["squareup"], maven: ["com.squareup:square"], gem: ["square.rb"], composer: ["square/square"], nuget: ["Square"], host: ["squareup.com"] }],
  [
    "Stripe",
    "payments",
    "cloud",
    {
      npm: ["stripe", "@stripe"],
      pypi: ["stripe"],
      go: ["github.com/stripe/stripe-go"],
      maven: ["com.stripe:stripe-java"],
      gem: ["stripe"],
      composer: ["stripe/stripe-php"],
      nuget: ["Stripe.net"],
      host: ["stripe.com"],
    },
  ],
  [
    "Twilio",
    "sms",
    "cloud",
    {
      npm: ["twilio"],
      pypi: ["twilio"],
      go: ["github.com/twilio/twilio-go"],
      maven: ["com.twilio.sdk:twilio"],
      gem: ["twilio-ruby"],
      composer: ["twilio/sdk"],
      nuget: ["Twilio"],
      host: ["twilio.com"],
    },
  ],
  [
    "Typesense",
    "search",
    "database",
    { npm: ["typesense"], pypi: ["typesense"], maven: ["org.typesense:typesense-java"], gem: ["typesense"], composer: ["typesense/typesense-php"], image: ["typesense/typesense"] },
  ],
  [
    "Unleash",
    "feature-flags",
    "cloud",
    {
      npm: ["unleash-client"],
      pypi: ["unleashclient"],
      maven: ["io.getunleash:unleash-client-java"],
      gem: ["unleash"],
      composer: ["unleash/client"],
      nuget: ["Unleash.Client"],
      image: ["unleashorg/unleash-server"],
    },
  ],
];

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function sortedMatch(m: KnownService["match"]): KnownService["match"] {
  const out: KnownService["match"] = {};
  for (const k of ["npm", "pypi", "go", "maven", "cargo", "gem", "composer", "nuget", "image", "host"] as const) if (m[k]) out[k] = [...m[k]!].sort(cmp);
  return out;
}

/** The shipped list: sorted by system name, each entry's match lists sorted. */
export const KNOWN_SERVICES: KnownService[] = TABLE.map(([system, category, archType, match]): KnownService => {
  const e: KnownService = { match: sortedMatch(match), system, category };
  if (archType) e.archType = archType;
  return e;
}).sort((a, b) => cmp(a.system, b.system));

/** The shape of a service on the diagram by its category alone: that of the first dp knows of the kind. */
export const archTypeOf = (category: string): string | undefined => KNOWN_SERVICES.find((s) => s.category === category)?.archType;

/** The service with this system name: an entry of the intake first, else the shipped list. */
export const serviceNamed = (system: string, extra: readonly KnownService[] = []): KnownService | null =>
  extra.find((s) => s.system === system) ?? KNOWN_SERVICES.find((s) => s.system === system) ?? null;

/** Whether a known service is a datastore or a queue (a C2 container by itself) rather than an external product. */
export const INFRA_CATEGORIES = new Set(["cache", "database", "object-storage", "queue", "search"]);

/** The `archType` of what only keeps things: nobody opens a database, and it calls nobody. */
export const STORE_TYPES: ReadonlySet<string> = new Set(["cache", "database", "queue", "storage"]);

/** Stores that no image and no package of the list stands for. A person types them as a technology; the scan never looks here. */
const MORE_STORES: readonly [archType: string, names: string][] = [
  ["database", "sqlite sql-server mssql oracle oracle-database db2 dynamodb firestore cosmos-db bigquery snowflake redshift rds aurora scylladb couchbase couchdb duckdb"],
  ["queue", "sqs sns kinesis pub-sub cloud-pub-sub service-bus event-hubs eventbridge activemq pulsar redpanda"],
  ["storage", "s3 cloud-storage blob-storage"],
];

/** A technology as a person may write it: "Apache Kafka 3.7", "postgres:16" and "Amazon S3" are `kafka`, `postgres` and `s3`. */
const storeName = (technology: string): string => slugify(technology.trim().replace(/[\s:@-]v?\d[\w.]{0,20}$/i, "")).replace(/^(?:apache|amazon|aws|azure|google|microsoft)-/, "");

const storeNames = (services: readonly KnownService[]): Map<string, string> => {
  const out = new Map<string, string>();
  for (const s of services) {
    if (!INFRA_CATEGORIES.has(s.category) || !STORE_TYPES.has(s.archType ?? "")) continue;
    for (const n of [s.system, ...(s.match.image ?? []).map((x) => x.slice(x.lastIndexOf("/") + 1))]) if (!out.has(storeName(n))) out.set(storeName(n), s.archType!);
  }
  return out;
};
let shippedStores: Map<string, string> | undefined;

/**
 * What a container with this technology is, when that is a database, a cache, a queue or a file storage; else undefined. Only the
 * first technology counts: a part built with "Node.js, PostgreSQL" uses a database and is none.
 */
export function storeType(technologies: readonly string[], extra: readonly KnownService[] = []): string | undefined {
  const name = storeName((technologies[0] ?? "").slice(0, 200));
  if (!name) return undefined;
  shippedStores ??= new Map([...MORE_STORES.flatMap(([type, names]) => names.split(" ").map((n) => [n, type] as const)), ...storeNames(KNOWN_SERVICES)]);
  return storeNames(extra).get(name) ?? shippedStores.get(name);
}

/** `postgres:16` and `docker.io/library/postgres@sha256:...` as `postgres` / `docker.io/library/postgres`; lower case. */
export function imageName(image: string): string {
  let s = image.trim().toLowerCase();
  const at = s.indexOf("@");
  if (at >= 0) s = s.slice(0, at);
  const slash = s.lastIndexOf("/");
  const colon = s.lastIndexOf(":");
  if (colon > slash) s = s.slice(0, colon);
  return s;
}

/**
 * Images that serve a developer's machine and are not part of a system: mail catchers, database browsers, stand-ins for a cloud
 * or an API, browsers for tests. As in `match.image`: the whole name, or what stands behind a "/". One that ends in "/" is a
 * publisher, for all its images.
 */
export const DEV_ONLY_IMAGES: readonly string[] = [
  "adminer",
  "amazon/dynamodb-local",
  "azure-storage/azurite",
  "fsouza/fake-gcs-server",
  "kafdrop",
  "kafka-ui",
  "localstack",
  "localstack-pro",
  "mailcatcher",
  "maildev",
  "mailhog",
  "mailpit",
  "minio/mc",
  "mockserver",
  "mongo-express",
  "pgadmin4",
  "phpmyadmin",
  "redis-commander",
  "redisinsight",
  "seleniarm/",
  "selenium/",
  "smtp4dev",
  "stripe-mock",
  "wiremock",
];

/** Whether an image (as `imageName` gives it) is one of DEV_ONLY_IMAGES. */
export const isDevOnlyImage = (image: string): boolean => DEV_ONLY_IMAGES.some((x) => (x.endsWith("/") ? `/${image}`.includes(`/${x}`) : image === x || image.endsWith(`/${x}`)));

export function normalisePypi(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[-_.]+/g, "-");
}

/** Score of `name` against one entry: 2 + length for an exact match, 1 + length for a prefix match, 0 for none. */
function score(kind: ServiceKind, name: string, entry: string): number {
  const e = kind === "pypi" ? normalisePypi(entry) : entry.toLowerCase();
  if (name === e) return 1000 + e.length;
  if (kind === "npm" || kind === "go") return name.startsWith(e + "/") ? e.length : 0;
  if (kind === "image") return name.endsWith("/" + e) ? e.length : 0;
  if (kind === "host") return name.endsWith("." + e) ? e.length : 0;
  if (kind === "maven") return !e.includes(":") && name.startsWith(e + ":") ? e.length : 0;
  return 0;
}

/**
 * The entry that matches a dependency name, image or host, or null. `extra` (the intake's services) is
 * looked at before the shipped list: a match there wins over any match in the list.
 */
export function matchService(kind: ServiceKind, name: string, extra: KnownService[] = []): KnownService | null {
  const n = kind === "pypi" ? normalisePypi(name) : kind === "image" ? imageName(name) : name.trim().toLowerCase();
  if (!n) return null;
  for (const list of [extra, KNOWN_SERVICES]) {
    let best: KnownService | null = null;
    let bestScore = 0;
    for (const svc of list) {
      for (const entry of svc.match[kind] ?? []) {
        const s = score(kind, n, entry);
        if (s > bestScore) {
          best = svc;
          bestScore = s;
        }
      }
    }
    if (best) return best;
  }
  return null;
}
