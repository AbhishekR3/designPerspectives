/**
 * Which names are one technology, and the names to offer where a technology is typed (Wave 38c, MOD-23). Only the list below the Technology field asks
 * this: a technology stays the text that people type, and what differs only here is still two texts in the model.
 *
 * Pure: no Node and no DOM imports.
 */
import { logoOf, nameKey } from "./logos.js";
import { LOGO_ROWS } from "./logoTable.js";

/**
 * Other names of the same thing, behind the name that is offered. Not here: a part, an edition or a product of its own ("Spring MVC", "MongoDB Atlas",
 * "JDK"), and a short name that is in the long one ("Kafka" in "Apache Kafka").
 */
export const SAME: readonly (readonly [name: string, others: string])[] = [
  ["JavaScript", "JS, ECMAScript"],
  ["TypeScript", "TS"],
  ["Python", "CPython"],
  ["C++", "Cpp, CPlusPlus"],
  ["C#", "CSharp"],
  ["F#", "FSharp"],
  ["Go", "Golang"],
  ["R", "R language"],
  ["Erlang", "Erlang/OTP"],
  ["Visual Basic", "VB.NET, Visual Basic .NET"],
  ["Bash", "GNU Bash"],
  ["CSS", "CSS3"],
  ["Less", "Less CSS"],
  ["WebAssembly", "Wasm"],
  ["React", "React.js"],
  ["Nuxt", "Nuxt.js"],
  ["Remix", "Remix Run"],
  ["Astro", "Astro.js"],
  ["Gatsby", "GatsbyJS"],
  ["Material UI", "MUI"],
  ["Express", "Express.js"],
  ["Koa", "Koa.js"],
  ["Spring", "Spring Framework"],
  ["Vert.x", "Eclipse Vert.x"],
  ["Hibernate", "Hibernate ORM"],
  ["Joomla", "Joomla!"],
  ["Prisma", "Prisma ORM"],
  ["Ionic", "Ionic Framework"],
  ["Capacitor", "CapacitorJS"],
  ["Electron", "Electron.js"],
  ["Unity", "Unity 3D"],
  ["Windows", "Microsoft Windows"],
  ["Linux", "GNU/Linux"],
  ["Red Hat Enterprise Linux", "RHEL"],
  ["PostgreSQL", "PostgreSQL Database"],
  ["MySQL", "MySQL Database"],
  ["Microsoft SQL Server", "MSSQL, MS SQL Server"],
  ["Oracle", "Oracle Database, Oracle DB"],
  ["Firebase", "Google Firebase"],
  ["Presto", "PrestoDB"],
  ["Temporal", "Temporal.io"],
  ["Power BI", "Microsoft Power BI"],
  ["scikit-learn", "sklearn"],
  ["OpenAI", "OpenAI API"],
  ["Anthropic", "Anthropic API"],
  ["Claude", "Claude API, Anthropic Claude"],
  ["Google Gemini", "Gemini API"],
  ["Model Context Protocol", "MCP"],
  ["AWS", "Amazon Web Services, Amazon AWS"],
  ["Amazon SageMaker", "SageMaker"],
  ["Amazon S3", "S3 Bucket, Amazon S3 Bucket, Amazon Simple Storage Service"],
  ["AWS Lambda", "AWS Lambda Function"],
  ["Amazon RDS", "Amazon Relational Database Service"],
  ["Amazon RDS for PostgreSQL", "Amazon RDS PostgreSQL"],
  ["Amazon RDS for MySQL", "Amazon RDS MySQL"],
  ["Amazon DynamoDB Streams", "DynamoDB Streams"],
  ["Amazon SQS", "Amazon Simple Queue Service"],
  ["Amazon SNS", "Amazon Simple Notification Service"],
  ["Amazon EKS", "Amazon Elastic Kubernetes Service"],
  ["Amazon ECS", "Amazon Elastic Container Service"],
  ["AWS Fargate", "Amazon ECS Fargate, ECS Fargate"],
  ["Amazon Kinesis Data Streams", "Kinesis Data Streams"],
  ["Amazon Kinesis Data Firehose", "Kinesis Data Firehose, Amazon Data Firehose"],
  ["Amazon MSK", "Amazon Managed Streaming for Apache Kafka"],
  ["Amazon ElastiCache for Redis", "ElastiCache for Redis"],
  ["Amazon CloudWatch Logs", "CloudWatch Logs"],
  ["AWS Systems Manager", "AWS SSM"],
  ["AWS IAM", "AWS Identity and Access Management"],
  ["AWS KMS", "AWS Key Management Service"],
  ["AWS Certificate Manager", "AWS ACM"],
  ["Elastic Load Balancing", "AWS ELB, AWS Elastic Load Balancing"],
  ["Amazon S3 Glacier", "Amazon Glacier"],
  ["Amazon SES", "Amazon Simple Email Service"],
  ["Azure", "Microsoft Azure"],
  ["Azure Kubernetes Service", "AKS, Azure AKS"],
  ["Azure Event Hubs", "Azure Event Hub"],
  ["Azure Data Lake Storage", "Azure Data Lake"],
  ["Azure Cache for Redis", "Azure Redis Cache"],
  ["Azure Synapse Analytics", "Azure Synapse"],
  ["Azure SignalR Service", "Azure SignalR"],
  ["Azure OpenAI", "Azure OpenAI Service"],
  ["Microsoft Entra ID", "Azure AD, Azure Active Directory"],
  ["Microsoft Graph", "Microsoft Graph API"],
  ["Microsoft Teams", "MS Teams"],
  ["Microsoft 365", "Office 365"],
  ["Microsoft SharePoint", "SharePoint"],
  ["Google Cloud", "GCP, Google Cloud Platform"],
  ["Google Kubernetes Engine", "GKE"],
  ["Google Vertex AI", "Vertex AI"],
  ["Google AlloyDB", "AlloyDB"],
  ["Google BigQuery", "Google Cloud BigQuery"],
  ["Google Bigtable", "Google Cloud Bigtable, Cloud Bigtable"],
  ["Google Cloud Spanner", "Google Spanner"],
  ["Google Cloud Storage", "GCS"],
  ["Google Pub/Sub", "Google Cloud Pub/Sub, Cloud Pub/Sub"],
  ["Google Dataflow", "Google Cloud Dataflow, Cloud Dataflow"],
  ["Google Dataproc", "Google Cloud Dataproc"],
  ["Google Maps", "Google Maps API, Google Maps Platform"],
  ["Google Analytics", "GA4"],
  ["IBM Db2", "DB2"],
  ["IBM WebSphere", "WebSphere"],
  ["IBM z/OS", "z/OS"],
  ["Alibaba Cloud", "Aliyun"],
  ["SAP S/4HANA", "S/4HANA"],
  ["Kubernetes", "K8s"],
  ["Helm", "Helm Chart"],
  ["Envoy", "Envoy Proxy"],
  ["Traefik", "Traefik Proxy"],
  ["Kong", "Kong Gateway, Kong API Gateway"],
  ["Apache HTTP Server", "Apache httpd, httpd"],
  ["OpenShift", "Red Hat OpenShift"],
  ["Terraform", "HashiCorp Terraform"],
  ["Ansible", "Red Hat Ansible"],
  ["Salt Project", "SaltStack"],
  ["Packer", "HashiCorp Packer"],
  ["Vagrant", "HashiCorp Vagrant"],
  ["Consul", "HashiCorp Consul"],
  ["Nomad", "HashiCorp Nomad"],
  ["Cypress", "Cypress.io"],
  ["k6", "Grafana k6"],
  ["OpenTelemetry", "OTel"],
  ["Sentry", "Sentry.io"],
  ["OpenID Connect", "OIDC"],
  ["OAuth", "OAuth2"],
  ["JWT", "JSON Web Token, JSON Web Tokens"],
  ["Stripe", "Stripe API"],
  ["PayPal", "PayPal API"],
  ["Square", "Square API"],
  ["American Express", "Amex"],
  ["Twilio", "Twilio API"],
  ["SendGrid", "Twilio SendGrid"],
  ["Segment", "Twilio Segment"],
  ["Slack", "Slack API"],
  ["Telegram", "Telegram Bot API"],
  ["OpenAPI", "OpenAPI Specification"],
  ["WebSocket", "WebSockets"],
  ["Jira", "Atlassian Jira"],
  ["Confluence", "Atlassian Confluence"],
];
const FIRST_NAME: ReadonlyMap<string, string> = new Map(SAME.flatMap(([name, others]) => others.split(", ").map((o) => [nameKey(o), nameKey(name)] as const)));

