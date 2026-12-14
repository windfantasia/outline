import { DatabasePropertyType } from "../types";
import { formatCsvValue, parseCsvValue } from "./DatabaseCsvHelper";

const todo = "3f2b1c9e-8a4d-4c1e-9f6a-1b2c3d4e5f60";
const done = "7d9e2f1a-5b3c-4e8d-a1f2-6c5b4a3d2e10";
const userId = "9d5bf435-dc00-4475-8241-b7139b3cd8d6";
const docId = "1a59c906-04da-521d-bda7-7f71b9f9e01c";

const choices = [
  { id: todo, name: "Todo" },
  { id: done, name: "Done" },
];
const select = { type: DatabasePropertyType.Select, options: { choices } };
const multi = { type: DatabasePropertyType.MultiSelect, options: { choices } };
const date = { type: DatabasePropertyType.Date, options: {} };
const lookups = {
  users: { [userId]: { name: "Ann Lee", email: "ann@example.com" } },
  documents: { [docId]: "Design spec" },
};

describe("formatCsvValue", () => {
  it("should write choice names", () => {
    expect(formatCsvValue(select, todo)).toBe("Todo");
    expect(formatCsvValue(multi, [todo, done])).toBe("Todo, Done");
    expect(formatCsvValue(multi, ["unknown"])).toBe("");
  });

  it("should write the names of people and documents", () => {
    const person = { type: DatabasePropertyType.Person };
    const relation = { type: DatabasePropertyType.Relation };
    expect(formatCsvValue(person, [userId], lookups)).toBe("Ann Lee");
    expect(formatCsvValue(relation, [docId], lookups)).toBe("Design spec");
    expect(
      formatCsvValue({ type: DatabasePropertyType.CreatedBy }, userId, lookups)
    ).toBe("Ann Lee");
  });

  it("should write days, moments and ranges", () => {
    expect(
      formatCsvValue(date, { start: "2026-03-05", end: "2026-03-05" })
    ).toBe("2026-03-05");
    expect(
      formatCsvValue(date, { start: "2026-03-05", end: "2026-03-07" })
    ).toBe("2026-03-05 → 2026-03-07");
    expect(
      formatCsvValue(date, {
        start: "2026-03-05T10:00:00.000Z",
        end: "2026-03-05T10:00:00.000Z",
        time: true,
      })
    ).toBe("2026-03-05T10:00:00.000Z");
  });

  it("should write checkboxes, files and ids", () => {
    const checkbox = { type: DatabasePropertyType.Checkbox };
    expect(formatCsvValue(checkbox, true)).toBe("true");
    expect(formatCsvValue(checkbox, undefined)).toBe("false");
    expect(
      formatCsvValue({ type: DatabasePropertyType.File }, [
        { id: userId, name: "a.pdf", contentType: "x", size: 1 },
        { id: docId, name: "b.png", contentType: "x", size: 1 },
      ])
    ).toBe("a.pdf, b.png");
    expect(
      formatCsvValue(
        { type: DatabasePropertyType.UniqueId, options: { prefix: "TASK" } },
        12
      )
    ).toBe("TASK-12");
  });

  it("should write numbers and text as they are", () => {
    expect(formatCsvValue({ type: DatabasePropertyType.Number }, -1.5)).toBe(
      "-1.5"
    );
    expect(formatCsvValue({ type: DatabasePropertyType.Text }, "hi")).toBe(
      "hi"
    );
    expect(formatCsvValue({ type: DatabasePropertyType.Text }, undefined)).toBe(
      ""
    );
  });
});

