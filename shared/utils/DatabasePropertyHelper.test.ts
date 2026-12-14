import { DatabasePropertyType } from "../types";
import {
  DatabasePropertyHelper,
  DatabaseValidation,
} from "./DatabasePropertyHelper";

const choiceA = "3f2b1c9e-8a4d-4c1e-9f6a-1b2c3d4e5f60";
const choiceB = "7d9e2f1a-5b3c-4e8d-a1f2-6c5b4a3d2e10";
const choices = [
  { id: choiceA, name: "Todo" },
  { id: choiceB, name: "Done" },
];

describe("DatabasePropertyHelper", () => {
  describe("parseDay", () => {
    it("should parse a day to UTC midnight", () => {
      expect(DatabasePropertyHelper.parseDay("2026-12-14")?.toISOString()).toBe(
        "2026-12-14T00:00:00.000Z"
      );
    });

    it("should reject days that do not exist", () => {
      expect(DatabasePropertyHelper.parseDay("2026-02-30")).toBeUndefined();
      expect(DatabasePropertyHelper.parseDay("2026-13-01")).toBeUndefined();
    });

    it("should reject timestamps and other values", () => {
      expect(
        DatabasePropertyHelper.parseDay("2026-12-14T09:00:00Z")
      ).toBeUndefined();
      expect(DatabasePropertyHelper.parseDay(20261214)).toBeUndefined();
    });
  });

  describe("normalize", () => {
    it("should treat empty values as clearing the property", () => {
      for (const raw of [null, undefined, "", []]) {
        expect(
          DatabasePropertyHelper.normalize(DatabasePropertyType.Text, {}, raw)
        ).toBeNull();
      }
    });

    it("should store text trimmed in the text column", () => {
      const result = DatabasePropertyHelper.normalize(
        DatabasePropertyType.Text,
        {},
        "  hello "
      );
      expect(result?.value).toBe("hello");
      expect(result?.valueText).toBe("hello");
      expect(result?.valueNumber).toBeNull();
    });

    it("should reject text that is too long", () => {
      expect(() =>
        DatabasePropertyHelper.normalize(
          DatabasePropertyType.Text,
          {},
          "a".repeat(DatabaseValidation.maxTextLength + 1)
        )
      ).toThrow();
    });

    it("should only accept http and https urls", () => {
      expect(
        DatabasePropertyHelper.normalize(
          DatabasePropertyType.Url,
          {},
          "https://example.com/a"
        )?.valueText
      ).toBe("https://example.com/a");
      expect(() =>
        DatabasePropertyHelper.normalize(
          DatabasePropertyType.Url,
          {},
          "javascript:alert(1)"
        )
      ).toThrow();
      expect(() =>
        DatabasePropertyHelper.normalize(DatabasePropertyType.Url, {}, "nope")
      ).toThrow();
    });

    it("should accept finite numbers only", () => {
      expect(
        DatabasePropertyHelper.normalize(DatabasePropertyType.Number, {}, 0)
          ?.valueNumber
      ).toBe(0);
      expect(() =>
        DatabasePropertyHelper.normalize(DatabasePropertyType.Number, {}, "42")
      ).toThrow();
      expect(() =>
        DatabasePropertyHelper.normalize(
          DatabasePropertyType.Number,
          {},
          Infinity
        )
      ).toThrow();
    });

    it("should keep an unchecked checkbox as a value", () => {
      expect(
        DatabasePropertyHelper.normalize(
          DatabasePropertyType.Checkbox,
          {},
          false
        )?.valueBoolean
      ).toBe(false);
    });

    it("should accept a select value that is a choice of the property", () => {
      const result = DatabasePropertyHelper.normalize(
        DatabasePropertyType.Select,
        { choices },
        choiceA
      );
      expect(result?.value).toBe(choiceA);
      expect(result?.valueIds).toEqual([choiceA]);
    });

    it("should reject a select value that is not a choice", () => {
      expect(() =>
        DatabasePropertyHelper.normalize(
          DatabasePropertyType.Select,
          { choices: [choices[0]] },
          choiceB
        )
      ).toThrow();
      expect(() =>
        DatabasePropertyHelper.normalize(
          DatabasePropertyType.Select,
          { choices },
          "Todo"
        )
      ).toThrow();
    });

    it("should deduplicate multi-select values", () => {
      expect(
        DatabasePropertyHelper.normalize(
          DatabasePropertyType.MultiSelect,
          { choices },
          [choiceA, choiceB, choiceA]
        )?.valueIds
      ).toEqual([choiceA, choiceB]);
    });

    it("should accept a relation value of document ids", () => {
      const result = DatabasePropertyHelper.normalize(
        DatabasePropertyType.Relation,
        {},
        [choiceA, choiceB]
      );
      expect(result?.value).toEqual([choiceA, choiceB]);
      expect(result?.valueIds).toEqual([choiceA, choiceB]);
    });

    it("should deduplicate relation values", () => {
      expect(
        DatabasePropertyHelper.normalize(DatabasePropertyType.Relation, {}, [
          choiceA,
          choiceA,
        ])?.valueIds
      ).toEqual([choiceA]);
    });

    it("should reject a relation value that is not an id", () => {
      expect(() =>
        DatabasePropertyHelper.normalize(DatabasePropertyType.Relation, {}, [
          "not-an-id",
        ])
      ).toThrow();
    });

    it("should reject a relation with too many documents", () => {
      const ids = Array.from(
        { length: DatabaseValidation.maxRelations + 1 },
        (_, i) => `3f2b1c9e-8a4d-4c1e-9f6a-${String(i).padStart(12, "0")}`
      );
      expect(() =>
        DatabasePropertyHelper.normalize(DatabasePropertyType.Relation, {}, ids)
      ).toThrow();
    });

    it("should store a single day with the same start and end", () => {
      const result = DatabasePropertyHelper.normalize(
        DatabasePropertyType.Date,
        {},
        { start: "2026-12-14" }
      );
      expect(result?.value).toEqual({
        start: "2026-12-14",
        end: "2026-12-14",
        time: false,
      });
      expect(result?.valueDateStart?.toISOString()).toBe(
        "2026-12-14T00:00:00.000Z"
      );
      expect(result?.valueDateEnd?.toISOString()).toBe(
        "2026-12-14T00:00:00.000Z"
      );
    });

    it("should store a range of days", () => {
      const result = DatabasePropertyHelper.normalize(
        DatabasePropertyType.Date,
        { allowRange: true },
        { start: "2026-12-14", end: "2026-12-20" }
      );
      expect(result?.valueDateEnd?.toISOString()).toBe(
        "2026-12-20T00:00:00.000Z"
      );
    });

    it("should reject a range that ends before it starts", () => {
      expect(() =>
        DatabasePropertyHelper.normalize(
          DatabasePropertyType.Date,
          {},
          { start: "2026-12-20", end: "2026-12-14" }
        )
      ).toThrow();
    });

    it("should reject a range when the property does not allow one", () => {
      expect(() =>
        DatabasePropertyHelper.normalize(
          DatabasePropertyType.Date,
          { allowRange: false },
          { start: "2026-12-14", end: "2026-12-20" }
        )
      ).toThrow();
    });

    it("should only accept a time when the property includes time", () => {
      const value = { start: "2026-12-14T09:00:00.000Z", time: true };
      expect(() =>
        DatabasePropertyHelper.normalize(DatabasePropertyType.Date, {}, value)
      ).toThrow();
      expect(
        DatabasePropertyHelper.normalize(
          DatabasePropertyType.Date,
          { includeTime: true },
          value
        )?.valueDateStart?.toISOString()
      ).toBe("2026-12-14T09:00:00.000Z");
    });
  });

  describe("normalizeOptions", () => {
    it("should drop options that do not apply to the type", () => {
      expect(
        DatabasePropertyHelper.normalizeOptions(DatabasePropertyType.Text, {
          choices,
        })
      ).toEqual({});
    });

    it("should reject duplicate choice names", () => {
      expect(() =>
        DatabasePropertyHelper.normalizeOptions(DatabasePropertyType.Select, {
          choices: [
            { id: choiceA, name: "Todo" },
            { id: choiceB, name: "todo" },
          ],
        })
      ).toThrow();
    });

    it("should allow ranges on dates by default", () => {
      expect(
        DatabasePropertyHelper.normalizeOptions(DatabasePropertyType.Date, {})
      ).toEqual({ includeTime: false, allowRange: true });
    });
  });
});
