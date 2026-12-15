import { DatabasePropertyType } from "@shared/types";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import {
  askedQuestions,
  buildSubmission,
  isBlank,
  isDeletedQuestion,
  missingAnswers,
  moveQuestion,
  questionCandidates,
} from "./formQuestions";

const property = (
  id: string,
  type: DatabasePropertyType,
  name = id
): DatabaseProperty => ({
  id,
  databaseId: "db",
  name,
  type,
  options: {},
  index: null,
});

const properties = [
  property("a", DatabasePropertyType.Text, "Notes"),
  property("n", DatabasePropertyType.Number),
  property("f", DatabasePropertyType.Formula),
  property("b", DatabasePropertyType.Button),
  property("file", DatabasePropertyType.File),
  property("tags", DatabasePropertyType.MultiSelect),
];

describe("questionCandidates", () => {
  it("lists the title and fillable properties", () => {
    expect(
      questionCandidates(properties, [], "Title").map((item) => item.propertyId)
    ).toEqual(["title", "a", "n", "tags"]);
  });

  it("leaves out properties that are already questions", () => {
    expect(
      questionCandidates(
        properties,
        [{ propertyId: "title" }, { propertyId: "a" }],
        "Title"
      ).map((item) => item.propertyId)
    ).toEqual(["n", "tags"]);
  });
});

describe("isBlank", () => {
  it("matches the server", () => {
    expect(isBlank("")).toBe(true);
    expect(isBlank([])).toBe(true);
    expect(isBlank(null)).toBe(true);
    expect(isBlank(undefined)).toBe(true);
    expect(isBlank(0)).toBe(false);
    expect(isBlank(false)).toBe(false);
    expect(isBlank(["x"])).toBe(false);
  });
});

describe("missingAnswers", () => {
  const questions = [
    { propertyId: "title", required: true },
    { propertyId: "a", required: true },
    { propertyId: "tags", required: true },
    { propertyId: "n" },
    { propertyId: "gone", required: true },
  ];

  it("reports required questions without an answer", () => {
    expect(
      missingAnswers(questions, properties, { title: "", a: "x", tags: [] })
    ).toEqual(["title", "tags"]);
  });

  it("skips questions of deleted properties", () => {
    expect(
      missingAnswers(questions, properties, {
        title: "t",
        a: "x",
        tags: ["1"],
      })
    ).toEqual([]);
  });
});

describe("askedQuestions", () => {
  it("drops deleted and no longer possible questions", () => {
    const questions = [
      { propertyId: "title" },
      { propertyId: "gone" },
      { propertyId: "f" },
      { propertyId: "a" },
    ];
    expect(
      askedQuestions(questions, properties).map((item) => item.propertyId)
    ).toEqual(["title", "a"]);
    expect(isDeletedQuestion({ propertyId: "gone" }, properties)).toBe(true);
    expect(isDeletedQuestion({ propertyId: "title" }, properties)).toBe(false);
  });
});

describe("buildSubmission", () => {
  it("builds the title and values and converts numbers", () => {
    expect(
      buildSubmission(
        [
          { propertyId: "title" },
          { propertyId: "a" },
          { propertyId: "n" },
          { propertyId: "tags" },
        ],
        properties,
        { title: "Hello", a: "", n: "12.5", tags: ["x", "y"] }
      )
    ).toEqual({ title: "Hello", values: { n: 12.5, tags: ["x", "y"] } });
  });

  it("leaves out empty answers and unparsable numbers", () => {
    expect(
      buildSubmission(
        [{ propertyId: "n" }, { propertyId: "tags" }, { propertyId: "gone" }],
        properties,
        { n: "abc", tags: [], gone: "x" }
      )
    ).toEqual({ values: {} });
  });
});

describe("moveQuestion", () => {
  const list = [{ propertyId: "1" }, { propertyId: "2" }, { propertyId: "3" }];

  it("moves a question", () => {
    expect(moveQuestion(list, 1, -1).map((q) => q.propertyId)).toEqual([
      "2",
      "1",
      "3",
    ]);
    expect(moveQuestion(list, 1, 1).map((q) => q.propertyId)).toEqual([
      "1",
      "3",
      "2",
    ]);
  });

  it("keeps the list at the ends", () => {
    expect(moveQuestion(list, 0, -1)).toBe(list);
    expect(moveQuestion(list, 2, 1)).toBe(list);
  });
});
