import { observable, reaction } from "mobx";
import {
  DatabaseFilterOperator,
  DatabasePropertyType,
  DatabaseRowField,
  type DatabaseViewConfig,
} from "@shared/types";
import { rowColor, rowColorBackground, type RowColorSource } from "./rowColors";

const pointsId = "11111111-1111-4111-8111-111111111111";
const deletedId = "22222222-2222-4222-8222-222222222222";

const row = {
  id: "row-1",
  title: "Fix the login",
  createdAt: "2026-03-10T12:00:00.000Z",
  updatedAt: "2026-03-10T12:00:00.000Z",
};

function buildStore(values: Map<string, unknown>): RowColorSource {
  return {
    propertiesFor: () => [{ id: pointsId, type: DatabasePropertyType.Number }],
    getValue: (documentId, propertyId) =>
      values.get(`${documentId}:${propertyId}`),
  };
}

const config: DatabaseViewConfig = {
  colorRules: [
    {
      filter: {
        propertyId: deletedId,
        operator: DatabaseFilterOperator.IsEmpty,
      },
      color: "#2f9e6f",
    },
    {
      filter: {
        propertyId: pointsId,
        operator: DatabaseFilterOperator.GreaterThan,
        value: 5,
      },
      color: "#c84b4b",
    },
    {
      filter: {
        field: DatabaseRowField.Title,
        operator: DatabaseFilterOperator.Contains,
        value: "login",
      },
      color: "#4e5ba6",
    },
  ],
};

describe("rowColor", () => {
  it("should take the color of the first rule that matches", () => {
    const view = { databaseId: "database-1", config };

    expect(rowColor(view, row, buildStore(new Map()))).toEqual("#4e5ba6");
    expect(
      rowColor(view, row, buildStore(new Map([[`row-1:${pointsId}`, 8]])))
    ).toEqual("#c84b4b");
    expect(
      rowColor(view, { ...row, title: "Other" }, buildStore(new Map()))
    ).toBeUndefined();
    expect(
      rowColor(
        { databaseId: "database-1", config: {} },
        row,
        buildStore(new Map())
      )
    ).toBeUndefined();
  });

  it("should change as soon as a value changes", () => {
    const values = observable.map<string, unknown>();
    const view = { databaseId: "database-1", config };
    const colors: (string | undefined)[] = [];
    const dispose = reaction(
      () => rowColor(view, row, buildStore(values)),
      (color) => colors.push(color)
    );

    values.set(`row-1:${pointsId}`, 9);
    values.set(`row-1:${pointsId}`, 1);
    dispose();

    expect(colors).toEqual(["#c84b4b", "#4e5ba6"]);
  });
});

describe("rowColorBackground", () => {
  it("should tint the color more in the dark theme", () => {
    expect(rowColorBackground("#c84b4b", false)).toEqual("#c84b4b1f");
    expect(rowColorBackground("#c84b4b", true)).toEqual("#c84b4b33");
    expect(rowColorBackground("red", false)).toEqual("red");
  });
});
