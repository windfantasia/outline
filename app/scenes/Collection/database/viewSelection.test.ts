import { selectShownView, selectView, viewIdFromSearch } from "./viewSelection";

const views = [{ id: "a" }, { id: "b" }, { id: "c" }];

describe("viewIdFromSearch", () => {
  it("reads the view parameter", () => {
    expect(viewIdFromSearch("?view=b&x=1")).toBe("b");
  });

  it("returns undefined without a view parameter", () => {
    expect(viewIdFromSearch("")).toBeUndefined();
    expect(viewIdFromSearch("?view=")).toBeUndefined();
  });
});

describe("selectView", () => {
  it("selects the view with the id", () => {
    expect(selectView(views, "c")).toBe(views[2]);
  });

  it("selects the first view for an id that does not exist", () => {
    expect(selectView(views, "zzz")).toBe(views[0]);
  });

  it("selects the first view without an id", () => {
    expect(selectView(views, undefined)).toBe(views[0]);
  });

  it("returns undefined without views", () => {
    expect(selectView([], "a")).toBeUndefined();
  });

  it("follows the address as it changes", () => {
    expect(selectView(views, viewIdFromSearch("?view=a"))).toBe(views[0]);
    expect(selectView(views, viewIdFromSearch("?view=b"))).toBe(views[1]);
  });
});

describe("selectShownView", () => {
  const withLinked = [
    { id: "linked", config: { linked: true } },
    { id: "a", config: {} },
    { id: "b", config: { linked: false } },
  ];

  it("shows a linked view inside an embed", () => {
    expect(selectShownView(withLinked, "linked", true)).toBe(withLinked[0]);
  });

  it("selects the first tab for a linked view outside an embed", () => {
    expect(selectShownView(withLinked, "linked", false)).toBe(withLinked[1]);
  });

  it("never selects a linked view as the first view", () => {
    expect(selectShownView(withLinked, undefined, true)).toBe(withLinked[1]);
    expect(selectShownView(withLinked, "zzz", false)).toBe(withLinked[1]);
  });

  it("selects other views by id in both places", () => {
    expect(selectShownView(withLinked, "b", true)).toBe(withLinked[2]);
    expect(selectShownView(withLinked, "b", false)).toBe(withLinked[2]);
  });

  it("returns undefined when there are only linked views and none is wanted", () => {
    expect(
      selectShownView([{ id: "x", config: { linked: true } }], "y", true)
    ).toBeUndefined();
  });
});
