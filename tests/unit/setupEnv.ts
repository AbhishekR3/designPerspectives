/**
 * Vitest setup: dp's key folder is a temporary one and DP_SECRET_KEY is unset, so no test (or spawned `dp`) can touch the real home folder. DP_CLAUDE
 * names no program, so none can start the claude program of whoever runs the tests (claudeFixture.ts has a stand-in).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.XDG_CONFIG_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "dp-test-config-"));
delete process.env.DP_SECRET_KEY;
process.env.DP_CLAUDE = "/no/claude/in/tests";
