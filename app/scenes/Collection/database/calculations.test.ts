import { DatabaseCalculation, DatabasePropertyType } from "@shared/types";
import { calculationGroups } from "./calculations";

const ids = (type: DatabasePropertyType | "title") =>
  calculationGroups(type).map((group) => group.id);

describe("calculationGroups", () => {
  it("lists only the count for a title", () => {
    expect(calculationGroups("title")).toEqual([
      { id: "count", calculations: [DatabaseCalculation.CountAll] },
    ]);
  });

  it("leaves out sets that have nothing for the type", () => {
    expect(ids(DatabasePropertyType.CreatedTime)).toEqual(["count", "more"]);
    expect(ids(DatabasePropertyType.Text)).toEqual(["count", "percent"]);
  });

  it("lists all three sets for numbers", () => {
    const groups = calculationGroups(DatabasePropertyType.Number);
    expect(groups.map((group) => group.id)).toEqual([
      "count",
      "percent",
      "more",
    ]);
    expect(groups[2].calculations).toContain(DatabaseCalculation.Median);
  });

  it("puts the checkbox calculations in their sets", () => {
    const groups = calculationGroups(DatabasePropertyType.Checkbox);
    expect(groups[1].calculations).toEqual([
      DatabaseCalculation.PercentChecked,
      DatabaseCalculation.PercentUnchecked,
    ]);
    expect(groups[2].calculations).toEqual([
      DatabaseCalculation.Checked,
      DatabaseCalculation.Unchecked,
    ]);
  });
});
