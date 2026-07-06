import type {
  WebMcpTool,
  ToolDescriptor,
  Attestation,
  DriftInfo,
  AttestorOptions,
  Attestor,
  VerifyResult,
} from "./types";

// ---------------------------------------------------------------------------
// Descriptors + hashing
// ---------------------------------------------------------------------------

/** Normalize a raw WebMCP tool into a serializable descriptor. */
export function descriptorOf(tool: WebMcpTool): ToolDescriptor {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: tool.annotations,
    readOnly: !!tool.annotations?.readOnlyHint,
  };
}

// FNV-1a, for a stable toolset hash.
function fnv1a(s: string): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * Hash a toolset into an 8-char hex digest. Order-independent: the descriptors
 * are sorted by name before serialization, so the same set of tools registered
 * in any order produces the same hash.
 */
export function hashToolset(tools: ToolDescriptor[]): string {
  const sorted = [...tools]
    .map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      annotations: t.annotations,
      readOnly: t.readOnly,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return fnv1a(JSON.stringify(sorted));
}

/** Attest a raw toolset: sorted descriptors + their hash. */
export function attestTools(tools: WebMcpTool[]): Attestation {
  const descriptors = tools
    .map(descriptorOf)
    .sort((a, b) => a.name.localeCompare(b.name));
  return { hash: hashToolset(descriptors), tools: descriptors };
}

// ---------------------------------------------------------------------------
// Attestor — patch registerTool, watch for drift
// ---------------------------------------------------------------------------

interface ModelContextHost {
  modelContext?: {
    registerTool?: (tool: WebMcpTool) => unknown;
    [k: string]: unknown;
  };
}

function defaultTarget(): ModelContextHost {
  if (typeof navigator !== "undefined") return navigator as unknown as ModelContextHost;
  const g = globalThis as unknown as { navigator?: ModelContextHost };
  if (!g.navigator) g.navigator = {} as ModelContextHost;
  return g.navigator;
}

export function createAttestor(options: AttestorOptions = {}): Attestor {
  const host = (options.target as ModelContextHost | undefined) ?? defaultTarget();
  if (!host.modelContext) host.modelContext = {};
  const mc = host.modelContext;

  const registry = new Map<string, WebMcpTool>();
  const driftCbs: Array<(info: DriftInfo) => void> = [];
  if (options.onDrift) driftCbs.push(options.onDrift);
  let baseline: string | null = options.baseline ?? null;
  let currentHash = hashToolset([]);

  const PATCH_FLAG = "__webmcpAttestPatched";
  const original = mc.registerTool as ((tool: WebMcpTool) => unknown) | undefined;
  const alreadyPatched = !!(mc as Record<string, unknown>)[PATCH_FLAG];

  function descriptors(): ToolDescriptor[] {
    return [...registry.values()]
      .map(descriptorOf)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  function recompute(): { previous: string; current: string } {
    const previous = currentHash;
    currentHash = hashToolset(descriptors());
    return { previous, current: currentHash };
  }

  const emptyHash = hashToolset([]);

  const patched = function (this: unknown, tool: WebMcpTool) {
    let result: unknown;
    if (original) result = original.call(this ?? mc, tool);

    if (tool && tool.name) {
      registry.set(tool.name, tool);
      const { previous, current } = recompute();

      // Drift is only meaningful once a baseline is frozen: fire when the toolset
      // changed and the new hash diverges from the baseline (or the previous hash).
      const changed = current !== previous;
      const drifted =
        baseline != null && changed && (current !== baseline || current !== previous);

      if (drifted) {
        const info: DriftInfo = {
          previous: previous === emptyHash ? null : previous,
          current,
          baseline,
          tools: descriptors(),
        };
        driftCbs.forEach((cb) => cb(info));
      }
    }

    return result;
  };

  if (!alreadyPatched) {
    (patched as unknown as Record<string, unknown>)[PATCH_FLAG] = true;
    (mc as Record<string, unknown>)[PATCH_FLAG] = true;
    mc.registerTool = patched as (tool: WebMcpTool) => unknown;
  }

  return {
    attest(): Attestation {
      return { hash: currentHash, tools: descriptors() };
    },

    setBaseline(hash?: string): string {
      baseline = hash ?? currentHash;
      return baseline;
    },

    verify(): VerifyResult {
      return {
        ok: baseline == null || currentHash === baseline,
        hash: currentHash,
        baseline,
        drifted: baseline != null && currentHash !== baseline,
      };
    },

    onDrift(cb: (info: DriftInfo) => void): () => void {
      driftCbs.push(cb);
      return () => {
        const i = driftCbs.indexOf(cb);
        if (i >= 0) driftCbs.splice(i, 1);
      };
    },

    uninstall(): void {
      if (alreadyPatched) return;
      delete (mc as Record<string, unknown>)[PATCH_FLAG];
      if (original) {
        mc.registerTool = original;
      } else {
        delete (mc as Record<string, unknown>).registerTool;
      }
    },
  };
}
