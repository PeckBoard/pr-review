// The Peckboard host functions this plugin calls, through the component SDK.
// `hostCall` throws `HostError` on a capability denial (`denied: …`), a failed
// operation or an `{"error": …}` reply. Host calls stay LAZY (inside
// functions) so the pure modules load under vitest; tests install fake host
// functions with `setHostFunctionsForTesting`.
//
// Capabilities (manifest.json): store, projects (list_folders), models,
// sessions-read, sessions-write, sessions-orchestrate.

import { hostCall } from "peckboard-plugin-sdk";

export { hostCall };

// ── Plugin document store (data_store permission) ────────────────────────────

export function storePut(collection: string, key: string, data: unknown): void {
  hostCall("peckboard_store_put", { collection, key, data });
}

export function storeGet(collection: string, key: string): any {
  const result = hostCall("peckboard_store_get", { collection, key });
  return result?.value ?? null;
}

export function storeList(collection: string): { key: string; value: any }[] {
  const result = hostCall("peckboard_store_list", { collection });
  return Array.isArray(result?.items) ? result.items : [];
}

export function storeDelete(collection: string, key: string): void {
  hostCall("peckboard_store_delete", { collection, key });
}

// ── Folders (ungated) ───────────────────────────────────────────────────────

export interface Folder {
  id: string;
  name: string;
  path: string;
}

export function listFolders(): Folder[] {
  const result = hostCall("peckboard_list_folders", {});
  return Array.isArray(result?.folders) ? result.folders : [];
}

// ── Models (models_read permission) ─────────────────────────────────────────

export interface ModelChoice {
  id: string;
  display_name: string;
  provider: string;
  account_id: string | null;
  thinking: boolean;
  tier: number;
}

export function listModels(): ModelChoice[] {
  const result = hostCall("peckboard_list_models", {});
  return Array.isArray(result?.models) ? result.models : [];
}

// ── Sessions (session_write / session_dispatch / session_read) ──────────────

export interface CreateSessionInput {
  name: string;
  model: string;
  is_temp: boolean;
  system_prompt?: string;
  /// Land the session in the folder at this path. Core honors it only under
  /// user authority (an authenticated page request) — exactly where reviews
  /// are started from.
  folder_path?: string;
  folder_name?: string;
}

/// Create a session. Returns the created session's id.
export function createSession(input: CreateSessionInput): string {
  const result = hostCall("peckboard_create_session", input);
  const id = result?.session?.id;
  if (typeof id !== "string" || !id) {
    throw new Error("session creation returned no session id");
  }
  return id;
}

/// Kick off a run on a session (needs a trusted caller: the page request).
export function dispatchCapture(sessionId: string, prompt: string): void {
  hostCall("peckboard_dispatch_capture", { session_id: sessionId, prompt });
}

/// Whether a session row still exists — via the brief listing.
export function sessionExists(sessionId: string): boolean {
  const result = hostCall("peckboard_list_sessions_brief", {});
  const sessions: any[] = result?.sessions ?? [];
  return sessions.some((s) => s && s.session_id === sessionId);
}

// ── Unattended control (session_orchestrate permission) ─────────────────────
// Context-free on purpose: the watchdog runs inside `session.agent.ended`,
// where the caller-checked twins (dispatch_capture, terminate_agent) refuse,
// and cancel from the global page has no folder scope for terminate_agent's
// same-folder rule.

/// Deliver a user message to a session (starts a run).
export function orchestrateSend(sessionId: string, text: string): void {
  hostCall("peckboard_orchestrate_send", { session_id: sessionId, text });
}

/// Stop a session's agent process; the transcript stays.
export function orchestrateTerminate(sessionId: string): void {
  hostCall("peckboard_orchestrate_terminate", { session_id: sessionId });
}

/// Create a session in an explicit folder. Used by `pr_review_start`: a tool
/// call's create_session is pinned to the caller's folder, but a review may
/// target any folder. Returns the new session's id.
export function orchestrateCreateSession(input: {
  folder_id: string;
  name: string;
  model: string;
  system_prompt: string;
}): string {
  const result = hostCall("peckboard_orchestrate_create_session", input);
  const id = result?.session?.id;
  if (typeof id !== "string" || !id) {
    throw new Error("session creation returned no session id");
  }
  return id;
}