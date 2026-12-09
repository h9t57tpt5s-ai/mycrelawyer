import { assertEquals } from "jsr:@std/assert@1";
import { caseMatches, nameHit, radarMatches, recordNameHit } from "./match.ts";

const rec = (o: Record<string, unknown>) => ({ id: "x", kind: "bankruptcy", date: "2026-12-07", title: "Main Street Owner LLC", state: "TX", url: "/x", ...o });
const ALL = ["matter", "bankruptcy", "lawsuit", "foreclosure", "cmbs", "nyc"];

Deno.test("setup watchlist: state + kinds", () => {
  const w = { states: ["TX"], kinds: ["bankruptcy", "cmbs"], property_types: [] };
  assertEquals(radarMatches(w, rec({})), true);
  assertEquals(radarMatches(w, rec({ state: "NY" })), false);
  assertEquals(radarMatches(w, rec({ kind: "lawsuit" })), false);
  assertEquals(caseMatches(w, { state: "TX", category: "lending-foreclosure", title: "t" }), false);
});

Deno.test("nationwide, every kind: matches all records and write-ups", () => {
  const w = { states: [], kinds: ALL };
  assertEquals(radarMatches(w, rec({ state: "OH", kind: "foreclosure" })), true);
  assertEquals(radarMatches(w, rec({ kind: "litigation" })), true);
  assertEquals(caseMatches(w, { state: "CA", title: "t" }), true);
});

Deno.test("property types filter only records that name one", () => {
  const w = { states: ["TX"], kinds: ALL, property_types: ["Office"] };
  assertEquals(radarMatches(w, rec({ propertyType: "Office" })), true);
  assertEquals(radarMatches(w, rec({ propertyType: "Retail" })), false);
  assertEquals(radarMatches(w, rec({ propertyType: "" })), true);
});

Deno.test("legacy watchlists keep their old meaning", () => {
  const cat = { states: ["TX"], categories: ["lending-foreclosure"] };
  assertEquals(radarMatches(cat, rec({})), false);
  assertEquals(caseMatches(cat, { state: "TX", category: "lending-foreclosure" }), true);
  assertEquals(caseMatches({}, { state: "TX" }), false);
  assertEquals(radarMatches({}, rec({})), false);
  assertEquals(radarMatches({ states: ["TX"] }, rec({})), true);
});

Deno.test("flagged names match whole words, ignoring entity suffixes", () => {
  assertEquals(nameHit(["Main Street Owner, L.L.C."], "In re Main Street Owner LLC"), "Main Street Owner, L.L.C.");
  assertEquals(nameHit(["Acme"], "Acmeville Partners LP"), null);
  assertEquals(nameHit(["Co"], "Co Holdings"), null);
});

Deno.test("flagged names match a record's parties, not only its title", () => {
  const r = { title: "Falls of Wilcrest", names: ["Falls Of Wilcrest LP", "JLL Real Estate Capital, LLC"] };
  assertEquals(recordNameHit(["JLL Real Estate Capital"], r), "JLL Real Estate Capital");
  assertEquals(recordNameHit(["Wilcrest Partners"], r), null);
  assertEquals(recordNameHit([], r), null);
});
