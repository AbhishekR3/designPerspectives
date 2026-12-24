/** Security review: redaction gaps (every form below is masked), what is deliberately kept, and the time limits (no pattern is quadratic). */

import { describe, expect, it } from "vitest";
import { buildWithRedaction, deniedName, redactAgain, RedactionScope, redactItem, redactText, redactValue, secretIn, withRedaction } from "../../src/assistant/redact.js";
import { SECRET_FIELD, secretLike } from "../../src/shared/secretFields.js";
import { scaleFactor } from "./largeModel.js";

/** [form, text, the secret value that must not survive]. */
const MASKED: [string, string, string][] = [
  ["URL password with a slash", "DATABASE_URL=postgres://app:ab/cd+ef@db.internal:5432/app", "ab/cd+ef"],
  ["URL password with an at sign", "url: 'postgres://app:p@ssw0rd@db:5432/x'", "ssw0rd"],
  ["scheme-less DSN", "const dsn = 'app:Sup3rS3cret@tcp(db:3306)/x'", "Sup3rS3cret"],
  ["Go mysql DSN", 'db, _ := sql.Open("mysql", "root:Sup3rS3cret!@tcp(127.0.0.1:3306)/app")', "Sup3rS3cret"],
  ["PRIVATE_KEY", "PRIVATE_KEY=hunter2hunter2", "hunter2hunter2"],
  ["ENCRYPTION_KEY", "ENCRYPTION_KEY: Zk9Lq2Wm", "Zk9Lq2Wm"],
  ["a signing key in hex", "JWT_SIGNING_KEY=0123456789abcdef0123456789abcdef0123456789abcdef", "0123456789abcdef0123456789abcdef"],
  ["an API key name in camel case", 'const stripeKey = "abcd1234efgh"', "abcd1234efgh"],
  ["apiKey", 'cfg.apiKey = "abcd1234efgh"', "abcd1234efgh"],
  ["passphrase", "passphrase = 'correct horse battery staple'", "correct horse"],
  ["pwd", "PWD=Tr0ub4dor&3", "Tr0ub4dor"],
  ["credentials", "credentials: admin:admin123", "admin123"],
  ["credential", 'credential = "Hunter22xx"', "Hunter22xx"],
  ["private", "private = Zk9Lq2WmXx", "Zk9Lq2WmXx"],
  ["XML element", "<password>hunter2hunter2</password>", "hunter2hunter2"],
  ["XML element named ApiKey", "<ApiKey>abcd1234efgh</ApiKey>", "abcd1234efgh"],
  [".NET add key/value", '<add key="ApiKey" value="abcd1234efgh"/>', "abcd1234efgh"],
  ["XML name/value", '<setting name="DbPassword" value="abcd1234efgh"></setting>', "abcd1234efgh"],
  ["XML attribute value next to a secret name", '<param id="signing_key" other="x" value=\'abcd1234efgh\'/>', "abcd1234efgh"],
  ["setRequestProperty", 'conn.setRequestProperty("X-Api-Key", "abcd1234efgh");', "abcd1234efgh"],
  ["header index", 'req.headers["x-api-key"] = "s3cr3tvalue99";', "s3cr3tvalue99"],
  ["put", 'config.put("password", "hunter22");', "hunter22"],
  ["Kubernetes Secret data", "apiVersion: v1\nkind: Secret\nmetadata:\n  name: db\ndata:\n  password: cGFzc3dvcmQxMjM=\n  username: YWRtaW4=\n", "YWRtaW4="],
  ["Kubernetes Secret stringData", "kind: Secret\nstringData:\n  db-pw: hunter22hunter\n  other: plainvalue77\n", "plainvalue77"],
  ["Kubernetes Secret in a multi-document file", "kind: ConfigMap\ndata:\n  color: blue\n---\nkind: Secret\ndata:\n  a: Zm9vYmFyMTIz\n", "Zm9vYmFyMTIz"],
  ["npmrc _auth", "//registry.npmjs.org/:_auth=dXNlcjpwYXNz", "dXNlcjpwYXNz"],
  ["npmrc _authToken", "//registry.npmjs.org/:_authToken=abcd1234efgh5678", "abcd1234efgh5678"],
  ["psql --password=", "psql --password=hunter22", "hunter22"],
  ["a flag with a space", "mysql --password hunter22 app", "hunter22"],
  ["docker -e", "docker run -e POSTGRES_PASSWORD=hunter22 postgres", "hunter22"],
  ["mysql -p", "mysql -u root -pHunter22 app", "Hunter22"],
  ["SQL PASSWORD", "CREATE USER app WITH PASSWORD 'hunter22';", "hunter22"],
  ["SQL IDENTIFIED BY", "CREATE USER app IDENTIFIED BY 'Hunter22xx';", "Hunter22xx"],
  ["Slack webhook", "https://hooks.slack.com/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX", "B00000000"],
  ["Discord webhook", "curl https://discord.com/api/webhooks/123456789012/abcdefghijklmnop-qrstuv", "abcdefghijklmnop"],
  ["TOML multi-line", '[database]\npassword = """\nhunter2\nsecondline77\n"""', "secondline77"],
  ["YAML quoted multi-line", 'password: "first line\n  secondline77\n  third"', "secondline77"],
  ["YAML plain continuation", "password: firstpart88\n  secondline77\nnext: 1", "secondline77"],
  ["a long hex assigned to a constant", 'const HMAC = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";', "9f86d081884c7d659a2feaa0c55ad015"],
  ["a long hex next to a secret name", 'sign(secretValue, "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08")', "9f86d081884c7d659a2feaa0c55ad015"],
];

describe("redactText: forms that used to get through", () => {
  for (const [form, text, secret] of MASKED) {
    it(`masks: ${form}`, () => {
      const r = redactText(text);
      expect(r.failed).toBeUndefined();
      expect(r.text, form).not.toContain(secret);
      expect(r.count, form).toBeGreaterThan(0);
    });
  }

  it("keeps the other values of a Secret document's neighbours and the structure", () => {
    const r = redactText("kind: ConfigMap\ndata:\n  color: blue\n---\nkind: Secret\ndata:\n  a: Zm9vYmFyMTIz\n");
    expect(r.text).toContain("color: blue");
    expect(r.text).toContain("kind: Secret");
    expect(r.text).toContain("a:");
  });

  it("keeps the host and the host-side of a URL with credentials", () => {
    expect(redactText("postgres://app:ab/cd+ef@db.internal:5432/app").text).toContain("db.internal:5432/app");
    expect(redactText("postgres://app:p@ssw0rd@db:5432/x").text).toContain("@db:5432/x");
    expect(redactText("app:Sup3rS3cret@tcp(db:3306)/x").text).toContain("tcp(db:3306)/x");
  });
});

