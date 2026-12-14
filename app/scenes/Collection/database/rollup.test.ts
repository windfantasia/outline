import { DatabaseCalculation, DatabasePropertyType } from "@shared/types";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import {
  fitRollupCalculation,
  formatRollupNumber,
  formatRollupPercent,
  relationProperties,
  rollupTargetProperties,
  selfRelationProperties,
} from "./rollup";

const property = (
  id: string,
  type: DatabasePropertyType,
  options: DatabaseProperty["options"] = {}
): DatabaseProperty => ({
  id,
  collectionId: "c",
  name: id,
  type,
  options,
  index: null,
});

describe("relation helpers", () => {
  const list = [
    property("a", DatabasePropertyType.Relation),
    property("b", DatabasePropertyType.Relation, {
      relationCollectionId: "other",
    }),
    property("c", DatabasePropertyType.Text),
  ];

  it("finds relations", () => {
    expect(relationProperties(list).map((p) => p.id)).toEqual(["a", "b"]);
  });

  it("finds relations to the own collection", () => {
    expect(selfRelationProperties(list).map((p) => p.id)).toEqual(["a"]);
  });
});

describe("rollupTargetProperties", () => {
  it("leaves out rollups, formulas and relations", () => {
    const list = [
      property("a", DatabasePropertyType.Relation),
      property("b", DatabasePropertyType.Rollup),
      property("c", DatabasePropertyType.Number),
      property("d", DatabasePropertyType.Formula),
    ];
    expect(rollupTargetProperties(list).map((p) => p.id)).toEqual(["c"]);
  });
});

describe("fitRollupCalculation", () => {
  it("keeps an allowed calculation", () => {
    expect(
      fitRollupCalculation(DatabasePropertyType.Number, DatabaseCalculation.Sum)
    ).toBe(DatabaseCalculation.Sum);
  });

  it("falls back to the first calculation of the type", () => {
    expect(
      fitRollupCalculation(DatabasePropertyType.Text, DatabaseCalculation.Sum)
    ).toBe("show_original");
    expect(fitRollupCalculation("title", undefined)).toBe("show_original");
  });
});

describe("formatRollupNumber", () => {
  const target = property("n", DatabasePropertyType.Number, {
    numberFormat: "percent",
  });

  it("uses the format of the property for sums", () => {
    expect(formatRollupNumber(12.345, DatabaseCalculation.Sum, target)).toBe(
      "12.35%"
    );
  });

  it("does not for counts", () => {
    expect(formatRollupNumber(3, DatabaseCalculation.CountAll, target)).toBe(
      "3"
    );
  });
});

describe("formatRollupPercent", () => {
  it("adds a sign", () => {
    expect(formatRollupPercent(33.333)).toBe("33.33%");
  });
});