/** One form for all names of a technology, the short and the other ones too: "Kafka" and "Apache Kafka", "Go" and "Golang". A product of it stays its own. */
export function technologyKey(name: string): string {
  const own = nameKey(name);
  const key = FIRST_NAME.get(own) ?? own;
  const logo = logoOf(name);
  return logo?.id.includes(key) ? logo.id : key;
}

/** The technologies of which another name begins with this (written as `nameKey` does): "golan" is the start of a name of Go. */
export const knownAs = (start: string): ReadonlySet<string> => new Set([...FIRST_NAME].filter(([other]) => other.startsWith(start)).map(([, name]) => name));

/** The first words of the services of a cloud, where they are not its name. */
const FIRST_WORDS: Readonly<Record<string, readonly string[]>> = { AWS: ["AWS", "Amazon"], "Google Cloud": ["Google"] };

export interface Offered {
  name: string;
  key: string;
}
/** The names to offer: of each technology with a logo, then of its products that go by its name too, such as "Azure Event Hubs" and "Amazon ECR". Each once. */
export const OFFERED: readonly Offered[] = (() => {
  const names = LOGO_ROWS.flatMap(([name, , also]) => {
    const first = FIRST_WORDS[name] ?? [name];
    return [name, ...(also ? also.split(", ") : []).filter((s) => first.some((f) => s.startsWith(`${f} `)))];
  });
  return names.map((name) => ({ name, key: technologyKey(name) })).filter(({ name, key }) => key === nameKey(name));
})();