/** A plain-word value: no rule knows it by its shape. */
const V = "quartz-pepper-41";
/** [form, text, the text as it is shown]: the value alone is masked, so that the command can still be read. */
const COMMANDS: [string, string, string][] = [
  // An assignment inside a line, or inside the value of another key.
  ["an assignment before a command", `run: API_KEY=${V} make`, "run: API_KEY=••• make"],
  ["a quoted assignment before a command", `- run: DB_PASSWORD="${V}" ./x.sh`, '- run: DB_PASSWORD="•••" ./x.sh'],
  ["an assignment in a quoted command", `run: "API_KEY=${V} make"`, 'run: "API_KEY=••• make"'],
  ["an assignment in the other quotes", `run: 'DB_PASSWORD="${V}" ./x.sh'`, `run: 'DB_PASSWORD="•••" ./x.sh'`],
  ["an assignment in a script of package.json", `"start": "API_KEY=\\"${V}\\" node x",`, '"start": "API_KEY=••• node x",'],
  ["an option with = in a quoted command", `command: "tool --token=${V}"`, 'command: "tool --token=•••"'],
  ["a query parameter", `url: "https://x.example/y?access_token=${V}"`, 'url: "https://x.example/y?access_token=•••"'],
  // An auth scheme and what it carries.
  ["Authorization: Bearer", `curl -H "Authorization: Bearer ${V}" https://x`, 'curl -H "Authorization: Bearer •••" https://x'],
  ["Authorization: Basic", `curl -H 'Authorization: Basic ${V}'`, "curl -H 'Authorization: Basic •••'"],
  ["Authorization: token", `curl -H "Authorization: token ${V}"`, 'curl -H "Authorization: token •••"'],
  ["another header with a scheme", `-H "X-Auth-Token: Bearer ${V}"`, '-H "X-Auth-Token: Bearer •••"'],
  ["git's extra header", `git -c http.extraheader="AUTHORIZATION: basic ${V}" fetch`, 'git -c http.extraheader="AUTHORIZATION: basic •••" fetch'],
  // user:password of curl and its like.
  ["curl -u", `curl -u me:${V} https://x`, "curl -u me:••• https://x"],
  ["curl --user", `curl --user me:${V} https://x`, "curl --user me:••• https://x"],
  ["curl --user=", `curl --user=me:${V}`, "curl --user=me:•••"],
  ["curl -u with quotes and spaces", `curl -u "me:my ${V}" https://x`, 'curl -u "me:•••" https://x'],
  ["curl -u behind other short options", `x=$(curl -sSu me:${V} https://x)`, "x=$(curl -sSu me:••• https://x)"],
  ["curl -u with a reference to the user", `curl -u \${{ secrets.USER }}:${V} https://x`, "curl -u ${{ secrets.USER }}:••• https://x"],
  ["curl over several lines", `curl \\\n  -u me:${V} \\\n  https://x`, "curl \\\n  -u me:••• \\\n  https://x"],
  ["curl as a list", `["curl", "-u", "me:${V}"]`, '["curl", "-u", "me:•••"]'],
  // -p after login.
  ["docker login -p", `docker login -u me -p ${V}`, "docker login -u me -p •••"],
  ["docker login -p with quotes", `run: 'docker login -u me -p "${V}" ghcr.io'`, `run: 'docker login -u me -p "•••" ghcr.io'`],
  ["login over several lines", `docker login -u me \\\n  -p ${V} \\\n  ghcr.io`, "docker login -u me \\\n  -p ••• \\\n  ghcr.io"],
  ["login as a list", `["login", "-u", "me", "-p", "${V}"]`, '["login", "-u", "me", "-p", "•••"]'],
  ["login -p with the value attached", `docker login -p${V} ghcr.io`, "docker login -p••• ghcr.io"],
  ["login -password", `tool login -username me -password ${V}`, "tool login -username me -password •••"],
  // An option named like a secret, and the next word or the next item of a list.
  ["an option and the next item", `args: ["--password", "${V}"]`, 'args: ["--password", "•••"]'],
  ["an option and the next item, plain", `args: [--password, ${V}]`, "args: [--password, •••]"],
  ["a plain option and a quoted next item", `args: [--password, "${V}"]`, 'args: [--password, "•••"]'],
  ["a plain option and a quoted next item, spaces", `args: [a, --password , 'my ${V}' , b]`, "args: [a, --password , '•••' , b]"],
  ["a plain option and a quoted next item, on to the next line", `args: [--password, "${V}",\n  b]`, 'args: [--password, "•••",\n  b]'],
  ["a list of a shell", `ARGS=("--password" "${V}")`, 'ARGS=("--password" "•••")'],
  ["a list of a shell, several words", `ARGS=(a '--password' 'my ${V}' "--token"  "${V}")`, `ARGS=(a '--password' '•••' "--token"  "•••")`],
  ["quoted words of a command in brackets", `X=$(tool "--password" "${V}")`, 'X=$(tool "--password" "•••")'],
  ["an option and the next item, one per line", `args:\n  - --password\n  - ${V}\n`, "args:\n  - --password\n  - •••\n"],
  ["an option and the next item, one per line, quoted", `args: [\n  "--api-key",\n  "${V}",\n]`, 'args: [\n  "--api-key",\n  "•••",\n]'],
  ["an option of any name that ends in a secret", `tool --client-secret ${V} x`, "tool --client-secret ••• x"],
  ["an option with one dash", `keytool -storepass ${V} x`, "keytool -storepass ••• x"],
  ["an option with a quoted value", `tool --password 'my ${V}' x`, "tool --password '•••' x"],
  ["an option with a value in two parts", `tool --password "my"${V} --token a"${V}"`, 'tool --password "•••" --token •••"'],
  ["an option with a value whose quote does not close", `tool --password "my ${V}`, 'tool --password "•••'],
  ["an option with its value on the next line", `# tool --password \\\n#   ${V} x`, "# tool --password \\\n#   ••• x"],
  ["an option with one dash and a u", `tool -auth-token ${V} x`, "tool -auth-token ••• x"],
  ["an option, a sign and a value", `--token = ${V}`, "--token = •••"],
  ["an option with empty quotes before the value", `tool --password ""${V} --token ''"${V}"`, `tool --password "•••" --token ''"•••"`],
  ["an option with a reference and more", `tool --password "$X"${V}`, 'tool --password "•••"'],
  ["an option with a value quoted in part", `tool --password ab'$'${V}`, "tool --password •••"],
  ["an option with a quoted value that starts with dashes", `tool --password "--${V}"`, 'tool --password "•••"'],
  // An option behind other text in a word.
  ["an option behind =", `MYSQL_ARGS=--password ${V}`, "MYSQL_ARGS=--password •••"],
  ["an option behind the = of another", `tool --args=--client-secret ${V}`, "tool --args=--client-secret •••"],
  ["an option in an element", `<commandlineArgs>--api-key ${V}</commandlineArgs>`, "<commandlineArgs>--api-key •••"],
  ...["#", "//", "|", "{", "(", ":", ";", "&", "---", "\\n", "run\\n", "\\t", "a"].map((front): [string, string, string] => [
    `an option behind ${front}`,
    `x = "${front}--token ${V}"`,
    `x = "${front}--token •••"`,
  ]),
  ["an option in an expression", "run: tool ${{ x || '--password " + V + "' }}", "run: tool ${{ x || '--password •••' }}"],
  ["curl -u behind an expression with an option", "curl ${{ x || '--silent' }} -u me:" + V, "curl ${{ x || '--silent' }} -u me:•••"],
  // The first item of a call: a next item of one word is a value, and so is every item behind another one.
  ["the first item of a call and one word", `args("--password", "${V}")`, 'args("--password", "•••")'],
  ["the first item of a call and one word, one per line", `args(\n  "--password",\n  "${V}",\n)`, 'args(\n  "--password",\n  "•••",\n)'],
  ["a list and several words", `["--password", "my ${V}"]`, '["--password", "•••"]'],
  ["a list and several words, one per line", `[\n  "--password",\n  "my ${V}",\n]`, '[\n  "--password",\n  "•••",\n]'],
  ["a later item of a call", `exec("mysql", "--password", "my ${V}")`, 'exec("mysql", "--password", "•••")'],
  ["a later item of a call, one per line", `exec(\n  "mysql",\n  "--password",\n  "my ${V}",\n)`, 'exec(\n  "mysql",\n  "--password",\n  "•••",\n)'],
  ["a command in a call", `run("--password 'my ${V}'")`, `run("--password '•••'")`],
  ["curl -u as the first item of a call", `curl("-u", "me:my ${V}")`, 'curl("-u", "me:•••")'],
  ["an item that starts like a short option", `run("--password", "-p${V}")`, 'run("--password", "•••")'],
  ["an item that starts like a short option, and more", `run("--password", "-p"${V})`, 'run("--password", "•••")'],
  // Dockerfile.
  ["ENV NAME value", `ENV API_KEY ${V}`, "ENV API_KEY •••"],
  ["ENV NAME value over the line", `ONBUILD ENV API_KEY my ${V} \\`, "ONBUILD ENV API_KEY ••• \\"],
  ["ARG NAME=value", `ARG API_KEY=${V}`, "ARG API_KEY=•••"],
  // A value under a key.
  ["GitLab: value", `API_KEY:\n  value: ${V}\n  description: The key\n`, "API_KEY:\n  value: •••\n  description: The key\n"],
  ["GitLab: value after description", `API_KEY:\n  description: The key\n  expand: false\n  value: "${V}"\n`, 'API_KEY:\n  description: The key\n  expand: false\n  value: "•••"\n'],
  ["a value beside another secret", `credentials:\n  password:\n    rotate: true\n  value: ${V}\n`, "credentials:\n  password:\n    rotate: true\n  value: •••\n"],
  ["a value of several lines", `API_KEY:\n  value: |\n    my\n    ${V}\n  description: d\n`, "API_KEY:\n  value: |\n    •••\n    •••\n  description: d\n"],
  ["a value of several lines beside a name", `- name: API_KEY\n  value: |\n    ${V}\n`, "- name: API_KEY\n  value: |\n    •••\n"],
];

describe("redactText: commands, as in CI files, sample environments and Dockerfiles", () => {
  for (const [form, text, shown] of COMMANDS) {
    it(`masks the value alone: ${form}`, () => {
      expect(redactText(text)).toMatchObject({ text: shown });
    });
  }

  it("a value in braces under a key is masked when it is a quoted text", () => {
    expect(redactText(`"adminPassword": {\n  "value": "${V}"\n}`).text).not.toContain(V);
    expect(redactText("password: {\n  value: form.password,\n}").text).toContain("value: form.password,");
  });

  it("the text of a masked block stays masked whatever its lines look like", () => {
    expect(redactText("password: |\n  ENV API_KEY $X y\n  curl -u me:$X y\n").text).toBe("password: •••\n  •••\n  •••\n");
  });
});

/** [form, text, the text as it is shown]: a JSON object that names a secret in one member and holds it in another. */
const NAMED_VALUES: [string, string, string][] = [
  ["the value right behind the name", `{"name": "DB_PASSWORD", "value": "${V}"}`, '{"name": "DB_PASSWORD", "value": "•••"}'],
  ["another member in between", `{"name":"DB_PASSWORD","type":"string","value":"${V}"}`, '{"name":"DB_PASSWORD","type":"string","value":"•••"}'],
  ["the value before the name", `{"value":"${V}","name":"DB_PASSWORD"}`, '{"value":"•••","name":"DB_PASSWORD"}'],
  [
    "one member per line, far in",
    `[\n          {\n            "name": "DB_PASSWORD",\n            "value": "${V}"\n          }\n]`,
    '[\n          {\n            "name": "DB_PASSWORD",\n            "value": "•••"\n          }\n]',
  ],
  ["capital letters", `{"Key":"DB_PASSWORD","Value":"${V}"}`, '{"Key":"DB_PASSWORD","Value":"•••"}'],
  ["a default", `{"name":"api_key","defaultValue":"${V}"}`, '{"name":"api_key","defaultValue":"•••"}'],
  ["a number", '{"name":"card_pin","value":4711}', '{"name":"card_pin","value":•••}'],
  ["an object as the value", `{"key":"x-api-key","value":{"stringValue":"${V}"}}`, '{"key":"x-api-key","•••":{"stringValue":"•••"}}'],
  ["a list as the value", `{"name":"tokens","values":["a","${V}"]}`, '{"name":"tokens","values":["•••","•••"]}'],
  ["a Kubernetes Secret", `{"kind":"Secret","metadata":{"name":"db"},"data":{"db-pw":"${V}"}}`, '{"kind":"Secret","•••":{"name":"•••"},"data":{"db-pw":"•••"}}'],
  ["a Python dict", `{'name': 'DB_PASSWORD', 'value': '${V}'}`, "{'name': 'DB_PASSWORD', '•••': '•••'}"],
  ["an object in quotes", `curl -d '{"name":"password","value":"${V}"}' https://x`, 'curl -d \'{"name":"password","•••":"•••"}\' https://x'],
  ["an apostrophe before it", `don't {"name":"DB_PASSWORD","value":"${V}"}`, 'don\'t {"name":"DB_PASSWORD","•••":"•••"}'],
  ["a brace in a text before it", `"x {": {"name":"DB_PASSWORD","note":"a } b","value":"${V}"}`, '"x {": {"name":"DB_PASSWORD","•••":"•••","value":"•••"}'],
  ["an object that is cut off", `{"name":"DB_PASSWORD","value":"${V}"`, '{"name":"DB_PASSWORD","•••":"•••"'],
  // The security and code reviews of this rule: each of these got through its first version.
  [
    "a brace and an apostrophe in a text before it",
    `{"name":"DB_PASSWORD","description":"The app's {env} password","value":"${V}"}`,
    `{"name":"DB_PASSWORD","description":"The app's {env} password","value":"•••"}`,
  ],
  ["a value with a brace and the other quote", `{"name":"DB_PASSWORD","value":"aB3{x'${V}"}`, '{"name":"DB_PASSWORD","value":"•••"}'],
  ["an object in quotes as the value", `{'name': 'DB_SECRET', 'value': '{"user":"admin","pw":"${V}"}'}`, "{'name': 'DB_SECRET', '•••': '•••'}"],
  ["values in a value", `{"key":"api_token","value":{"arrayValue":{"values":[{"stringValue":"${V}"}]}}}`, '{"key":"api_token","•••":{"arrayValue":{"values":[{"stringValue":"•••"}]}}}'],
  ["a default in a value", `{"name":"DB_PASSWORD","value":{"default":["${V}"]}}`, '{"name":"DB_PASSWORD","•••":{"default":["•••"]}}'],
  ["a Kubernetes Secret with its name last", `{"kind":"Secret","name":"db-password","data":{"pw":"${V}"}}`, '{"kind":"Secret","•••":"•••","•••":{"pw":"•••"}}'],
  ["a Kubernetes Secret with its name first", `{"name":"db-password","kind":"Secret","data":{"pw":"${V}"}}`, '{"name":"db-password","•••":"•••","•••":{"pw":"•••"}}'],
  ["bytes of Python", `{'name': 'DB_PASSWORD', 'value': b'${V}'}`, "{'name': 'DB_PASSWORD', '•••': b'•••'}"],
  ["a template text", `{"name": "DB_PASSWORD", "value": \`${V}\`}`, '{"name": "DB_PASSWORD", "value": `•••`}'],
  ["a text in three quotes", `{"name": "DB_PASSWORD", "value": """${V}"""}`, '{"name": "DB_PASSWORD", "•••": """•••"""}'],
  ["a call", `{"name": "DB_PASSWORD", "value": SecretStr("${V}")}`, '{"name": "DB_PASSWORD", "•••": SecretStr("•••")}'],
  ["numbers in a list", '{"name":"backup_tokens","values":[471100,123400]}', '{"name":"backup_tokens","values":[•••,•••]}'],
  ["the name one object further in", `{"field":{"name":"password","type":"text"},"value":"${V}"}`, '{"field":{"name":"password","type":"text"},"value":"•••"}'],
  ["a brace in a comment", `{"name":"DB_PASSWORD","type":"string", // closes }\n"value":"${V}"}`, '{"name":"DB_PASSWORD","•••":"string", // closes }\n"value":"•••"}'],
  ["a quote in a comment", `{"name":"DB_PASSWORD","type":"string",\n/* 5" */ "value":"${V}"}`, '{"name":"DB_PASSWORD","•••":"string",\n/* 5" */ "value":"•••"}'],
  ["a comment before the value", `{"name":"DB_PASSWORD","value": /* x */ "${V}"}`, '{"name":"DB_PASSWORD","•••": /* x */ "•••"}'],
  ["plainText", `{"name":"DB_PASSWORD","plainText":"${V}"}`, '{"name":"DB_PASSWORD","plainText":"•••"}'],
  ["valueString", `{"name":"DB_PASSWORD","valueString":"${V}"}`, '{"name":"DB_PASSWORD","valueString":"•••"}'],
  ["a path as the name", `{"Name":"/prod/db/password","Type":"String","Value":"${V}"}`, '{"Name":"/prod/db/password","Type":"String","Value":"•••"}'],
  ["a value that is cut off", `{"name":"DB_PASSWORD","value":"${V}\n`, '{"name":"DB_PASSWORD","•••":"•••"\n'],
  // The second look at both.
  ["the value one object further in", `{"name":"api_key","in":"header","schema":{"type":"string","default":"${V}"}}`, '{"name":"api_key","in":"header","schema":{"type":"string","default":"•••"}}'],
  ["the value in a list of objects", `{"name":"db_password","env":[{"value":"${V}"}]}`, '{"name":"db_password","env":[{"value":"•••"}]}'],
  ["name and value each one object further in", `{"field":{"name":"password"},"config":{"value":"${V}"}}`, '{"field":{"name":"password"},"config":{"value":"•••"}}'],
  ["a comment behind the key of the value", `{"name":"DB_PASSWORD","value" /* x */: "${V}"}`, '{"name":"DB_PASSWORD","•••" /* x */: "•••"}'],
  ["a format text of Python", `{'name': 'DB_PASSWORD', 'value': rf'${V}'}`, "{'name': 'DB_PASSWORD', '•••': rf'•••'}"],
  ["value_1", `{"name":"DB_PASSWORD","value_1":"${V}"}`, '{"name":"DB_PASSWORD","value_1":"•••"}'],
  ["an object in quotes under a key of a value", `{'payload': '{"name":"DB_PASSWORD","value":"${V}"}'}`, `{'payload': '{"name":"DB_PASSWORD","•••":"•••"}'}`],
  ["a text over several lines", `{"name": "DB_PASSWORD", "value": """a\n${V}\n""", "type": "x"}`, '{"name": "DB_PASSWORD", "value": •••\n•••\n•••, "type": "x"}'],
  ["a template over several lines", `{"name": "DB_PASSWORD", "value": \`a\n${V}\`}`, '{"name": "DB_PASSWORD", "value": •••\n•••}'],
  [
    "a Kubernetes Secret of many entries",
    `{"kind":"Secret","data":{${Array.from({ length: 60 }, (_, n) => `"k${n}":"${V}"`).join(",")}}}`,
    `{"kind":"Secret","•••":{${Array.from({ length: 60 }, (_, n) => `"k${n}":"•••"`).join(",")}}}`,
  ],
  ["a long list", `{"name":"recovery_tokens","values":[${Array(60).fill(`"${V}"`).join(",")}]}`, `{"name":"recovery_tokens","values":[${Array(60).fill('"•••"').join(",")}]}`],
];

