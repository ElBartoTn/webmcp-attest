/** Public types for @mcptrail/webmcp-attest. */

export interface JSONSchema {
  type?: string;
  properties?: Record<string, JSONSchema>;
  required?: string[];
  items?: JSONSchema;
  enum?: unknown[];
  [k: string]: unknown;
}

export interface WebMcpTool {
  name: string;
  description?: string;
  inputSchema?: JSONSchema;
  annotations?: { readOnlyHint?: boolean; [k: string]: unknown };
  execute: (args: unknown) => unknown;
}

export interface ToolDescriptor {
  name: string;
  description?: string;
  inputSchema?: JSONSchema;
  annotations?: WebMcpTool["annotations"];
  readOnly: boolean;
}

/** A hash of a toolset plus the (sorted) descriptors it was computed from. */
export interface Attestation {
  /** Stable, order-independent 8-char hex hash of the toolset. */
  hash: string;
  /** Sorted descriptors the hash was computed from. */
  tools: ToolDescriptor[];
}

/** Reported to `onDrift` when the registered toolset changes. */
export interface DriftInfo {
  /** Hash before this registration, or null if this is the first. */
  previous: string | null;
  /** Hash after this registration. */
  current: string;
  /** The frozen baseline hash, or null if none is set. */
  baseline: string | null;
  /** Sorted descriptors of the current toolset. */
  tools: ToolDescriptor[];
}

export interface AttestorOptions {
  /** Object carrying `.modelContext`. Default: `navigator`. */
  target?: unknown;
  /** Freeze this hash as the baseline up front. */
  baseline?: string;
  /** Called when the toolset drifts from the baseline (or the previous hash). */
  onDrift?: (info: DriftInfo) => void;
}

export interface VerifyResult {
  /** True when no baseline is set, or the current hash matches it. */
  ok: boolean;
  /** Current toolset hash. */
  hash: string;
  /** Frozen baseline hash, or null. */
  baseline: string | null;
  /** True when a baseline is set and the current hash differs from it. */
  drifted: boolean;
}

export interface Attestor {
  /** Current attestation (hash + sorted descriptors). */
  attest(): Attestation;
  /** Freeze `hash` (or the current hash) as the baseline; returns it. */
  setBaseline(hash?: string): string;
  /** Compare the current hash to the baseline. */
  verify(): VerifyResult;
  /** Subscribe to drift events. Returns an unsubscribe fn. */
  onDrift(cb: (info: DriftInfo) => void): () => void;
  /** Restore the original `registerTool`. */
  uninstall(): void;
}
