import { DatabaseViewType } from "@shared/types";
import { timelineTableProperties, viewProperties } from "./viewProperties";

const properties = [{ id: "a" }, { id: "b" }, { id: "c" }];
const ids = (list: { id: string }[]) => list.map((property) => property.id);

describe("viewProperties", () => {
  it("shows every property of a table or a board when none are saved", () => {
    expect(ids(viewProperties(properties, DatabaseViewType.Table))).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(ids(viewProperties(properties, undefined))).toEqual(["a", "b", "c"]);
    expect(ids(viewProperties(properties, DatabaseViewType.Board))).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("shows only the title of a list or a gallery when none are saved", () => {
    expect(viewProperties(properties, DatabaseViewType.List)).toEqual([]);
    expect(viewProperties(properties, DatabaseViewType.Gallery)).toEqual([]);
  });

  it("follows the saved order and ignores deleted properties", () => {
    expect(
      ids(viewProperties(properties, DatabaseViewType.List, ["c", "gone", "a"]))
    ).toEqual(["c", "a"]);
    expect(ids(viewProperties(properties, DatabaseViewType.Board, []))).toEqual(
      []
    );
  });

  it("leaves out the excluded property", () => {
    expect(
      ids(viewProperties(properties, DatabaseViewType.Board, undefined, "b"))
    ).toEqual(["a", "c"]);
    expect(
      ids(viewProperties(properties, DatabaseViewType.Board, ["b", "c"], "b"))
    ).toEqual(["c"]);
  });
});

describe("timelineTableProperties", () => {
  it("shows no columns when none are saved", () => {
    expect(timelineTableProperties(properties)).toEqual([]);
  });

  it("follows the saved order and ignores deleted and repeated ids", () => {
    expect(
      ids(timelineTableProperties(properties, ["c", "gone", "a", "c"]))
    ).toEqual(["c", "a"]);
  });

  it("shows no columns for an empty list", () => {
    expect(timelineTableProperties(properties, [])).toEqual([]);
  });
});