/** A name in a text that is not JSON as a whole, or that holds a value no rule can say whose it is: the text counts as before OQ-COD-2. */
const NOT_SURE: string[] = [
  `{"name":"DB_PASSWORD","type":"x","value":${V}}`,
  `{"field":{"name":"password","type":"text"},"value":${V}}`,
  `{"name":"db-credentials","type":"x","data":{"pw":"${V}"}}`,
  `{"name":"DB_PASSWORD","x":{"y": 5" },"value":"${V}"}`,
  // The value is outside the list or the object that holds the name: the result of a query, a form.
  `{"columns":[{"name":"user","type":"text"},{"name":"password","type":"text"}],"values":[["bob","${V}"]]}`,
  `{"schema":{"fields":[{"name":"password","type":"STRING"}]},"data":[["bob","${V}"]]}`,
  `{"name":"q1","columns":[{"name":"password","type":"text"}],"values":[["bob","${V}"]]}`,
  `{"a":{"field":{"name":"password","type":"text"}},"value":"${V}"}`,
  `{"list":[{"name":"credentials","kind":"table"},{"name":"orders","value":"${V}"}]}`,
  `{"values":[{"name":"DB_PASSWORD","type":"x"},"${V}"]}`,
  `{"data":[{"name":"password","type":"text"},["bob","${V}"]]}`,
  `{"data":{"columns":[{"name":"password","type":"text"}],"rows":[["bob","${V}"]]}}`,
  `{"columns":[{"name":"password","type":"text"}],"rows":[["bob","${V}"]]}`,
  `[{"name":"DB_PASSWORD","type":"x"},"${V}"]`,
  '{"data":[{"name":"credentials","kind":"table"}]}',
  // In a comment, or behind what looks like one.
  `{"name": "DB_PASSWORD", "type": "string",\n // "value": "${V}"\n}`,
  `{"name": "DB_PASSWORD", "type": "string",\n # "value": "${V}"\n}`,
  `{"name": "DB_PASSWORD", "type": "string" /* "value": "${V}" */}`,
  `{"name": "DB_PASSWORD", "retries": 9 // 2, "value": "${V}"}`,
  // Two texts put together, a bracket of a pattern, JSON in JSON, a key in no quotes.
  `'{"name":"DB_PASSWORD","type":"string",' + '"value":"${V}"}'`,
  `{"name":"DB_PASSWORD","pattern":/[(]/,"value":"${V}"}`,
  `{"name":"DB_PASSWORD","pattern":/}/,"value":"${V}"}`,
  `{"name":"DB_PASSWORD","type":"x","config":"{\\"value\\":\\"${V}\\"}"}`,
  `{"name":"DB_PASSWORD","type":"x",value:"${V}"}`,
  ...['o["value"] = "V"', '$value = "V"', 'o[ "value" ] = "V"', 'o["values"][0] = "V"', 'o.value ||= "V"', "--value=V", "<value>V</value>", 'm.put("value", "V")', "--value V"].map(
    (behind) => `{"name":"DB_PASSWORD","type":"x"} ${behind.replace("V", V)}`,
  ),
  ...["\u00a0", "\u202f", "\f", " // real\n"].map((blank) => `{"name":"DB_PASSWORD","type":"x","value"${blank}: "${V}"}`),
  `{"name":"DB_PASSWORD","type":"x","command":["--value","${V}"]}`,
  `{"name":"DB_PASSWORD","type":"x","${"a.long.".repeat(20)}value":"${V}"}`,
  `{"name":"DB_PASSWORD","type":"x","--value=${V}":true}`,
  `{"name":"DB_PASSWORD","type":"x","value":null,"value":"${V}","value":null}`,
  // A text of a member gives the value.
  ...[
    "{\\u0022value\\u0022:\\u0022V\\u0022}",
    "{&quot;value&quot;:&quot;V&quot;}",
    "--value=V",
    "<value>V</value>",
    '{\\\\\\"value\\\\\\":\\\\\\"V',
    "put('value', 'V')",
    "run --value V",
    "value          = 'V'",
    "--set values[0]=V",
    "<add key='Db' value='V'/>",
    "o.value += 'V'",
    "o.value ??= 'V'",
    '{\\"value\\" /* real */ : \\"V\\"}',
    "&#34;value&#34;:&#34;V&#34;",
    "%22value%22:%22V%22",
    "{\\\\u0022value\\\\u0022:V}",
    "setValue('V')",
    "put('value', 471122, 'V')",
    "name,value\\nx,V",
    "value 4711 V",
    "$value V",
  ].map((member) => `{"name":"DB_PASSWORD","type":"x","config":"${member.replace("V", V)}"}`),
  // Broken quotes and brackets: the value looks as if it held the name.
  `{'env':[{'value':['it's {${V}',5],'param':'DB_PASSWORD','type':null}],'kind':'x'}`,
  `{"value":"a "b\\" {${V}","name":"DB_PASSWORD","type":"x"}`,
  `{"value":["${V}",5\n// ],"name":"DB_PASSWORD","type":"x"}`,
  `{"value": }"a \\"b\\" {${V}","kind":"x","name":"DB_PASSWORD","type":"x"}`,
  // What looks harmless in the value is not all of it.
  `{"name":"api_tokens","kind":"x","values":{"${V}":"true"}}`,
  `{"name":"DB_PASSWORD","type":"x","value":"string" /* "${V}" */}`,
];

