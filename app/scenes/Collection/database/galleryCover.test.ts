import { coverFile } from "./galleryCover";

const file = (id: string, contentType: string) => ({
  id,
  name: id,
  contentType,
  size: 1,
});

describe("coverFile", () => {
  it("picks the first image", () => {
    expect(
      coverFile([file("a", "application/pdf"), file("b", "image/png")])?.id
    ).toBe("b");
  });

  it("returns undefined without images or files", () => {
    expect(coverFile([file("a", "text/plain")])).toBeUndefined();
    expect(coverFile(undefined)).toBeUndefined();
    expect(coverFile("x")).toBeUndefined();
  });
});
