/** @jest-environment node */
import { storedViewportOverhangs, validateModel } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";

test("Showcase M-216 contains three working direct register connections on an isolated sheet", () => {
  const m = createShowcaseDemoModel();
  expect(m.elements["sheet-m216"]).toMatchObject({ number: "M-216" });
  expect(storedViewportOverhangs(m, ["vp-m216"])).toEqual([]);
  for (const i of [0, 1, 2]) {
    const partId = "m216-register-" + i;
    expect(m.elements[partId]).toMatchObject({ groupId: "group-m216", links: { neck: { elementId: partId + "-tap" } } });
    expect(m.elements["m216-duct-" + i + "-s1"]).toMatchObject({ groupId: "group-m216", branches: [partId + "-tap"], flow: 80 });
  }
  expect(validateModel(m).filter(issue => issue.elementIds.some(id => id.startsWith("m216-")))).toEqual([]);
});