describe("redactText: a name in a JSON object, and its value (OQ-COD-2)", () => {
  for (const [form, text, shown] of NAMED_VALUES) {
    it(`masks the value alone: ${form}`, () => {
      expect(redactText(text).text).toBe(shown);
      expect(secretIn(text)).not.toBeNull();
    });
  }
  it("names the secret and the line of the value, never the value", () => {
    expect(redactText(`{\n  "name": "DB_PASSWORD",\n  "type": "x",\n  "value": "${V}"\n}`).items).toEqual([{ line: 4, key: "DB_PASSWORD", kind: "key value" }]);
  });
  it("a name in a list is no secret", () => {
    for (const text of [
      '[{"name": "credentials", "kind": "table"}]',
      '[{"name":"credentials","kind":"table","description":"Hashed sign-in details.","owner":"Identity team","sensitive":true}]',
      '[{"asset":"credentials","mode":"write","ops":"CU"}]',
      '{\n  "name": "js-tokens",\n  "version": "4.0.0"\n}',
      '{"name":"DB_PASSWORD","valueFrom":"the-vault"}',
      '{"name":"DB_PASSWORD","value":"${DB_PASSWORD}"}',
      '{"name":"orders","value":"12 a day"}',
      '{"list":[{"name":"credentials"},{"name":"orders","value":"12 a day"}]}',
      '{"items":[{"name":"credentials","kind":"table"},{"name":"orders","kind":"table"}],"next":null,"data":[]}',
      '{"name":"credentials","kind":"table","default":true,"example":"${EXAMPLE}"}',
      '[{"id":"rotate-credentials","name":"Rotate","technologies":["SFTP","Go"],"description":"The app\'s {one}, 3 a day: \\"hashed\\""}]',
      '[{"name":"credentials","kind":"table","description":"Customer data, hashed. The raw values (salted) and default. No example"}]',
      '[{"name":"credentials","kind":"table","description":"Raw data & logs","owner":"<payee IBAN>"}]',
      '[{"name":"credentials","kind":"table","description":"The data\'s owner keeps the current value."}]',
    ])
      expect(redactText(text), text).toEqual({ text, count: 0, items: [] });
  });
  it("a value nobody can tell from here keeps the text one that may hold a secret", () => {
    for (const text of NOT_SURE) expect(secretIn(text), text).not.toBeNull();
    for (const text of [`{"name":"DB_PASSWORD","value":${V}}`, `{"name":"db-credentials","data":{"pw":"${V}"}}`]) expect(secretIn(text), text).not.toBeNull();
  });
  it("hides whatever the older rules hide: the values are masked behind them", () => {
    for (const text of [
      `const rule = {"name":"api_token","value":/"/g,"password":"${V}"};`,
      `{"name":"DB_PASSWORD","value":"abc,"password":"${V}"}`,
      `{"name": "DB_PASSWORD", "value": "5" disk", "password": "${V}"}`,
      `{"name":"DB_PASSWORD","default":"blue"\n"password","${V}"`,
      `{"name":"DB_PASSWORD","value":"token="${V}"}`,
    ])
      expect(redactText(text).text, text).not.toContain(V);
  });
  it("a value that a choice lets through is no value left: the name beside it stays too", () => {
    const text = `{"name":"DB_PASSWORD","type":"x","values":["${V}"]}`;
    // Each item of the preview can be chosen, whatever else is: in code, what the next key holds is an item too.
    const code = 'const t = {\n  "name": "credentials",\n  "columns": {\n    "id": "uuid",\n    "email": "citext"\n  }\n};';
    // A mask that takes the last bracket along ends the JSON: the text is judged as it came.
    const data = `{\n  "label": "apiKey",\n  "password": "${V}"}`;
    for (const [whole, lines] of [
      [code, [3, 5]],
      [data, [3]],
    ] as const) {
      const send = (sendAsIs: { file: string; line: number; key: string }[]) => {
        const s = new RedactionScope({ sendAsIs });
        return { text: withRedaction(s, () => redactItem({ key: "note", kind: "note" }, whole)).text, report: s.report(new Set(["note"]), []) };
      };
      const listed = send([]).report.masked.map(({ file, line, key }) => ({ file, line, key: key! }));
      expect(listed.map((x) => x.line)).toEqual(lines);
      for (const chosen of [listed, ...listed.map((x) => [x])]) expect(send(chosen).report).toMatchObject({ unknown: [], sentAsIs: chosen });
      expect(send(listed).text).toBe(whole);
    }
    const scope = new RedactionScope({ notSecret: [{ pattern: "DB_*" }] });
    expect(withRedaction(scope, () => redactItem({ key: "note", kind: "note" }, text))).toEqual({ text, count: 0, items: [] });
  });
  it("every rule applies to the texts of the files next to a handoff prompt", () => {
    const text = `{"name":"DB_PASSWORD","type":"x","value":"${V}"}`;
    expect(redactValue({ notes: [text] })).toEqual({ notes: ['{"name":"DB_PASSWORD","type":"x","value":"•••"}'] });
  });
  it("a second pass over a redacted text, whole or cut, changes nothing", () => {
    const numbered = (lines: string[], first: number) => `### a.json (cut)\n\`\`\`\n${lines.map((l, i) => `${first + i}: ${l}`).join("\n")}\n\`\`\``;
    const other = '### b.ts (1 line)\n```\n1: /* x */ import { x } from "./other"; const d = { "default": "blue", "value": 5 };\n```';
    const texts = [
      ...NAMED_VALUES.map(([, text]) => text),
      ...NOT_SURE,
      `{"default":"blue" "name":"pin","value":"v" "name":"token"}`,
      '{"type":"token",\nname: DB_PASSWORD\n"value": """',
      `{'':'pin''v':\nname:PASS\n"value":{\n"value":a`,
      `[{"type":"token","kind":{"value":[["a","${V}"]],"note":"x","name":"y"' + '},"password":[{"value":null},5]}]`,
      '{\n "name": "design-tokens",\n "values": [ /* generated\n and more\n */ "a", "b" ]\n}',
      JSON.stringify(
        [
          { name: "credentials", kind: "table" },
          { name: "DB_PASSWORD", type: "x", value: V },
          { name: "design-tokens", values: Array(60).fill("c") },
        ],
        null,
        2,
      ),
      '{"name":"credentials","kind":"table","description":"a long text"}',
    ];
    for (const text of texts) {
      const once = redactText(text).text;
      expect(redactAgain(once).text).toBe(once);
      const lines = once.split("\n");
      for (let from = 0; from < Math.min(lines.length, 12); from++)
        for (let to = from + 1; to <= Math.min(lines.length, 14); to++) {
          const pack = `${numbered(lines.slice(from, to), from + 1)}\n${other}`;
          expect(redactAgain(pack).text, pack).toBe(pack);
        }
      const cut = redactText(text.slice(0, Math.floor(text.length / 2))).text;
      expect(redactAgain(`${numbered(cut.split("\n"), 1)}\n${other}`).text).toBe(`${numbered(cut.split("\n"), 1)}\n${other}`);
    }
  });
  it("a name and a value side by side stay a secret where no object says what is what", () => {
    for (const text of ['["password", "hunter22"]', 'put("password", "hunter22")', '{"a": f("password", "hunter22")}']) expect(redactText(text).text, text).not.toContain("hunter22");
    // The same in words, and a flag with its value (a line's condition).
    for (const text of ["credentials: CU", "token-refresh-v2 = on", '{"flag":"token-refresh-v2","value":"on"}']) expect(redactText(text).count, text).toBe(1);
  });
  it("is linear in a text made to be slow", () => {
    const hostile = [
      '"'.repeat(1e6),
      '"\\'.repeat(5e5),
      "{[".repeat(5e5),
      " '".repeat(5e5),
      '{"name":"token",'.repeat(6e4),
      "'{\"".repeat(3e5),
      '{"value":{'.repeat(1e5),
      '{"a"' + " ".repeat(1e6),
      "[".repeat(5e5) + "}]".repeat(2e5),
      // JSON in quotes, where each escaped quote could open a text; values in values; comments that never close.
      '"' + ' \\"'.repeat(3e5) + " {' \"",
      '"' + "{'\\\"".repeat(2.5e5) + '"',
      '{"name":"token","value":'.repeat(4e4) + '"x"' + "}".repeat(4e4),
      "{" + "/*".repeat(5e5),
      "{" + " # '{\"".repeat(1.6e5),
      `'{"${"/*".repeat(4e5)}'${"x".repeat(1e5)}*/`,
      `'{"//' `.repeat(1.2e5),
      '{"value":' + " ".repeat(4e5) + "1:".repeat(3e5),
      `{"id":"token",${'"x":{"id":"token"},'.repeat(2e4)}${'"data":{"x":"y"},'.repeat(2e4)}}`,
      `[{"name":"token","type":"x"},{"n":"${"\\\\".repeat(4e5)}"}]`,
      ...['"value" /**/', "/*x/**/", '/**//*"x"', '"value"' + " ".repeat(50), "\"\"\"'''`", '{"value":"""'].map((x) => `{"name":"token","type":"x",${x.repeat(Math.floor(8e5 / x.length))}`),
      // JSON as a whole, which is looked at once more for values.
      ...['"a:":"value:"', '{"a":[[]]}', '"\\u0022value"', "1", '"' + "a.".repeat(500) + '"'].map(
        (x) =>
          `[{"name":"token","type":"x","l":[${Array(Math.floor(8e5 / x.length))
            .fill(x.startsWith('"a:') ? `{${x}}` : x)
            .join(",")}]}]`,
      ),
      `[{"name":"token","type":"x"},${"[".repeat(4e5)}${"]".repeat(4e5)}]`,
      `{"name":"token","value":${" ".repeat(5e5)}${"()".repeat(2e5)}`,
      `{"name":"token","value":${"[".repeat(1e5)}${'"a",'.repeat(1e5)}`,
      `${'{"name":"token","value":'.repeat(3e4)}[${'"a",'.repeat(1e5)}`,
    ];
    for (const text of hostile) {
      const t = performance.now();
      redactText(text);
      expect(performance.now() - t, text.slice(0, 12)).toBeLessThan(2000 * scaleFactor);
    }
  });
});

/** A secret that no rule knows by its shape: it is hidden for its name alone. */
const S = "S3cret99x";
/** [text, the text as it is shown]: the key stands where another key has its value, or in the marks of Markdown. */
const OTHER_KEYS: [string, string][] = [
  ["The login: token = abcDEF123456ghiJKL7890", "The login: token = •••"],
  [`Staging database: password = ${S}`, "Staging database: password = •••"],
  [`The login: password: ${S}`, "The login: password: •••"],
  [`// The login: password = ${S}, as before`, "// The login: password = •••, as before"],
  [`a: token: ${S}`, "a: token: •••"],
  [`a: b: token = ${S}`, "a: b: token = •••"],
  [`a: b: c: token = ${S}`, "a: b: c: token = •••"],
  [`first = second = db_password = ${S}`, "first = second = db_password = •••"],
  [`db:password = ${S}`, "db:password = •••"],
  [`db:password: ${S}`, "db:password: •••"],
  [`The login: password:${S}`, "The login: password:•••"],
  [`Config::token = "${S}"`, 'Config::token = "•••"'],
  [`The login:\ttoken\t=\t${S}`, "The login:\ttoken\t=\t•••"],
  [`The login: token = ${S}\r\nnext: 1`, "The login: token = •••\r\nnext: 1"],
  [`case 'a': token := ${S}`, "case 'a': token := •••"],
  // In quotes: the value, the key, all of it.
  [`The login: token = "${S}"`, 'The login: token = "•••"'],
  [`The login: password: 'my ${S} too'`, "The login: password: '•••'"],
  [`The login: token = \`${S}\`.`, "The login: token = `•••`."],
  [`The login: token = "${S}`, 'The login: token = "•••'],
  [`The login: "token": "${S}"`, 'The login: "token": "•••"'],
  [`note: "password: ${S} and more"`, 'note: "password: ••• and more"'],
  [`{"note": "The login: token = ${S}"}`, '{"note": "The login: token = •••"}'],
  [`{"note": "The login: token = \\"${S}\\""}`, '{"note": "The login: token = \\"•••\\""}'],
  [`{"note": "Say \\"login: token = ${S}\\" to it"}`, '{"note": "Say \\"login: token = •••\\" to it"}'],
  ['const live: Token = "abcDEF123456";', 'const live: Token = "•••";'],
  // Markdown: a list, bold, code.
  [`- The login: token = ${S}`, "- The login: token = •••"],
  [`- **The login:** token: ${S}`, "- **The login:** token: •••"],
  [`The login: **token**: ${S}`, "The login: **token**: •••"],
  [`The login: **token:** ${S}`, "The login: **token:** •••"],
  [`The login: *token* = **${S}**`, "The login: *token* = •••"],
  [`- **token**: ${S}`, "- **token**: •••"],
  [`- **token:** ${S}`, "- **token:** •••"],
  [`- \`API_KEY\`: \`${S}\``, "- `API_KEY`: `•••`"],
  // A password is what a person chose; a long value goes as a whole.
  ["The login: password = 47110815", "The login: password = •••"],
  ["The login: password = Sup!er-Secret", "The login: password = •••"],
  ["The login: password = correct-horse-battery", "The login: password = •••"],
  ["The login: password = S3c(ret99x", "The login: password = •••"],
  [`The login: password = ${"a1!".repeat(100)} x`, "The login: password = ••• x"],
];

