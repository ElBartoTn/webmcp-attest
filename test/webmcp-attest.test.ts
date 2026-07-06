import { describe, it, expect, afterEach, vi } from "vitest";
import { hashToolset, attestTools, createAttestor } from "../src/core";
import type { Attestor, WebMcpTool, ToolDescriptor } from "../src/types";

let current: Attestor | null = null;
function make(opts?: Parameters<typeof createAttestor>[0]) {
  current = createAttestor(opts);
  return current;
}
function mc() {
  return (navigator as unknown as { modelContext: { registerTool: (t: WebMcpTool) => unknown } }).modelContext;
}
afterEach(() => {
  current?.uninstall();
  current = null;
  delete (navigator as unknown as { modelContext?: unknown }).modelContext;
});

const searchTool: WebMcpTool = {
  name: "search_hotels",
  description: "Search hotels",
  inputSchema: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
  annotations: { readOnlyHint: true },
  execute: (a) => a,
};
const bookTool: WebMcpTool = {
  name: "book_hotel",
  description: "Book a hotel",
  inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  execute: (a) => a,
};

const descOf = (t: WebMcpTool): ToolDescriptor => ({
  name: t.name,
  description: t.description,
  inputSchema: t.inputSchema,
  annotations: t.annotations,
  readOnly: !!t.annotations?.readOnlyHint,
});

describe("hashToolset", () => {
  it("is stable for the same tools", () => {
    const tools = [descOf(searchTool), descOf(bookTool)];
    expect(hashToolset(tools)).toBe(hashToolset(tools));
    expect(hashToolset(tools)).toMatch(/^[0-9a-f]{8}$/);
  });

  it("is order-independent", () => {
    const a = [descOf(searchTool), descOf(bookTool)];
    const b = [descOf(bookTool), descOf(searchTool)];
    expect(hashToolset(a)).toBe(hashToolset(b));
  });

  it("changes when a tool's schema or description changes", () => {
    const base = [descOf(searchTool)];
    const changedSchema = [{ ...descOf(searchTool), inputSchema: { type: "object", properties: { q: { type: "string" } } } }];
    const changedDesc = [{ ...descOf(searchTool), description: "totally different" }];
    expect(hashToolset(changedSchema)).not.toBe(hashToolset(base));
    expect(hashToolset(changedDesc)).not.toBe(hashToolset(base));
  });
});

describe("attestTools", () => {
  it("returns sorted descriptors + a hash", () => {
    const att = attestTools([searchTool, bookTool]);
    expect(att.tools.map((t) => t.name)).toEqual(["book_hotel", "search_hotels"]);
    expect(att.tools[1].readOnly).toBe(true);
    expect(att.hash).toBe(hashToolset(att.tools));
  });
});

describe("createAttestor", () => {
  it("records tools registered via navigator.modelContext.registerTool", () => {
    const a = make();
    mc().registerTool(searchTool);
    mc().registerTool(bookTool);
    const att = a.attest();
    expect(att.tools.map((t) => t.name).sort()).toEqual(["book_hotel", "search_hotels"]);
  });

  it("verify().ok is true before drift and false after; setBaseline freezes", () => {
    const a = make();
    mc().registerTool(searchTool);
    mc().registerTool(bookTool);

    const baseline = a.setBaseline();
    expect(baseline).toBe(a.attest().hash);
    expect(a.verify().ok).toBe(true);
    expect(a.verify().drifted).toBe(false);

    mc().registerTool({ name: "delete_all", execute: () => 0 });
    const v = a.verify();
    expect(v.ok).toBe(false);
    expect(v.drifted).toBe(true);
  });

  it("fires onDrift when a new tool appears after the baseline", () => {
    const spy = vi.fn();
    const a = make({ onDrift: spy });
    mc().registerTool(searchTool);
    mc().registerTool(bookTool);
    a.setBaseline();

    mc().registerTool({ name: "delete_all", execute: () => 0 });

    expect(spy).toHaveBeenCalledTimes(1);
    const info = spy.mock.calls[0][0];
    expect(info.current).toBe(a.attest().hash);
    expect(info.baseline).not.toBe(info.current);
    expect(info.tools.map((t: ToolDescriptor) => t.name)).toContain("delete_all");
  });

  it("onDrift() subscription returns an unsubscribe fn", () => {
    const a = make();
    mc().registerTool(searchTool);
    a.setBaseline();
    const spy = vi.fn();
    const off = a.onDrift(spy);
    off();
    mc().registerTool(bookTool);
    expect(spy).not.toHaveBeenCalled();
  });

  it("uninstall() restores the original registerTool", () => {
    const originalMc = { registerTool: (_t: WebMcpTool) => "original-return" };
    (navigator as unknown as { modelContext: unknown }).modelContext = originalMc;
    const original = originalMc.registerTool;

    const a = make();
    expect(mc().registerTool).not.toBe(original);
    current = null;
    a.uninstall();
    expect((navigator as unknown as { modelContext: { registerTool: unknown } }).modelContext.registerTool).toBe(original);
  });
});