describe("parseCsvValue", () => {
  it("should return nothing for an empty cell", () => {
    expect(parseCsvValue({ type: DatabasePropertyType.Text }, "  ")).toEqual(
      {}
    );
  });

  it("should read numbers without commas and percent signs", () => {
    const number = { type: DatabasePropertyType.Number };
    expect(parseCsvValue(number, "1,234.5")).toEqual({ value: 1234.5 });
    expect(parseCsvValue(number, "50%")).toEqual({ value: 50 });
    expect(parseCsvValue(number, "abc")).toEqual({});
  });

  it("should read checkbox words", () => {
    const checkbox = { type: DatabasePropertyType.Checkbox };
    for (const text of ["TRUE", "Yes", "y", "1", "Checked", "✓"]) {
      expect(parseCsvValue(checkbox, text)).toEqual({ value: true });
    }
    for (const text of ["false", "No", "0"]) {
      expect(parseCsvValue(checkbox, text)).toEqual({ value: false });
    }
    expect(parseCsvValue(checkbox, "maybe")).toEqual({});
  });

  it("should read days in several formats and ranges", () => {
    for (const text of ["2026-03-05", "2026/3/5", "2026.03.05"]) {
      expect(parseCsvValue(date, text)).toEqual({
        value: { start: "2026-03-05", end: "2026-03-05", time: false },
      });
    }
    expect(parseCsvValue(date, "2026-03-05 → 2026-03-07")).toEqual({
      value: { start: "2026-03-05", end: "2026-03-07", time: false },
    });
    expect(parseCsvValue(date, "2026-03-05 ~ 2026-03-07")).toEqual({
      value: { start: "2026-03-05", end: "2026-03-07", time: false },
    });
    expect(parseCsvValue(date, "2026-02-30")).toEqual({});
    expect(parseCsvValue(date, "2026-03-07 → 2026-03-05")).toEqual({});
    expect(parseCsvValue(date, "soon")).toEqual({});
  });

  it("should keep the time only when the property allows it", () => {
    const text = "2026-03-05T10:00:00.000Z";
    expect(
      parseCsvValue({ ...date, options: { includeTime: true } }, text)
    ).toEqual({ value: { start: text, end: text, time: true } });
    expect(parseCsvValue(date, text)).toEqual({
      value: { start: "2026-03-05", end: "2026-03-05", time: false },
    });
  });

  it("should match choices by name and report unknown ones", () => {
    expect(parseCsvValue(select, "done")).toEqual({ value: done });
    expect(parseCsvValue(select, "Blocked")).toEqual({
      newChoices: ["Blocked"],
    });
    expect(parseCsvValue(multi, "Todo, Blocked, blocked, Done")).toEqual({
      value: [todo, done],
      newChoices: ["Blocked"],
    });
  });

  it("should give a value once the new choices exist", () => {
    const blocked = "5c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f";
    const first = parseCsvValue(select, "Blocked");
    expect(first.value).toBeUndefined();
    const created = {
      ...select,
      options: { choices: [...choices, { id: blocked, name: "Blocked" }] },
    };
    expect(parseCsvValue(created, "Blocked")).toEqual({ value: blocked });
  });

  it("should match people by name or email and skip others", () => {
    const person = { type: DatabasePropertyType.Person };
    expect(parseCsvValue(person, "ann lee", lookups)).toEqual({
      value: [userId],
    });
    expect(parseCsvValue(person, "ANN@example.com, Bob", lookups)).toEqual({
      value: [userId],
    });
    expect(parseCsvValue(person, "Bob", lookups)).toEqual({});
  });

  it("should keep text, url, email and phone as they are", () => {
    for (const type of [
      DatabasePropertyType.Text,
      DatabasePropertyType.Url,
      DatabasePropertyType.Email,
      DatabasePropertyType.Phone,
    ]) {
      expect(parseCsvValue({ type }, "abc")).toEqual({ value: "abc" });
    }
  });

  it("should not import relations, files and computed values", () => {
    for (const type of [
      DatabasePropertyType.Relation,
      DatabasePropertyType.File,
      DatabasePropertyType.CreatedTime,
      DatabasePropertyType.CreatedBy,
      DatabasePropertyType.UniqueId,
    ]) {
      expect(parseCsvValue({ type }, "x", lookups)).toEqual({});
    }
  });
});
