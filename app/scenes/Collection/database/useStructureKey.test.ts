import type { NavigationNode } from "@shared/types";
import { structureKeyOf } from "./useStructureKey";

const node = (id: string, children: NavigationNode[] = []): NavigationNode =>
  ({ id, title: id, url: `/doc/${id}`, children }) as NavigationNode;

describe("structureKeyOf", () => {
  it("is undefined while the tree is not loaded", () => {
    expect(structureKeyOf(undefined)).toBeUndefined();
  });

  it("includes nested documents and ignores order", () => {
    const first = structureKeyOf([node("b", [node("c")]), node("a")]);
    const second = structureKeyOf([node("a"), node("b", [node("c")])]);
    expect(first).toEqual("a,b,c");
    expect(second).toEqual(first);
  });

  it("changes when a document is added or removed", () => {
    expect(structureKeyOf([node("a")])).not.toEqual(
      structureKeyOf([node("a"), node("b")])
    );
  });
});
