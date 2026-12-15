import { DatabasePropertyType, type DatabaseAction } from "@shared/types";
import {
  describeTrigger,
  isActionComplete,
  isActorValue,
  isNowValue,
  isWritableType,
  moveItem,
  newAction,
  omitKey,
  plainValue,
} from "./actionValues";

describe("actionValues", () => {
  it("allows only stored types to be written", () => {
    expect(isWritableType(DatabasePropertyType.Text)).toBe(true);
    expect(isWritableType(DatabasePropertyType.Person)).toBe(true);
    expect(isWritableType(DatabasePropertyType.Formula)).toBe(false);
    expect(isWritableType(DatabasePropertyType.Button)).toBe(false);
    expect(isWritableType(DatabasePropertyType.UniqueId)).toBe(false);
    expect(isWritableType(DatabasePropertyType.File)).toBe(false);
    expect(isWritableType(DatabasePropertyType.CreatedTime)).toBe(false);
  });

  it("tells the markers from plain values", () => {
    expect(isNowValue({ $now: true })).toBe(true);
    expect(isActorValue({ $actor: true })).toBe(true);
    expect(isNowValue({ start: "2024-01-01" })).toBe(false);
    expect(isActorValue(["a"])).toBe(false);
    expect(plainValue({ $now: true })).toBeUndefined();
    expect(plainValue(null)).toBeUndefined();
    expect(plainValue("a")).toBe("a");
    expect(plainValue({ start: "2024-01-01" })).toEqual({
      start: "2024-01-01",
    });
  });

  it("checks that an action is complete", () => {
    expect(isActionComplete(newAction("set_values", "d"))).toBe(false);
    expect(isActionComplete({ type: "set_values", values: { a: null } })).toBe(
      true
    );
    expect(isActionComplete(newAction("create_row", "d"))).toBe(true);
    expect(isActionComplete(newAction("notify", "d"))).toBe(false);
    const notify: DatabaseAction = { type: "notify", message: "Hi" };
    expect(isActionComplete(notify)).toBe(false);
    expect(isActionComplete({ ...notify, userIds: ["u"] })).toBe(true);
    expect(isActionComplete({ ...notify, personPropertyId: "p" })).toBe(true);
    expect(
      isActionComplete({ type: "notify", message: " ", userIds: ["u"] })
    ).toBe(false);
  });

  it("moves items without changing the list when it cannot", () => {
    expect(moveItem([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    expect(moveItem([1, 2, 3], 2, 0)).toEqual([3, 1, 2]);
    const list = [1, 2];
    expect(moveItem(list, 0, 2)).toBe(list);
    expect(moveItem(list, -1, 0)).toBe(list);
  });

  it("leaves a key out of a record", () => {
    expect(omitKey({ a: 1, b: 2 }, "a")).toEqual({ b: 2 });
  });

  it("describes triggers", () => {
    const properties = [{ id: "p", name: "Status" }];
    expect(describeTrigger({ type: "row_created" }, properties)).toEqual({
      type: "row_created",
    });
    expect(
      describeTrigger({ type: "values_changed", propertyId: "p" }, properties)
    ).toEqual({ type: "values_changed", name: "Status" });
    expect(
      describeTrigger({ type: "values_changed", propertyId: "x" }, properties)
    ).toEqual({ type: "values_changed", name: undefined });
  });
});
