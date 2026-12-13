// The component export `handle` over fake host functions
// (`setHostFunctionsForTesting`, see fakeHost.ts): hook routing, the page,
// the authed routes, a page-started and a tool-started review, the
// `session.agent.ended` watchdog, and the errors a narrower grant produces.

import { beforeEach, describe, expect, it } from "vitest";
import {
  docStore,
  hostCalls,
  resetHostFunctions,
  restrictHostFunctions,
  setHandlers,
} from "./fakeHost";
import { handle } from "../src/index";

const FOLDER = { id: "f-1", name: "repo", path: "/work/repo" };

function verdict(out: string): any {
  return JSON.parse(out);
}

function http(
  hook: string,
  method: string,
  path: string,
  query = "",
  body = "",
): any {
  const v = verdict(
    handle(
      hook,
      JSON.stringify({ method, path, query, body, headers: {}, params: {} }),
    ),
  );
  expect(v.verdict).toBe("allow");
  const p = v.payload;
  const ct = p.headers["content-type"] as string;
  return {
    status: p.status,
    ct,
    body: ct.startsWith("application/json") ? JSON.parse(p.body) : p.body,
  };
}

function tool(name: string, args: unknown, context: unknown): any {
  return verdict(
    handle(
      "mcp.tool.invoke",
      JSON.stringify({ tool: name, arguments: args, context }),
    ),
  );
}

let docs: Record<string, unknown>;

function handlers(
  extra: Record<string, (input: any) => unknown> = {},
): Record<string, (input: any) => unknown> {
  const store = docStore();
  docs = store.docs;
  return {
    ...store.handlers,
    peckboard_list_folders: () => ({ folders: [FOLDER] }),
    peckboard_list_models: () => ({
      models: [
        {
          id: "mock:mcp",
          display_name: "Mock",
          provider: "mock",
          account_id: null,
          thinking: true,
          tier: 1,
        },
      ],
    }),
    peckboard_create_session: () => ({ session: { id: "s-page" } }),
    peckboard_orchestrate_create_session: () => ({ session: { id: "s-tool" } }),
    peckboard_list_sessions_brief: () => ({
      sessions: [{ session_id: "s-page" }, { session_id: "s-tool" }],
    }),
    ...extra,
  };
}

beforeEach(() => {
  resetHostFunctions();
  setHandlers(handlers());
});

describe("handle", () => {
  it("skips hooks it does not serve", () => {
    expect(verdict(handle("timer.tick", "{}"))).toEqual({ verdict: "skip" });
  });

  it("serves the page with everything inline", () => {
    const r = http("http.request.before", "GET", "/plugin-api/v1/pr-review");
    expect(r.status).toBe(200);
    expect(r.ct).toMatch(/^text\/html/);
    expect(r.body).toContain("<title>PR Reviews</title>");
    expect(r.body).not.toMatch(/<script[^>]+src=|<link[^>]+href=/);
    expect(
      http("http.request.before", "GET", "/plugin-api/v1/pr-review/x").status,
    ).toBe(404);
  });

  it("answers the page state from folders, models and the store", () => {
    const r = http(
      "http.request.authed",
      "GET",
      "/api/plugin-ui/pr-review/state",
    );
    expect(r.status).toBe(200);
    expect(r.body.folders).toEqual([FOLDER]);
    expect(r.body.models).toEqual([
      { id: "mock:mcp", display_name: "Mock", provider: "mock" },
    ]);
    expect(r.body.reviews).toEqual([]);
  });

  it("starts a page review: create_session in the folder by path, then dispatch_capture", () => {
    const r = http(
      "http.request.authed",
      "POST",
      "/api/plugin-ui/pr-review/start",
      "",
      JSON.stringify({
        branch: "main",
        folder_id: FOLDER.id,
        model: "mock:mcp",
      }),
    );
    expect(r.status).toBe(200);
    expect(r.body.review).toMatchObject({ status: "running", branch: "main" });
    expect(r.body.review.id).toMatch(/^r[0-9a-z]+$/);
    expect(
      hostCalls.find((c) => c.name === "peckboard_create_session")?.input,
    ).toMatchObject({
      model: "mock:mcp",
      folder_path: FOLDER.path,
    });
    expect(
      hostCalls.find((c) => c.name === "peckboard_dispatch_capture")?.input,
    ).toMatchObject({
      session_id: "s-page",
    });
  });

  it("starts a tool review through the orchestrate twins and nudges it when its run ends", () => {
    const v = tool(
      "pr_review_start",
      { branch: "main" },
      { sessionId: "s-caller", folderId: FOLDER.id },
    );
    expect(v.verdict).toBe("allow");
    expect(v.payload.review).toMatchObject({
      branch: "main",
      status: "running",
    });
    expect(
      hostCalls.find((c) => c.name === "peckboard_orchestrate_create_session")
        ?.input,
    ).toMatchObject({
      folder_id: FOLDER.id,
      model: "mock:mcp",
    });
    const sends = () =>
      hostCalls.filter((c) => c.name === "peckboard_orchestrate_send");
    expect(sends().map((c) => c.input.session_id)).toEqual(["s-tool"]);

    const ended = verdict(
      handle(
        "session.agent.ended",
        JSON.stringify({ session_id: "s-tool", outcome: "completed" }),
      ),
    );
    expect(ended).toMatchObject({
      verdict: "allow",
      payload: { ok: true, nudged: true },
    });
    expect(sends().map((c) => c.input.session_id)).toEqual([
      "s-tool",
      "s-tool",
    ]);
  });

  it("ignores session.agent.ended of an unknown session", () => {
    const ended = verdict(
      handle("session.agent.ended", JSON.stringify({ session_id: "nope" })),
    );
    expect(ended).toEqual({ verdict: "allow", payload: { ok: true } });
    expect(
      hostCalls.some((c) => c.name.startsWith("peckboard_orchestrate")),
    ).toBe(false);
  });

  it("refuses review management from a review session itself", () => {
    tool(
      "pr_review_start",
      { branch: "main" },
      { sessionId: "s-caller", folderId: FOLDER.id },
    );
    const v = tool(
      "pr_review_list",
      {},
      { sessionId: "s-tool", folderId: FOLDER.id },
    );
    expect(v.payload.error).toMatch(/cannot start or manage other reviews/);
  });

  it("reports a denied orchestrate call as the tool's error and keeps the review failed", () => {
    setHandlers(
      handlers({
        peckboard_orchestrate_create_session: () => {
          throw "denied: capability 'sessions-orchestrate' is not granted";
        },
      }),
    );
    const v = tool(
      "pr_review_start",
      { branch: "main" },
      { sessionId: "s-caller", folderId: FOLDER.id },
    );
    expect(v.verdict).toBe("allow");
    expect(v.payload.error).toMatch(
      /denied: capability 'sessions-orchestrate'/,
    );
    const saved = Object.entries(docs).filter(([k]) =>
      k.startsWith("reviews/"),
    );
    expect(saved).toHaveLength(1);
    expect((saved[0][1] as any).status).toBe("failed");
  });

  it("reports a host function outside the manifest as unavailable", () => {
    restrictHostFunctions([
      "store_get",
      "store_put",
      "store_list",
      "list_models",
    ]);
    const r = http(
      "http.request.authed",
      "POST",
      "/api/plugin-ui/pr-review/start",
      "",
      JSON.stringify({ branch: "main", folder_id: FOLDER.id }),
    );
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/not available/);
  });
});
