import { randomUUID } from "node:crypto";
import {
  DatabaseCalculation,
  DatabaseFilterOperator,
  DatabasePropertyType,
  DatabaseRowField,
} from "../types";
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
  describe("isFilterGroup", () => {
    it("should tell groups from conditions", () => {
      expect(
        DatabasePropertyHelper.isFilterGroup({ operator: "or", filters: [] })
      ).toBe(true);
      expect(
        DatabasePropertyHelper.isFilterGroup({
          field: DatabaseRowField.Title,
          operator: DatabaseFilterOperator.IsEmpty,
        })
      ).toBe(false);
    });
  });

  describe("calculationsFor", () => {
    const counts = [
      DatabaseCalculation.CountAll,
      DatabaseCalculation.CountValues,
      DatabaseCalculation.CountUnique,
      DatabaseCalculation.CountEmpty,
      DatabaseCalculation.CountNotEmpty,
      DatabaseCalculation.PercentEmpty,
      DatabaseCalculation.PercentNotEmpty,
    ];

    it("should only count rows of the title and person columns", () => {
      for (const type of [
        "title",
        DatabasePropertyType.CreatedBy,
        DatabasePropertyType.UpdatedBy,
      ] as const) {
        expect(DatabasePropertyHelper.calculationsFor(type)).toEqual([
          DatabaseCalculation.CountAll,
        ]);
      }
    });

    it("should offer the period for created and updated time", () => {
      for (const type of [
        DatabasePropertyType.CreatedTime,
        DatabasePropertyType.UpdatedTime,
      ] as const) {
        expect(DatabasePropertyHelper.calculationsFor(type)).toEqual([
          DatabaseCalculation.CountAll,
          DatabaseCalculation.Min,
          DatabaseCalculation.Max,
          DatabaseCalculation.Range,
        ]);
      }
    });

    it("should offer aggregates for numbers and unique ids", () => {
      for (const type of [
        DatabasePropertyType.Number,
        DatabasePropertyType.UniqueId,
      ] as const) {
        expect(DatabasePropertyHelper.calculationsFor(type)).toEqual([
          ...counts,
          DatabaseCalculation.Sum,
          DatabaseCalculation.Average,
          DatabaseCalculation.Median,
          DatabaseCalculation.Min,
          DatabaseCalculation.Max,
          DatabaseCalculation.Range,
        ]);
      }
    });

    it("should offer earliest, latest and range for dates", () => {
      expect(
        DatabasePropertyHelper.calculationsFor(DatabasePropertyType.Date)
      ).toEqual([
        ...counts,
        DatabaseCalculation.Min,
        DatabaseCalculation.Max,
        DatabaseCalculation.Range,
      ]);
    });

    it("should offer the checked counts for checkboxes", () => {
      expect(
        DatabasePropertyHelper.calculationsFor(DatabasePropertyType.Checkbox)
      ).toEqual([
        DatabaseCalculation.CountAll,
        DatabaseCalculation.Checked,
        DatabaseCalculation.Unchecked,
        DatabaseCalculation.PercentChecked,
        DatabaseCalculation.PercentUnchecked,
      ]);
    });

    it("should offer counts for other types", () => {
      expect(
        DatabasePropertyHelper.calculationsFor(DatabasePropertyType.Text)
      ).toEqual(counts);
    });
  });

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

  describe("new property types", () => {
    it("should identify computed and single choice types", () => {
      for (const type of [
        DatabasePropertyType.CreatedTime,
        DatabasePropertyType.CreatedBy,
        DatabasePropertyType.UpdatedTime,
        DatabasePropertyType.UpdatedBy,
        DatabasePropertyType.UniqueId,
      ]) {
        expect(DatabasePropertyHelper.isComputed(type)).toBe(true);
        expect(() => DatabasePropertyHelper.normalize(type, {}, "x")).toThrow(
          "This property is read only"
        );
      }
      expect(DatabasePropertyHelper.isComputed(DatabasePropertyType.Text)).toBe(
        false
      );
      expect(
        DatabasePropertyHelper.isSingleChoice(DatabasePropertyType.Status)
      ).toBe(true);
      expect(
        DatabasePropertyHelper.isSingleChoice(DatabasePropertyType.Select)
      ).toBe(true);
      expect(
        DatabasePropertyHelper.isSingleChoice(DatabasePropertyType.MultiSelect)
      ).toBe(false);
    });

    it("should store a status choice like a select", () => {
      const result = DatabasePropertyHelper.normalize(
        DatabasePropertyType.Status,
        { choices },
        choiceA
      );
      expect(result?.valueIds).toEqual([choiceA]);
      expect(() =>
        DatabasePropertyHelper.normalize(
          DatabasePropertyType.Status,
          { choices },
          "9d5bf435-dc00-4475-8241-b7139b3cd8d6"
        )
      ).toThrow();
    });

    it("should validate status options and default the group", () => {
      expect(() =>
        DatabasePropertyHelper.normalizeOptions(DatabasePropertyType.Status, {})
      ).toThrow("A status property needs at least one choice");
      expect(() =>
        DatabasePropertyHelper.normalizeOptions(DatabasePropertyType.Status, {
          choices: [{ id: choiceA, name: "A", group: "bogus" as "todo" }],
        })
      ).toThrow();
      const options = DatabasePropertyHelper.normalizeOptions(
        DatabasePropertyType.Status,
        {
          choices: [
            { id: choiceA, name: "A" },
            { id: choiceB, name: "B", group: "done" },
          ],
        }
      );
      expect(options.choices?.map((choice) => choice.group)).toEqual([
        "todo",
        "done",
      ]);
    });

    it("should validate emails", () => {
      const result = DatabasePropertyHelper.normalize(
        DatabasePropertyType.Email,
        {},
        " a@b.co "
      );
      expect(result?.valueText).toBe("a@b.co");
      expect(() =>
        DatabasePropertyHelper.normalize(DatabasePropertyType.Email, {}, "a@b")
      ).toThrow("Value must be a valid email address");
    });

    it("should validate phone numbers", () => {
      const result = DatabasePropertyHelper.normalize(
        DatabasePropertyType.Phone,
        {},
        "+82 (10) 1234-5678"
      );
      expect(result?.valueText).toBe("+82 (10) 1234-5678");
      expect(() =>
        DatabasePropertyHelper.normalize(DatabasePropertyType.Phone, {}, "abc")
      ).toThrow("Value must be a valid phone number");
      expect(() =>
        DatabasePropertyHelper.normalize(
          DatabasePropertyType.Phone,
          {},
          "1".repeat(DatabaseValidation.maxPhoneLength + 1)
        )
      ).toThrow("Value must be a valid phone number");
    });

    it("should validate the prefix of a unique id property", () => {
      expect(
        DatabasePropertyHelper.normalizeOptions(DatabasePropertyType.UniqueId, {
          prefix: " TASK ",
        })
      ).toEqual({ prefix: "TASK" });
      expect(
        DatabasePropertyHelper.normalizeOptions(DatabasePropertyType.UniqueId, {
          prefix: "  ",
        })
      ).toEqual({});
      expect(() =>
        DatabasePropertyHelper.normalizeOptions(DatabasePropertyType.UniqueId, {
          prefix: "a-b",
        })
      ).toThrow();
      expect(() =>
        DatabasePropertyHelper.normalizeOptions(DatabasePropertyType.UniqueId, {
          prefix: "a".repeat(DatabaseValidation.maxPrefixLength + 1),
        })
      ).toThrow();
    });

    it("should return empty options for other new types", () => {
      for (const type of [
        DatabasePropertyType.Email,
        DatabasePropertyType.Phone,
        DatabasePropertyType.CreatedTime,
        DatabasePropertyType.CreatedBy,
        DatabasePropertyType.UpdatedTime,
        DatabasePropertyType.UpdatedBy,
      ]) {
        expect(
          DatabasePropertyHelper.normalizeOptions(type, { prefix: "x" })
        ).toEqual({});
      }
    });
  });

  describe("file properties", () => {
    const fileId = "9d5bf435-dc00-4475-8241-b7139b3cd8d6";
    const file = {
      id: fileId,
      name: "report.pdf",
      contentType: "application/pdf",
      size: 1024,
    };

    it("should limit calculations to counts of values", () => {
      expect(
        DatabasePropertyHelper.calculationsFor(DatabasePropertyType.File)
      ).toEqual([
        DatabaseCalculation.CountAll,
        DatabaseCalculation.CountValues,
        DatabaseCalculation.CountEmpty,
        DatabaseCalculation.CountNotEmpty,
        DatabaseCalculation.PercentEmpty,
        DatabaseCalculation.PercentNotEmpty,
      ]);
    });

    it("should store the files with their ids and names", () => {
      const result = DatabasePropertyHelper.normalize(
        DatabasePropertyType.File,
        {},
        [
          file,
          {
            ...file,
            id: "7d9e2f1a-5b3c-4e8d-a1f2-6c5b4a3d2e10",
            name: "b.png",
          },
        ]
      );
      expect(result?.valueIds).toEqual([
        fileId,
        "7d9e2f1a-5b3c-4e8d-a1f2-6c5b4a3d2e10",
      ]);
      expect(result?.valueText).toEqual("report.pdf b.png");
      expect(result?.value).toHaveLength(2);
    });

    it("should clear the property for an empty list", () => {
      expect(
        DatabasePropertyHelper.normalize(DatabasePropertyType.File, {}, [])
      ).toBeNull();
    });

    it("should reject values that are not lists of files", () => {
      for (const raw of [
        "report.pdf",
        [fileId],
        [{ ...file, id: "not-a-uuid" }],
        [{ ...file, size: -1 }],
        [{ ...file, name: 5 }],
        [file, file],
      ]) {
        expect(() =>
          DatabasePropertyHelper.normalize(DatabasePropertyType.File, {}, raw)
        ).toThrow();
      }
    });

    it("should reject more than the maximum number of files", () => {
      const files = Array.from(
        { length: DatabaseValidation.maxFiles + 1 },
        () => ({ ...file, id: randomUUID() })
      );
      expect(() =>
        DatabasePropertyHelper.normalize(DatabasePropertyType.File, {}, files)
      ).toThrow("more than");
    });

    it("should not be computed", () => {
      expect(DatabasePropertyHelper.isComputed(DatabasePropertyType.File)).toBe(
        false
      );
    });
  });

  describe("relations and rollups", () => {
    it("should refer to the collection of the property by default", () => {
      const collectionId = randomUUID();
      expect(
        DatabasePropertyHelper.relationTarget({ collectionId, options: {} })
      ).toEqual(collectionId);
      expect(DatabasePropertyHelper.relationTarget({ collectionId })).toEqual(
        collectionId
      );
    });

    it("should refer to the collection named in the options", () => {
      const other = randomUUID();
      expect(
        DatabasePropertyHelper.relationTarget({
          collectionId: randomUUID(),
          options: { relationCollectionId: other },
        })
      ).toEqual(other);
    });

    it("should offer show_original before the calculations of the target", () => {
      expect(DatabasePropertyHelper.rollupCalculationsFor("title")).toEqual([
        "show_original",
        DatabaseCalculation.CountAll,
      ]);
      expect(
        DatabasePropertyHelper.rollupCalculationsFor(
          DatabasePropertyType.Number
        )
      ).toEqual([
        "show_original",
        ...DatabasePropertyHelper.calculationsFor(DatabasePropertyType.Number),
      ]);
    });

    it("should compute rollups on the server", () => {
      expect(
        DatabasePropertyHelper.isComputed(DatabasePropertyType.Rollup)
      ).toBe(true);
      expect(() =>
        DatabasePropertyHelper.normalize(DatabasePropertyType.Rollup, {}, "x")
      ).toThrow("read only");
    });

    it("should only count rows of a rollup column", () => {
      expect(
        DatabasePropertyHelper.calculationsFor(DatabasePropertyType.Rollup)
      ).toEqual([DatabaseCalculation.CountAll]);
    });

    it("should keep the collection and pair of a relation", () => {
      const relationCollectionId = randomUUID();
      const relatedPropertyId = randomUUID();
      expect(
        DatabasePropertyHelper.normalizeOptions(DatabasePropertyType.Relation, {
          relationCollectionId,
          relatedPropertyId,
        })
      ).toEqual({ relationCollectionId, relatedPropertyId });
      expect(
        DatabasePropertyHelper.normalizeOptions(
          DatabasePropertyType.Relation,
          {}
        )
      ).toEqual({});
      expect(() =>
        DatabasePropertyHelper.normalizeOptions(DatabasePropertyType.Relation, {
          relationCollectionId: "x",
        })
      ).toThrow("UUID");
    });

    it("should validate the settings of a rollup", () => {
      const rollupRelationPropertyId = randomUUID();
      expect(
        DatabasePropertyHelper.normalizeOptions(DatabasePropertyType.Rollup, {
          rollupRelationPropertyId,
          rollupTargetPropertyId: "title",
          rollupCalculation: DatabaseCalculation.Sum,
        })
      ).toEqual({
        rollupRelationPropertyId,
        rollupTargetPropertyId: "title",
        rollupCalculation: DatabaseCalculation.Sum,
      });
      expect(() =>
        DatabasePropertyHelper.normalizeOptions(DatabasePropertyType.Rollup, {
          rollupTargetPropertyId: "x",
        })
      ).toThrow("property id");
    });
  });
});