describe("redactText: a key that stands where another key has its value", () => {
  for (const [text, shown] of OTHER_KEYS) {
    it(`masks the value alone: ${text.slice(0, 80).replace(/\n/g, " / ")}`, () => {
      expect(redactText(text)).toMatchObject({ text: shown, count: 1 });
      expect(secretIn(text)).not.toBeNull();
      // Prompts are redacted twice, the second time behind other text.
      expect(redactText(shown)).toMatchObject({ text: shown, items: [] });
      expect(redactAgain(`12: ${shown}\nnote: ${shown}`).text).toBe(`12: ${shown}\nnote: ${shown}`);
    });
  }

  it("keeps words, types, code, counts, references and IDs", () => {
    for (const text of [
      "the rule: token = one word per session",
      "const t: Token = await load();",
      'const kind: TokenKind = "refresh";',
      "s: Session = getSession()",
      "s: Session = requests.Session(app2, config)",
      "s: Session = create_session2(app,\n  config)",
      "on: (session: ClientHttp2Session) => void",
      "on: (token: OAuth2Token<string>) => void",
      "case x: password = readLine(3)",
      "this.a = password = form.password;",
      "limits: max_tokens = 128000",
      "the header: token: checked, then kept",
      "the policy: password: hashed.",
      "the form: password: re-entered twice",
      "the form: password: required",
      'log: "a token = " + t1 + " and more";',
      "log: `a token = ` + token12 + ` and more`;",
      "x: token == 'abc12345'",
      "the login: token = ${TOKEN_2024}",
      "the login: token = <your-token-1234>",
      "the login: token: process.env.API_TOKEN_2",
      "url: http://session:8080/api/v1",
      "url: http://token-service:8080/api/v1",
      "image: token-service:2.1.0-alpine",
      "fact: dir:session:oauth2-login",
      'run = "shop.token:refresh_token1"',
      '"PUT /api/people/:name/password": "hub.admin2"',
      '"./lib/tokenize": "./lib/tokenize2.js"',
    ])
      expect(redactText(text), text).toEqual({ text, count: 0, items: [] });
  });

  it("reads one line at a time and keeps every line", () => {
    for (const [text, shown] of [
      [`The login:\ntoken = ${S}\nnext`, "The login:\ntoken = •••\nnext"],
      [`The login:\n- **token** = ${S}\nnext`, "The login:\n- **token** = •••\nnext"],
      ["The login: password:\n- form-123\nnext", "The login: password:\n- form-123\nnext"],
    ] as const)
      expect(redactText(text).text).toBe(shown);
  });

  it("hides no less of a line that the last check hides whole", () => {
    expect(redactText(`note: "the token = ${S} and its other half"`).text).toBe("••• (line hidden: it looked like it held a secret)");
  });

  it("names the key and the line, and a choice to send the value as it is lets it through", () => {
    const text = `The staging system.\nThe login: token = ${S}, for now.`;
    expect(redactText(text).items).toEqual([{ line: 2, key: "token", kind: "key value" }]);
    const spot = { file: "note", line: 2, key: "token" };
    const scope = new RedactionScope({ sendAsIs: [spot] });
    expect(withRedaction(scope, () => redactAgain(redactItem({ key: "note", kind: "note" }, text).text)).text).toBe(text);
    expect(scope.report(new Set(["note"]), [])).toMatchObject({ masked: [], sentAsIs: [spot], unknown: [] });
  });
});

/** [what stands under the empty variable, the text, the text as sent, the masked items]. */
const NEXT_VARIABLE: [string, string, string, { line: number; key: string }[]][] = [
  ["the next variable", "API_KEY=\nLOG_LEVEL=debug\n", "API_KEY=\nLOG_LEVEL=debug\n", []],
  ["a name of one word", "DB_PASSWORD=\nPORT=5432\nDEBUG=true\n", "DB_PASSWORD=\nPORT=5432\nDEBUG=true\n", []],
  ["names with digits", "API_KEY=\nOAUTH2_URL=x1\nB_KEY=\nK8S_NS=y2\n", "API_KEY=\nOAUTH2_URL=x1\nB_KEY=\nK8S_NS=y2\n", []],
  ["blanks behind the =", "API_KEY= \t\nLOG_LEVEL=debug\n", "API_KEY= \t\nLOG_LEVEL=debug\n", []],
  ["blank lines between", "API_KEY=\n\n  \nLOG_LEVEL=debug\n", "API_KEY=\n\n  \nLOG_LEVEL=debug\n", []],
  ["Windows line ends", "API_KEY=\r\nLOG_LEVEL=debug\r\nPORT=1\r\n", "API_KEY=\r\nLOG_LEVEL=debug\r\nPORT=1\r\n", []],
  ["export", "export API_KEY=\nexport LOG_LEVEL=debug\n", "export API_KEY=\nexport LOG_LEVEL=debug\n", []],
  ["a properties file", "db.password=\ndb.host=localhost\n", "db.password=\ndb.host=localhost\n", []],
  ["the same indent", "  API_KEY=\n  LOG_LEVEL=debug\n", "  API_KEY=\n  LOG_LEVEL=debug\n", []],
  ["a quoted value", 'API_KEY=\nAPP_NAME="My App"\n', 'API_KEY=\nAPP_NAME="My App"\n', []],
  ["a secret", "API_KEY=\nDB_PASSWORD=hunter2\n", "API_KEY=\nDB_PASSWORD=•••\n", [{ line: 2, key: "DB_PASSWORD" }]],
  ["a secret, Windows line ends", "API_KEY=\r\nDB_PASSWORD= letmein\r\n", "API_KEY=\r\nDB_PASSWORD= •••\r\n", [{ line: 2, key: "DB_PASSWORD" }]],
  ["several empty secrets", "A_KEY=\nB_SECRET=\nC_TOKEN=realsecret\n", "A_KEY=\nB_SECRET=\nC_TOKEN=•••\n", [{ line: 3, key: "C_TOKEN" }]],
  ["empty secrets of one word", "API_KEY=\nSECRET=\nTOKEN=realsecret\n", "API_KEY=\nSECRET=\nTOKEN=•••\n", [{ line: 3, key: "TOKEN" }]],
  ["an empty secret and a value under both", "A_KEY=\nB_SECRET=\nhunter2abc\n", "A_KEY=\nB_SECRET=\n•••\n", [{ line: 3, key: "B_SECRET" }]],
  ["an empty secret under a plain variable", "LOG_LEVEL=\nB_SECRET=\nhunter2abc\n", "LOG_LEVEL=\nB_SECRET=\n•••\n", [{ line: 3, key: "B_SECRET" }]],
  ["an empty secret and a comment", "A_KEY=\nB_SECRET=\n\n# Logging\nLOG_LEVEL=debug\n", "A_KEY=\nB_SECRET=\n\n# Logging\nLOG_LEVEL=debug\n", []],
];

/** [what stands there, the text, the text as sent]: a value, or what cannot be told from one. */
const VALUE_BELOW: [string, string, string][] = [
  ["a YAML value", "password:\n  hunter2\n", "password:\n  •••\n"],
  ["a YAML value with an =", "password:\n  my_word=b\n", "password:\n  •••\n"],
  ["a YAML block", "password: |\n  a=b\n  c_d=e\n", "password: •••\n  •••\n  •••\n"],
  ["a line that goes on", "PASSWORD = \\\n abc=def\n", "PASSWORD = •••\n •••\n"],
  ["lines that go on", "API_KEY=\\\nLOG_LEVEL=debug\\\nabc\nPORT=1\n", "API_KEY=•••\n•••\n•••\nPORT=1\n"],
  ["a line that goes on, Windows line ends", "PASSWORD=\\\r\nabc=def\r\n", "PASSWORD=•••\r\n•••\r\n"],
  ["an INI value that goes on, indented", "api_key=\n  my_word=b\n", "api_key=\n  •••\n"],
  ["blanks around the =", "api_key =\nlog_level=debug\n", "api_key =\n•••\n"],
  ["base64 with one =", "API_KEY=\nQUJDREVGR0g=\n", "API_KEY=\n•••\n"],
  ["base64 with two =", "API_KEY=\nQUJDREVGR0hJSg==\n", "API_KEY=\n•••\n"],
  ["base64 in capitals", "API_KEY=\nQUJDREVGR0VBQUJD=\n", "API_KEY=\n•••\n"],
  ["base64 of one case", "API_KEY=\nQUJD=\n", "API_KEY=\n•••\n"],
  ["base32", "API_KEY=\nMFRGGZDFMZTWQ2L=\n", "API_KEY=\n•••\n"],
  ["base32 that holds the name of a secret", "API_KEY=\nMQNDIVDACVVSZO5=\n", "API_KEY=\n•••\n"],
  ["two = behind a name", "API_KEY=\nLOG_LEVEL==\n", "API_KEY=\n•••\n"],
  ["random text with an = in it", "API_KEY=\nx7Gh2=kL9\n", "API_KEY=\n•••\n"],
  ["random text with capitals in front of the =", "API_KEY=\nQWK=8sK2x7Lm\n", "API_KEY=\n•••\n"],
  ["random letters behind the =", "password=\nhwi=OYBAodaBXfpPT\n", "password=\n•••\n"],
  ["another letter case", "PASSWORD=\nabc=def\n", "PASSWORD=\n•••\n"],
  ["a connection string", "DB_SECRET=\nAccountName=shop\n", "DB_SECRET=\n•••\n"],
  ["a quoted value", 'API_KEY=\n"abc=def"\nX=1\n', 'API_KEY=\n"•••"\nX=1\n'],
  ["a quoted key", '"API_KEY"=\nLOG_LEVEL=debug\n', '"API_KEY"=\n•••\n'],
  ["JSON", '{"password":\n  "abc=def"}\n', '{"password":\n  "•••"}\n'],
  ["a JS object", "const o = { password:\n  my_word=b };\n", "const o = { password:\n  ••• };\n"],
  ["a call", "connect(password=\nmy_word=b)\n", "connect(password=\n•••)\n"],
  ["a diff", "+API_KEY=\n+LOG_LEVEL=debug\n", "+API_KEY=\n•••\n"],
  ["a list", "- API_KEY=\n  LOG_LEVEL=debug\n", "- API_KEY=\n  •••\n"],
  ["what looks like a sign and is none", "API_KEY=\n#hunter2\nX=1\n", "API_KEY=\n•••\nX=1\n"],
  ["a value that starts with signs", "API_KEY=\n%%;hunter2\n", "API_KEY=\n•••;hunter2\n"],
];

