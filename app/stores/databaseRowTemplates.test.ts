import { resolveRowTemplateId } from "./databaseRowTemplates";

describe("resolveRowTemplateId", () => {
  const templates = [
    { id: "template-1", isDefault: false },
    { id: "template-2", isDefault: true },
  ];

  it("should use the template chosen for the row", () => {
    expect(resolveRowTemplateId("template-1", null, templates)).toEqual(
      "template-1"
    );
    expect(resolveRowTemplateId(null, "template-1", templates)).toBeUndefined();
  });

  it("should use the default of the database when the view has none", () => {
    expect(resolveRowTemplateId(undefined, undefined, templates)).toEqual(
      "template-2"
    );
  });

  it("should start from an empty page when the view says so", () => {
    expect(resolveRowTemplateId(undefined, null, templates)).toBeUndefined();
  });

  it("should use the template of the view", () => {
    expect(resolveRowTemplateId(undefined, "template-1", templates)).toEqual(
      "template-1"
    );
  });

  it("should fall back to the default when the template was deleted", () => {
    expect(resolveRowTemplateId(undefined, "deleted", templates)).toEqual(
      "template-2"
    );
    expect(resolveRowTemplateId(undefined, "deleted", [])).toBeUndefined();
  });
});
