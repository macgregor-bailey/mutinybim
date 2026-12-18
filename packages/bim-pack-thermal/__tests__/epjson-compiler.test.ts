// SPDX-License-Identifier: Apache-2.0

import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { asElementId, canonicalJson, DEFAULT_SETTINGS, type ModelState, type Space } from "@permitzip/bim-kernel";
import { compileModelToEpJson, validateEpJsonDocument } from "../src";

beforeAll(() => {
  installFirstPartyAddOns();
});

describe("@permitzip/bim-pack-thermal epJSON 26.1 compiler (#306)", () => {
  it("compiles Showcase deterministically (byte-for-byte identical) and passes structural epJSON validation", () => {
    const model = createShowcaseDemoModel("showcase-epjson");
    const a = compileModelToEpJson(model);
    const b = compileModelToEpJson(model);

    expect(canonicalJson(a.epJson)).toBe(canonicalJson(b.epJson));
    expect(a.digest).toBe(b.digest);

    expect(a.counts.zones).toBeGreaterThanOrEqual(7);
    expect(a.counts.surfaces).toBeGreaterThanOrEqual(40);
    expect(a.counts.fenestrations).toBeGreaterThanOrEqual(10);
    expect(a.counts.designDays).toBe(3);

    const validation = validateEpJsonDocument(a.epJson);
    expect(validation.errors).toEqual([]);
    expect(validation.ok).toBe(true);

    // Must preserve both RTU dry-bulb & DOAS peak-enthalpy design days + site barometric pressure
    const dds = Object.keys((a.epJson as Record<string, Record<string, unknown>>)["SizingPeriod:DesignDay"] ?? {});
    expect(dds.length).toBe(3);
  });
});

describe("interzone area matching", () => {
  it.each([
    { west: 3000, east: 3000, matches: true },
    { west: 3000, east: 3060, matches: true },
    { west: 3000, east: 3800, matches: false },
    { west: 2200, east: 2244, matches: true },
    { west: 2244, east: 2200, matches: true },
    { west: 2200, east: 2245, matches: false },
  ])("checks a $west mm face against a $east mm face", ({ west, east, matches }) => {
    const levelId = asElementId("level");
    const core = { version: 1, authoredRev: {} };
    const room = (name: string, x: number, y: number): Space => ({
      ...core, id: asElementId(name), levelId, kind: "space", name, number: name,
      origin: { kind: "drawn" }, ceilingHeightMm: 3000,
      bounds: { kind: "outline", outline: [
        { x, y: 0 }, { x: x + 4000, y: 0 }, { x: x + 4000, y }, { x, y },
      ] },
    });
    const compiled = compileModelToEpJson({
      modelId: "pair-test", revision: 0 as ModelState["revision"], settings: DEFAULT_SETTINGS, connections: [],
      elements: {
        level: { ...core, id: levelId, kind: "level", name: "First", elevationMm: 0, buildingStory: true },
        west: room("west", 0, west), east: room("east", 4000, east),
      },
    });
    const faces = compiled.epJson["BuildingSurface:Detailed"] as Record<string, Record<string, unknown>>;
    const paired = Object.entries(faces).filter(([, f]) => f.outside_boundary_condition === "Surface");
    if (!matches) {
      expect(paired).toHaveLength(0);
      expect(compiled.warnings.join(" ")).toMatch(/interzone areas.*split/i);
      expect(Object.values(faces).filter(f => f.outside_boundary_condition === "Adiabatic")).toHaveLength(2);
    } else {
      expect(paired).toHaveLength(2);
      for (const [name, face] of paired) {
        expect(faces[String(face.outside_boundary_condition_object)]?.outside_boundary_condition_object).toBe(name);
      }
    }
  });
});