/** [what it is, the text, the text as sent, the lines of the masked items]. */
const OVER_LINES: [string, string, string, number[]][] = [
  // What code joins to a string that ends on a later line, and a quote with a \ in front of it.
  ["pieces joined with a \\", 'SECRET_KEY = "django-insecure-8f3k\\\n    29dkq0zmx1" \\\n    "p4vqw7tn"\n', 'SECRET_KEY = "•••\n" \\\n    •••\n', [1, 3]],
  ["pieces joined with a +", 'const password = "abcd1234\\\n    efgh5678" +\n    "ijkl9012";\n', 'const password = "•••\n" +\n    •••\n', [1, 3]],
  ["a quote behind a \\ on a later line", 'password: "abcd1234\\\n  ef\\"gh5678\\\n  ijkl9012"\n', 'password: "•••\n"•••\n  •••\n', [1, 2, 3]],
  ["a quote behind a \\ on the first line", 'password:\n  "hunt\\"er\n  2secret"\n', 'password:\n  "•••\n"\n', [2]],
  ["the same behind the key", 'PASSWORD="hunt\\"er\n2secret"\nX=1\n', 'PASSWORD="•••\n"\nX=1\n', [1]],
  // A key that stands first under another one.
  ["a key under a key", "db:\n  password:\n    hunter2abc\n", "db:\n  password:\n    •••\n", [3]],
  ["a secret key under a secret key", "a_secret:\n  b_secret:\n    hunter2abc\n", "a_secret:\n  b_secret:\n    •••\n", [3]],
  ["a quoted key under a key", 'db:\n  "password":\n    hunter2abc\n', 'db:\n  "password":\n    •••\n', [3]],
  // An empty secret above another one, whose name does not say that it is one.
  ["mixed letter case", "dbPassword=\napiToken=\nhunter2abc\n", "dbPassword=\n•••\n•••\n", [2, 3]],
  ["a name with a -", "API_KEY=\nclient-secret=\nhunter2abc", "API_KEY=\n•••\n•••", [2, 3]],
  ["a short name", "API_KEY=\nPASS=\nhunter2abc", "API_KEY=\n•••\n•••", [2, 3]],
  ["a name of one word", "API_KEY=\nSESSION=\nhunter2abc", "API_KEY=\n•••\n•••", [2, 3]],
  // A value with a \ right behind it.
  ["a value that goes on behind a \\", "API_KEY=abcd1234\\\nefgh5678\nX=1\n", "API_KEY=•••\n•••\nX=1\n", [1, 2]],
  ["a value over three lines", "export API_KEY=abcd\\\nefgh\\\nijkl\nX=1\n", "export API_KEY=•••\n•••\n•••\nX=1\n", [1, 2, 3]],
  ["a quoted value that goes on behind a \\", 'PASSWORD="hunter\\\n2secret"\nX=1\n', 'PASSWORD="•••\n"\nX=1\n', [1]],
  ["single quotes", "PASSWORD='hunter\\\n2secret' \\\n  LOG=1\n", "PASSWORD='•••\n' \\\n  LOG=1\n", [1]],
  ["quotes that do not close", 'PASSWORD="hunter\\\n2secret\nX=1\n', 'PASSWORD="•••\n•••\nX=1\n', [1, 2]],
  ["another secret behind it", "API_KEY=abcd\\\nefgh\nDB_PASSWORD= \\\n  hunter2\n", "API_KEY=•••\n•••\nDB_PASSWORD= •••\n  •••\n", [1, 2, 3, 4]],
  ["a key with nothing but a \\ on such a line", "API_KEY=abcd\\\nDB_PASSWORD=\\\n  one \\\n  two\nX=1\n", "API_KEY=•••\n•••\n  •••\n  •••\nX=1\n", [1, 2, 3, 4]],
  // A quoted value on the next line.
  ["quotes on the next line", "password=\n  'first\n  second'\nX=1\n", "password=\n  '•••\n'\nX=1\n", [2]],
  ["quotes on the next line, over three lines", 'password:\n\n  "first\n  middle\n  second"\nx: 1\n', 'password:\n\n  "•••\n•••\n"\nx: 1\n', [3]],
  ["triple quotes on the next line", 'api_key =\n"""\nab cd\n"""\nx = 1\n', 'api_key =\n"""•••\n•••\n"""\nx = 1\n', [2]],
  ["quotes on the next line that do not close", 'password:\n  "first\n  second\nx: 1\n', 'password:\n  "•••\n  •••\nx: 1\n', [2, 3]],
  // Where the next quote ends no string.
  ["the quote of another secret", "DB_PASSWORD='hunter\nLOG=1\nAPI_KEY='a b' # x\n", "DB_PASSWORD='•••\n•••\nAPI_KEY='•••'\n", [1, 3]],
  ["the quote of another key", 'token: "hunter\n"db_password": "a b"\n', 'token: "•••\n"db_password": "•••"\n', [1, 2]],
  ["the quote of another text", 'DB_PASSWORD="hunter\\\ntool --password "a b"\n', 'DB_PASSWORD="•••\n"•••\n', [1, 2]],
  ["a word that goes on behind the quotes", 'PASSWORD="hunter\n2sec"ret LOG=1\n', 'PASSWORD="•••\n"•••\n', [1, 2]],
];

/** A sign on the line under an empty key, with no letter or digit: no value, so nothing is masked. */
/** What stands behind a sign under a key, and looks like a secret: [form, text, sent, the lines listed]. */
const BEHIND_SIGN: [string, string, string, number[]][] = [
  ["a list", "apiKeys:\n  - hunter2abc\n  - Zq8sk2xx\nx: 1\n", "apiKeys:\n  - •••\n  - •••\nx: 1\n", [2, 3]],
  ["a list that is not indented", "PASSWORD=\n- hunter2abc", "PASSWORD=\n- •••", [2]],
  ["a list in a text", "The password:\n\n- hunter2abc\n", "The password:\n\n- •••\n", [3]],
  ["quoted entries", "token:\n  - \"hunter2abc\"\n  - 'Zq8sk2xx'", "token:\n  - \"•••\"\n  - '•••'", [2, 3]],
  ["a sentence in quotes", 'password:\n  - "correct horse battery"\n', 'password:\n  - "•••"\n', [2]],
  ["a list in brackets", 'client_secret:\n  [ "hunter2abc", Zq8sk2xx1 ] # two', 'client_secret:\n  [ "•••", ••• ] # two', [2, 2]],
  ["a list with a comment and an entry that is no secret", "password:\n  - one\n  - hunter2abc # old\n", "password:\n  - one\n  - ••• # old\n", [3]],
  ["a value in a comment", "PASSWORD=\n# hunter2abc\nPORT=1\n", "PASSWORD=\n# •••\nPORT=1\n", [2]],
  ["base64 in a list", "secret_key:\n  - QUJDREVGR0g5==\n  - QUJDREVGR0g1Mjg=\n", "secret_key:\n  - •••\n  - •••\n", [2, 3]],
];
const SIGN_BELOW = [
  "API_KEY=\n# get one at https://x.example/keys/12345678\n",
  "API_KEY=\n# https://x.example/keys/12345678\n",
  "- API_KEY=\n- LOG_LEVEL=debug1\n- PORT=54321234",
  "secrets:\n  - db_password\n  - api_key\n",
  "password:\n  - use at least 12 characters\n",
  "API_KEY=\n\n# Logging\nLOG_LEVEL=debug\n",
  "- API_KEY=\n- LOG_LEVEL=debug",
  "| API_KEY=\n| LOG_LEVEL=debug\n",
  "A_KEY=\nB_SECRET=\n# Logging\nLOG_LEVEL=debug\n",
  "password:\n  - one\n  - two\n",
  "token:\n---\nx: 1\n",
  "API_KEY=\n'\n",
];

describe("redactText: the line under a key with nothing behind it", () => {
  /** Prompts are redacted twice: the second time changes nothing, also behind the line numbers of an excerpt. */
  const staysAsSent = (sent: string) => {
    expect(redactText(sent)).toMatchObject({ text: sent, items: [] });
    const numbered = sent
      .split("\n")
      .map((l) => `7: ${l}`)
      .join("\n");
    expect(redactAgain(numbered).text).toBe(numbered);
  };
  for (const [form, text, sent, items] of NEXT_VARIABLE) {
    it(`is another variable and no value: ${form}`, () => {
      const r = redactText(text);
      expect(r.text).toBe(sent);
      expect(r.items).toEqual(items.map((i) => ({ ...i, kind: "key value" })));
      staysAsSent(sent);
    });
  }
  for (const [form, text, sent] of VALUE_BELOW) {
    it(`stays hidden: ${form}`, () => {
      expect(redactText(text).text).toBe(sent);
      expect(secretIn(text)).not.toBeNull();
      staysAsSent(sent);
    });
  }
  for (const [form, text, sent, rows] of OVER_LINES) {
    it(`is hidden over the lines: ${form}`, () => {
      const r = redactText(text);
      expect(r.text).toBe(sent);
      expect([...new Set(r.items.map((i) => i.line))].sort((a, b) => a - b)).toEqual(rows);
      staysAsSent(sent);
    });
  }
  it("a sign there is no value: it stays and is not listed", () => {
    for (const text of SIGN_BELOW) {
      expect(redactText(text), text).toMatchObject({ text, count: 0, items: [] });
      staysAsSent(text);
    }
    // Not in quotes, and not behind an "=": there it is the value.
    expect(redactText('password:\n  "!#%"\n').text).toBe('password:\n  "•••"\n');
    expect(redactText("password=!#%\n").text).toBe("password=•••\n");
    // What the other rules find behind it is hidden as before.
    expect(redactText("API_KEY=\n# DB_PASSWORD=hunter2\n")).toMatchObject({ text: "API_KEY=\n# DB_PASSWORD=•••\n", items: [{ line: 2, key: "DB_PASSWORD" }] });
  });
  it.each(BEHIND_SIGN)("behind a sign: %s", (_form, text, sent, rows) => {
    const r = redactText(text);
    expect(r.text).toBe(sent);
    expect(r.items.map((i) => i.line)).toEqual(rows);
    expect(secretIn(text)).toMatch(/holds a secret value/);
    staysAsSent(sent);
  });
  it("a key that only holds other keys stays readable", () => {
    for (const text of ["password:\n  rules:\n    value: 8", "db:\n  password:\n    rules:\n      value: 8\n", "secrets:\n  password:\n    description: The word\n", "x:\n  token:\n  name: a\n"])
      expect(redactText(text), text).toMatchObject({ text, count: 0 });
  });
  it("a \\ behind a blank ends the value: the command that follows is none of it", () => {
    expect(redactText("API_KEY=abcd1234 \\\n  LOG=1 \\\n  ./run.sh\n").text).toBe("API_KEY=•••\n  LOG=1 \\\n  ./run.sh\n");
  });

  it("what any other rule hides there is still hidden", () => {
    const random = "q7Zp2LxV9cT4mW8rB3nK6sD1fG5hJ0yA";
    for (const [value, sent] of [
      ["postgres://app:hunter2@db/x", "postgres://•••@db/x"],
      ["Bearer abcdefghij1234", "Bearer •••"],
      ["AKIAABCDEFGHIJKLMNOP", "•••"],
      [`ghp_${random}`, "•••"],
      ["eyJhbGciOiJI.eyJzdWIiOiIx.c2lnbmF0dXJl", "•••"],
      ["0123456789abcdef0123456789abcdef", "•••"],
      ["https://hooks.slack.com/services/T000/B000/XXXX", "https://hooks.slack.com/services/•••"],
    ] as const)
      expect(redactText(`API_KEY=\nMY_VALUE=${value}\n`).text, value).toBe(`API_KEY=\nMY_VALUE=${sent}\n`);
    // The name and the value are one run of random text for that rule.
    expect(redactText(`API_KEY=\nMY_VALUE=${random}\n`).text).toBe("API_KEY=\n•••\n");
  });

  it("the rows, and a choice to send one value as it is, are about the values there are", () => {
    const text = "A_KEY=\nB_SECRET=\nC_TOKEN=realsecret\nLOG_LEVEL=debug";
    const spot = { file: "note", line: 3, key: "C_TOKEN" };
    const built = (scope: RedactionScope) => {
      const sent = buildWithRedaction(scope, () => redactAgain(redactItem({ key: "note", kind: "note" }, text).text).text);
      return { sent, ...scope.report(new Set(["note"]), []) };
    };
    const plain = new RedactionScope();
    const first = built(plain);
    expect(first).toMatchObject({ sent: text.replace("realsecret", "•••"), masked: [{ ...spot, kind: "key value" }], sentAsIs: [] });
    expect(built(plain)).toEqual(first);
    // The line of the value is not hidden once more as the value of the empty variable above it.
    expect(built(new RedactionScope({ sendAsIs: [spot] }))).toMatchObject({ sent: text, masked: [], sentAsIs: [spot], unknown: [] });
  });

  it("a key that is no secret lets no other secret through on the lines behind its \\", () => {
    const scope = new RedactionScope({ notSecret: [{ pattern: "API_KEY" }] });
    const text = "API_KEY= \\\n  DB_PASSWORD=hunter2 \\\n  LOG=1 C_TOKEN=realsecret ./run.sh\n";
    const sent = withRedaction(scope, () => redactItem({ key: "note", kind: "note" }, text).text);
    expect(sent).toBe("API_KEY= \\\n  DB_PASSWORD=•••\n  LOG=1 C_TOKEN=••• ./run.sh\n");
  });
});

