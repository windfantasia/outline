import { selectView, viewIdFromSearch } from "./viewSelection";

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
