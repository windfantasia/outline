import {
  functionSnippet,
  insertAtCaret,
  propertySnippet,
} from "./formulaEditing";

describe("insertAtCaret", () => {
  it("inserts at the caret", () => {
    expect(insertAtCaret("1 + 2", 4, 4, "x")).toEqual({
      text: "1 + x2",
      caret: 5,
    });
  });

  it("replaces the selection", () => {
    expect(insertAtCaret("abc def", 0, 3, "xy")).toEqual({
      text: "xy def",
      caret: 2,
    });
  });

  it("puts the caret where asked", () => {
    expect(insertAtCaret("", 0, 0, "abs()", 4)).toEqual({
      text: "abs()",
      caret: 4,
    });
  });

  it("copes with a reversed or out of range selection", () => {
    expect(insertAtCaret("ab", 9, 9, "c").text).toBe("abc");
    expect(insertAtCaret("abcd", 3, 1, "-").text).toBe("a-d");
  });
});

describe("snippets", () => {
  it("puts the caret between the parentheses", () => {
    expect(functionSnippet("round")).toEqual({
      insert: "round()",
      caretOffset: 6,
    });
  });

  it("quotes property names", () => {
    expect(propertySnippet("Price")).toBe('prop("Price")');
    expect(propertySnippet('Say "hi"')).toBe('prop("Say \\"hi\\"")');
  });
});