describe("redactText: a file from Windows", () => {
  const windows = (text: string): string => text.replace(/\n/g, "\r\n");
  const built = (scope: RedactionScope, text: string) => {
    const sent = buildWithRedaction(scope, () => redactAgain(redactItem({ key: "note", kind: "note" }, text).text).text);
    return { sent, ...scope.report(new Set(["note"]), []) };
  };

  for (const [form, text, sent] of [
    ["a Kubernetes Secret", "kind: Secret\ndata:\n  db: aHVudGVyMg==\n", "kind: Secret\ndata:\n  db: •••\n"],
    ["a name and its value", "- name: DB_PASSWORD\n  value: hunter2\n", "- name: DB_PASSWORD\n  value: •••\n"],
    ["a YAML block", "password: |\n  hunter2abc\n", "password: •••\n  •••\n"],
    ["a value of several words", "PASSWORD=correct horse battery\n", "PASSWORD=•••\n"],
    ["a Dockerfile", "ENV DB_PASSWORD correct horse\n", "ENV DB_PASSWORD •••\n"],
    ["a key block", "a: 1\n-----BEGIN KEY-----\nabc\n-----END KEY-----\nb: 2\n", "a: 1\n•••\n•••\n•••\nb: 2\n"],
    ["a line hidden whole", "x\n// sk-abcdefghijklmnopqrstuvwx token: a1b2c3d4 e\n", "x\n// ••• token: ••• e\n"],
  ] as const) {
    it(`is masked like any other, and every line keeps its end: ${form}`, () => {
      expect(redactText(text).text).toBe(sent);
      expect(redactText(windows(text)).text).toBe(windows(sent));
    });
  }
  it("every text of this file is masked as it is with the line ends of other systems, with the same rows", () => {
    const texts = [MASKED, COMMANDS, NAMED_VALUES, OTHER_KEYS, NEXT_VARIABLE, VALUE_BELOW, OVER_LINES].flatMap((list) => list.map((x) => (list === OTHER_KEYS ? x[0] : x[1]) as string));
    for (const text of [...texts, ...NOT_SURE, ...SIGN_BELOW]) {
      const lf = redactText(text);
      expect(redactText(windows(text)), text).toEqual({ ...lf, text: windows(lf.text) });
    }
  });
  it("mixed and doubled line ends, and one at the end of the text, stay as they are", () => {
    expect(redactText("a\r\nPASSWORD=correct horse\r\r\nb\nTOKEN=a b\r").text).toBe("a\r\nPASSWORD=•••\r\r\nb\nTOKEN=•••\r");
    expect(redactText("\r\n\r\nx\r\n")).toMatchObject({ text: "\r\n\r\nx\r\n", count: 0 });
  });
  it("the rows, a choice to send a value as it is and the list of what is no secret are about the lines of the file", () => {
    const text = windows("a: 1\nPASSWORD=correct horse battery\nb: 2\ntoken: |\n  hunter2abc\nclient_secret:\n  'first\n  second'\n");
    const spot = { file: "note", line: 2, key: "PASSWORD" };
    const block = { file: "note", line: 5, key: "token" };
    const string = { file: "note", line: 7, key: "client_secret" };
    const plain = built(new RedactionScope(), text);
    expect(plain.masked).toEqual([spot, { ...block, line: 4 }, block, string].map((s) => ({ ...s, kind: "key value" })));
    expect(plain.sent).toBe(windows("a: 1\nPASSWORD=•••\nb: 2\ntoken: •••\n  •••\nclient_secret:\n  '•••\n'\n"));
    const one = built(new RedactionScope({ sendAsIs: [spot] }), text);
    expect(one).toMatchObject({ sent: plain.sent.replace("•••", "correct horse battery"), sentAsIs: [spot], unknown: [] });
    expect(built(new RedactionScope({ sendAsIs: [block, string] }), text)).toMatchObject({
      sent: windows("a: 1\nPASSWORD=•••\nb: 2\ntoken: •••\n  hunter2abc\nclient_secret:\n  'first\n  second'\n"),
      sentAsIs: [block, string],
      unknown: [],
    });
    const listed = built(new RedactionScope({ notSecret: [{ pattern: "PASSWORD" }] }), text);
    expect(listed).toMatchObject({ sent: one.sent, notMasked: [spot] });
    expect(built(new RedactionScope({ sendAsIs: "all" }), text).sent).toBe(text);
  });
  it("a row names the line of a value also behind a value that was masked above it", () => {
    const text = "run: token=Bearer abcdefghijklmnopqrstuvwxyz0123 make\nx: 1\ntool DB_PASSWORD=hunter2 x\n";
    expect(redactText(text).items.map((i) => [i.line, i.key])).toEqual([
      [1, "token"],
      [3, "DB_PASSWORD"],
    ]);
  });
  it("a choice to send a string as it is lets nothing of what follows its quotes through", () => {
    const text = 'PASSWORD="hunter\\\n2sec"ret x\n';
    expect(built(new RedactionScope({ sendAsIs: [{ file: "note", line: 1, key: "PASSWORD" }] }), text)).toMatchObject({
      sent: 'PASSWORD="hunter\\\n2sec"•••\n',
      masked: [{ line: 2, key: "PASSWORD" }],
    });
  });
});

describe("redactText: what is deliberately kept", () => {
  const KEPT = [
    "password: ${DB_PASSWORD}",
    "token: string;",
    "api_key: <your key>",
    "const password = process.env.DB_PASSWORD",
    'secret = os.environ["APP_SECRET"]',
    "LOG_LEVEL=debug",
    "PRIMARY_KEY = 'id'",
    "FOREIGN_KEY: user_id",
    "PARTITION_KEY=tenant",
    "sort_key = created_at",
    "cache_key = f(user)",
    "KEY_ID=us-east-1-primary",
    "keyboard = qwerty",
    "monkey = banana",
    "turkey: sandwich",
    "key: value",
    "- key: color\n  value: blue",
    'const config = { key: "color", private: true }',
    "https://example.com/docs/page",
    "mailto:someone@example.com",
    "https://example.com/users/a@b.example/profile",
    '<add key="Color" value="blue"/>',
    "<name>Ledger Service</name>",
    "kind: ConfigMap\ndata:\n  color: blue",
    "git commit 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b",
    '"sha": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"',
    "checksum = 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
    'SELECT "password" FROM users',
    "CREATE USER app IDENTIFIED BY ${DB_PASSWORD};",
    "mysql -u root -h db app",
    "ls -p src",
    // References in commands and CI files.
    "token: ${{ secrets.X }}",
    "GH_TOKEN: ${{ inputs.token || github.token }}",
    "TOKEN=${{secrets.X}}",
    "run: TOKEN={{ vault_token }} make",
    ...["$X", "${X}", "${{ secrets.X }}"].flatMap((x) => [
      `run: API_KEY=${x} make`,
      `run: DB_PASSWORD="${x}" ./x.sh`,
      `curl -H "Authorization: Bearer ${x}" https://x`,
      `curl -u me:${x} https://x`,
      `curl -u "${x}:${x}" https://x`,
      `docker login -u me -p ${x}`,
      `args: ["--password", "${x}"]`,
      `tool --password ${x} --token "${x}"`,
      `ENV API_KEY ${x}`,
      `API_KEY:\n  value: ${x}\n  description: The key`,
    ]),
    // Options that look like the ones above and hold no secret.
    "docker run -p 80:80 -u 1000:1000 nginx",
    "docker login -u me --password-stdin ghcr.io && docker run -p 80:80 nginx",
    "ssh -p 22 host",
    "curl -u me https://x",
    "curl -s https://x | sudo -u me:staff tee y",
    "tool --secret-name db --token-file ./t --password_file ./p --no-password db",
    'args: ["--password", "--verbose"]',
    'run("--password", password)',
    "tool my-token x docs/--token-notes y a--client-secret z",
    ".field--password {",
    'use "--password" "carefully"',
    'see (this) and [that]: use "--password" "carefully"',
    'args: [--password, "--verbose"]',
    'args: [\n  --password,\n  "--verbose",\n]',
    'args: [--password, "${PW}"]',
    'ARGS=("--password" "--verbose" "--token" "-t" "--secret" "$S")',
    '["Use --password, ", "or --token, " + x]',
    // Definitions of options.
    'parser.add_argument("--password", "-p", help="The password to use")',
    'parser.add_argument(\n    "--password",\n    "-p",\n    help="The password to use",\n)',
    '@click.option("--token", "-t")',
    '@click.option(\n    "--token",\n    "-t",\n)',
    '.option("--api-key", "The API key for X")',
    '.option( "--api-key" , "The API key for X")',
    '.option("--api-key",\n  "The API key for X")',
    '.option(\n  "--api-key",\n  "The API key for X",\n)',
    '["--password", "-p"]',
    '[\n  "--password",\n  "-p",\n]',
    "ENV PATH /usr/bin",
    "ARG API_KEY",
    "API_KEY:\n  description: The key\nPORT:\n  value: 8080",
    "password:\n  rules:\n    value: 8",
    'url: "https://x.example/?token=" + encode(t) + "&page=2",',
    'log: "a token=" + t + " and more",',
  ];
  for (const text of KEPT) {
    it(`keeps: ${text.replace(/\n/g, " / ")}`, () => {
      const r = redactText(text);
      expect(r.text).toBe(text);
      expect(r.count).toBe(0);
    });
  }
});

describe("SECRET_FIELD: social security and card numbers", () => {
  it("knows them however they are written", () => {
    for (const n of ["ssn", "SSN", "user_ssn", "userSsn", "customerSSN", "ssnNumber", "ssn_last4", "ssnumber", "ssnNo", "userssn"]) expect(SECRET_FIELD.test(n), n).toBe(true);
    for (const n of ["pan", "PAN", "cardPan", "card_pan", "cardpan", "posPan", "posPAN", "POSPAN", "pos_pan", "customersPan", "customerspan", "sPan"]) expect(SECRET_FIELD.test(n), n).toBe(true);
  });
  it("leaves out words that hold those letters by chance", () => {
    for (const n of ["className", "CLASSNAME", "businessName", "addressNumber", "processNode", "accessNote", "businessNo"]) expect(SECRET_FIELD.test(n), n).toBe(false);
    for (const n of [
      "span",
      "Span",
      "SPAN",
      "colspan",
      "colSpan",
      "COLSPAN",
      "col_span",
      "COL_SPAN",
      "col-span",
      "tableColspan",
      "rowspan",
      "rowSpan",
      "timespan",
      "TimeSpan",
      "lifespan",
      "rootSpan",
      "tspan",
    ])
      expect(SECRET_FIELD.test(n), n).toBe(false);
    for (const code of ['<td className="total-row" colSpan="2">', '<td colspan="12" rowspan="34">', 'const span = "total-row-2";', 'span: "total-row-2"'])
      expect(redactText(code)).toMatchObject({ text: code, count: 0 });
  });
});