describe("formula property", () => {
  it("should be computed and read only", () => {
    expect(
      DatabasePropertyHelper.isComputed(DatabasePropertyType.Formula)
    ).toBe(true);
    expect(() =>
      DatabasePropertyHelper.normalize(DatabasePropertyType.Formula, {}, "x")
    ).toThrow("read only");
  });

  it("should only count rows of a formula column", () => {
    expect(
      DatabasePropertyHelper.calculationsFor(DatabasePropertyType.Formula)
    ).toEqual([DatabaseCalculation.CountAll]);
  });

  it("should keep the formula and the number format", () => {
    expect(
      DatabasePropertyHelper.normalizeOptions(DatabasePropertyType.Formula, {
        formula: 'prop("title")',
        numberFormat: "comma",
        includeTime: true,
      })
    ).toEqual({ formula: 'prop("title")', numberFormat: "comma" });
    expect(
      DatabasePropertyHelper.normalizeOptions(DatabasePropertyType.Formula, {})
    ).toEqual({ numberFormat: "plain" });
  });

  it("should reject a formula that is too long or not a string", () => {
    expect(() =>
      DatabasePropertyHelper.normalizeOptions(DatabasePropertyType.Formula, {
        formula: "1".repeat(DatabaseValidation.maxFormulaLength + 1),
      })
    ).toThrow("characters or less");
    expect(() =>
      DatabasePropertyHelper.normalizeOptions(DatabasePropertyType.Formula, {
        formula: 1 as unknown as string,
      })
    ).toThrow("string");
  });

  it("should limit formulas", () => {
    expect(DatabaseValidation.maxFormulaLength).toBe(2000);
    expect(DatabaseValidation.maxFormulaDepth).toBe(50);
    expect(DatabaseValidation.maxFormulaReferences).toBe(10);
  });
});
