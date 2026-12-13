import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PAGE_PATH, UI_ROUTES } from "../src/http";
import { TOOLS } from "../src/lib";
import {
  PROVIDER_STATUSES,
  RERUN_MODES,
  SEVERITIES,
  STEPS,
  VERDICTS,
} from "../src/types";

// manifest.json is static (embedded into the component by `peck-plugin
// pack`); these tests keep it in step with the code it describes.
const manifest = JSON.parse(
  readFileSync(new URL("../manifest.json", import.meta.url), "utf8"),
);
const pkg = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);

function enums(v: any, out: unknown[][] = []): unknown[][] {
  if (v && typeof v === "object") {
    if (Array.isArray(v.enum)) out.push(v.enum);
    for (const x of Object.values(v)) enums(x, out);
  }
  return out;
}

describe("manifest", () => {
  it("carries the required identity fields, version from package.json", () => {
    expect(manifest.id).toBe("pr-review");
    expect(manifest.name).toBe("PR Reviews");
    expect(manifest.description).toBeTruthy();
    expect(manifest.version).toBe(pkg.version);
    expect(manifest.concurrency).toBe(1);
  });

  it("declares the hooks, page and exact UI route contract", () => {
    expect(manifest.hooks).toEqual([
      "mcp.tool.invoke",
      "http.request.before",
      "http.request.authed",
      "session.agent.ended",
    ]);
    expect(manifest.ui.items).toEqual([
      expect.objectContaining({
        kind: "sidebar",
        id: "pr-review",
        label: "PR Reviews",
        path: PAGE_PATH,
      }),
    ]);
    expect(manifest.routes.public).toEqual([
      { method: "GET", path: PAGE_PATH },
    ]);
    expect(
      manifest.routes.authed.map((r: any) => `${r.method} ${r.path}`),
    ).toEqual(UI_ROUTES);
  });

  it("requests exactly the capabilities the flows need", () => {
    expect([...manifest.capabilities].sort()).toEqual(
      [
        "store", // reviews, session index, global prompt
        "projects", // list_folders: folder picker, folder checks
        "models", // model picker
        "sessions-read", // list_sessions_brief + session.agent.ended
        "sessions-write", // create_session (page, folder_path) + dispatch_capture
        "sessions-orchestrate", // tool-started reviews, watchdog nudges, cancel, notify
        "user-authority", // the authed page routes; create_session's folder_path
      ].sort(),
    );
    expect(manifest.network).toBeUndefined();
    expect(manifest.settings).toBeUndefined();
    expect(manifest.ui.connect).toBeUndefined();
    expect(manifest.ui.popups).toBeUndefined();
  });

  it("declares exactly the tools lib.ts dispatches, within core's charset rule", () => {
    const names = manifest.mcp_tools.map((t: any) => t.name);
    expect([...names].sort()).toEqual(Object.keys(TOOLS).sort());
    expect(names).toEqual(
      expect.arrayContaining([
        "pr_review_start",
        "pr_review_get",
        "pr_review_list",
      ]),
    );
    for (const n of names) expect(n).toMatch(/^[a-z0-9_]{1,64}$/);
    const submit = manifest.mcp_tools[1];
    // `result` or, on an incremental re-run with nothing new, `unchanged`.
    expect(submit.input_schema.required).toBeUndefined();
    expect(submit.input_schema.properties.unchanged.type).toBe("boolean");
    expect(submit.input_schema.properties.result.properties.carried.type).toBe(
      "array",
    );
    expect(
      submit.input_schema.properties.result.properties.verdict.enum,
    ).toEqual([...VERDICTS]);
  });

  it("keeps every schema enum in step with the code's constants", () => {
    const all = enums(manifest.mcp_tools).map((e) => JSON.stringify(e));
    const steps = STEPS.filter((s) => s !== "done"); // pr_review_step: the step you are in now
    for (const list of [
      [...SEVERITIES, null],
      steps,
      PROVIDER_STATUSES,
      RERUN_MODES,
      VERDICTS,
    ]) {
      expect(all, JSON.stringify(list)).toContain(JSON.stringify([...list]));
    }
  });
});