describe("secretLike (used on import files and BMO answers)", () => {
  it("catches the same names as redactText and not the non-secrets", () => {
    for (const s of ["PRIVATE_KEY=hunter2hunter2", "ENCRYPTION_KEY: Zk9Lq2Wm", "passphrase = 'Correct-horse-9'", "PWD=Tr0ub4dor&3"]) expect(secretLike(s), s).not.toBeNull();
    for (const s of ["PRIMARY_KEY = 'id'", "FOREIGN_KEY: user_id", "key: value", "monkey = banana"]) expect(secretLike(s), s).toBeNull();
  });
});

describe("the deny-list", () => {
  it("refuses config files that hold connection strings and state", () => {
    for (const f of [
      "web.config",
      "src/Web.Config",
      "appsettings.json",
      "appsettings.Production.json",
      "prod.tfvars",
      "vault.kdbx",
      "terraform.tfstate",
      "terraform.tfstate.backup",
      "a/b/secrets.auto.tfvars",
    ]) {
      expect(deniedName(f), f).not.toBeNull();
    }
    for (const f of ["src/config.ts", "package.json", "docs/settings.md", "appsettings-notes.txt"]) expect(deniedName(f), f).toBeNull();
  });
});

describe("no pattern is quadratic", () => {
  const N = 1_000_000;
  const lines = (part: string): [string, string] => [`${JSON.stringify(part)} repeated`, part.repeat(Math.floor(N / part.length))];
  const line = (part: string): [string, string] => [`${JSON.stringify(part)} repeated on one line`, `see ${part.repeat(Math.floor(N / part.length))}`];
  const inputs: [string, string][] = [
    ["spaces after a key", "password" + " ".repeat(N)],
    ["one long run", "a".repeat(N)],
    ["a key then spaces, repeated", ("token:" + " ".repeat(100)).repeat(Math.floor(N / 106))],
    ["BEGIN repeated", "-----BEGIN X-----".repeat(Math.floor(N / 17))],
    ["BEGIN and END pairs", "-----BEGIN X-----\nabc\n-----END X-----\n".repeat(Math.floor(N / 38))],
    ["URL-like", ("ab://" + "x".repeat(50)).repeat(Math.floor(N / 55))],
    ["URL with many at signs", "https://" + "a@".repeat(N / 2)],
    ["URL with many slashes then no at sign", "https://u:p" + "/a".repeat(N / 2)],
    ["list entries", "- name: password\n".repeat(Math.floor(N / 17))],
    ["a list under a key", `password:\n${"- hunter2abc\n".repeat(Math.floor(N / 13))}`],
    ["keys that are list entries", "- password:\n".repeat(Math.floor(N / 12))],
    ["a long list in brackets", `password:\n[ ${"hunter2abc, ".repeat(Math.floor(N / 12))}x y`],
    ["one long entry", `password:\n- ${"ab]".repeat(Math.floor(N / 3))} x`],
    ["blanks behind a sign", `password:\n-${" ".repeat(N)}x y`],
    ["blanks behind an entry", `password:\n- hunter2abc${" ".repeat(N)}x`],
    ["quotes", '"' + "\\a".repeat(N / 2)],
    ["equals chain", "a=".repeat(N / 2)],
    ["dotted keys", "a.".repeat(N / 2) + "=1"],
    ["block scalars", "password: |\n".repeat(Math.floor(N / 12))],
    ["modifiers", "export const const const const ".repeat(Math.floor(N / 31))],
    ["bearer", ("Bearer " + "a".repeat(11) + " ").repeat(Math.floor(N / 19))],
    ["open tags", "<a ".repeat(N / 3)],
    ["one long open tag", "<add key=" + '"k" '.repeat(N / 4)],
    ["tags with attributes", '<add key="password" value="x" '.repeat(Math.floor(N / 30))],
    ["element text", "<a>".repeat(N / 3)],
    ["quoted call keys", '("password", '.repeat(Math.floor(N / 14))],
    ["index forms", '["password"] = '.repeat(Math.floor(N / 15))],
    ["triple quotes", 'password = """\n'.repeat(Math.floor(N / 15))],
    ["SQL", "IDENTIFIED BY ".repeat(Math.floor(N / 14))],
    ["DSN", "a:b@".repeat(N / 4)],
    ["DSN with tcp", "a:" + "b@".repeat(N / 2) + "tcp("],
    ["mysql flags", "mysql -p".repeat(N / 8)],
    ["hex runs", "k = " + "0123456789abcdef".repeat(N / 16)],
    ["short hex values on one line", "k = 0123456789abcdef0123456789abcdef ".repeat(Math.floor(N / 37))],
    ["webhooks", "https://hooks.slack.com/services/".repeat(Math.floor(N / 34))],
    ["lines", "k: v\n".repeat(N / 5)],
    ["CRs", "\r".repeat(N)],
    ["kubernetes docs", "---\nkind: Secret\ndata:\n  a: b\n".repeat(Math.floor(N / 32))],
    // Each on one line behind a word, so that no rule for a whole line takes it.
    ...["token=", 'token="', "token=a ", "token=$(", "token=${{ ", 'token=\\"', "authorization: bearer ", "authorization: bearer a ", "authorization: bearer ${{ "].map(line),
    ...["--token ", "--token a ", '"--token",', '--token "', "--token ${{ ", "--token $(", "--token a'", "--token" + " ".repeat(50), "- ", "login -p ", "curl -u a: ", "curl -uuuu "].map(line),
    ["options in a list, spaces", "[" + ('"--token"' + " ".repeat(30)).repeat(N / 40)],
    ["one option and spaces", `["--token"${" ".repeat(N)}x`],
    ...['("--token", "a b", ', '("--token", "-t", ', "a=--token b ", "a--token ", "--token = ", "${{ --a }}", '--token ""', "--token ''\"a", "--token a'$"].map(line),
    ...['[--token, "', "[--token, '", '[--token, "a" ', '[--token , "a",', '("--token" "a" ', '("--token" "', '"--token" ', "[--token, \"\\'"].map(line),
    ["a plain option and spaces behind a quoted item", ('[--token, "a"' + " ".repeat(50)).repeat(N / 70)],
    ["options in calls, spaces", `(${" ".repeat(50)}"--token", "a b"`.repeat(N / 70)],
    ["one call and spaces", `(${" ".repeat(N)}"--token", "a b"`],
    ["words that end in long options", ("--a".repeat(33) + " ").repeat(N / 200)],
    ["references", "token: " + "${{ a.b.c || ".repeat(Math.floor(N / 13))],
    ["one long option", "--" + "a-".repeat(N / 2)],
    ["one long list item", "- --token" + "a".repeat(N) + " x"],
    ...["token:\n", "token:\n value:\n", "--token \\\n", "- --token\n", '"--token",\n', '(\n"--token",\n"a b",\n', "ENV TOKEN a\n"].map(lines),
    ["ENV and spaces", "ENV" + " ".repeat(N) + "TOKEN x"],
    // A key where another key has its value.
    ...["a: ", "x: token: ", "x: token := ", "x: token = a(", "(token:a(", "x: token: a1(,", "x: token: abc12345(", "x: password: a.", 'x: token = \\"', "x: token = `", "**token:** "].map(line),
    ...["x: token: abc12345\n", "a:\n"].map(lines),
    // An empty variable and the lines under it.
    ...["API_KEY=\n", "LOG_LEVEL=\n", "API_KEY=\nLOG_LEVEL=debug\n", "API_KEY=\nLOG_LEVEL=\n", "API_KEY=\n\n\nabc\n", "API_KEY= \\\n", "export API_KEY=\r\n"].map(lines),
    ["an empty variable and blank lines", "API_KEY=" + " \n".repeat(N / 2) + "LOG_LEVEL=debug"],
    ["an empty variable and spaces", "API_KEY=" + " ".repeat(N) + "\nLOG_LEVEL=debug"],
    ["an indented empty variable", " ".repeat(N) + "API_KEY=\nLOG_LEVEL=debug"],
    ["blank lines and an empty variable", " \n".repeat(N / 2) + "API_KEY=\nLOG_LEVEL=debug"],
    ["an empty variable and a long name", "API_KEY=\n" + "A_".repeat(N / 2) + "=1"],
    ["an empty variable and a long word", "API_KEY=\n" + "A".repeat(N) + "=1"],
    ["a \\ behind spaces", "API_KEY =" + " ".repeat(N) + "\\" + " ".repeat(100) + "\nabc=def"],
    // Lines of a file from Windows, keys under keys, and values that go on.
    ...[
      "\r\n",
      "\r\r\n",
      "password: a b\r\n",
      "password: |\r\n a\r\n",
      "a:\n  password:\n",
      "a:\n",
      "apiToken=\n",
      "API_KEY=a\\\n",
      "a\\\n",
      "password=\n'a\n",
      "password=\n'a\\\n",
      'password="a\\\n',
    ].map(lines),
    ...["password=\n\"a\npassword=\n'b\n", "password='a\npassword=\"b\\\n", "password:\n#\n", "password=\n'''\n"].map(lines),
    ["CRs in front of a text", "password: " + "\r".repeat(N) + "x"],
    ["CRs at the end of a line", "password: x" + "\r".repeat(N) + "\ny"],
    ["an empty key and spaces", "password" + " ".repeat(N) + ":" + " ".repeat(N) + "\nx"],
    ["an empty key and signs", "password:\n" + "#".repeat(N)],
    ["an empty key and signs with ends of values", "password:\n" + "#;".repeat(N / 2)],
    ["one open quote and backslashes", 'password="' + "\\".repeat(N)],
    ["one open quote on the next line", "password:\n'" + "\\a".repeat(N / 2) + "\\"],
    ["a value, spaces and a \\", "API_KEY=a" + " \\".repeat(N / 2) + " x"],
    ["one string over long lines", "password='a\n" + ("b".repeat(1000) + "\n").repeat(N / 1000)],
    ["another key and spaces", "x: token" + " ".repeat(N) + "= a"],
    ["another key and one long value", "x: token: a1" + "b".repeat(N)],
    ["another key and one long word", "x: password: " + "a".repeat(N)],
    ["other keys in one long text", 'x: "' + "token: a ".repeat(N / 9) + '"'],
    ["another key and backslashes", "x: token = " + "\\".repeat(N)],
  ];
  for (const [name, text] of inputs) {
    it(`${name} is handled in well under 500 ms`, () => {
      // The fastest of up to three: other tests run at the same time, and what is quadratic is slow each time.
      let best = Infinity;
      for (let run = 0; run < 3 && best >= 500; run++) {
        const t = Date.now();
        redactText(text);
        best = Math.min(best, Date.now() - t);
      }
      expect(best).toBeLessThan(500);
    });
  }
  it("secretLike on hostile input is fast too", () => {
    for (const text of ["a=".repeat(N / 2), "a.".repeat(N / 2), "k: " + "x".repeat(N), "-----BEGIN ".repeat(N / 11)]) {
      const t = Date.now();
      secretLike(text);
      expect(Date.now() - t).toBeLessThan(500);
    }
  });
});
