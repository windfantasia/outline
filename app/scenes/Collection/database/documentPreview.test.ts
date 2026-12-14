import {
  excerpt,
  excerptOf,
  firstImage,
  firstImageOf,
} from "./documentPreview";

describe("documentPreview", () => {
  it("finds the first image of a markdown text", () => {
    expect(firstImage("Text ![a](/api/x.png) and ![b](/y.png)")).toBe(
      "/api/x.png"
    );
    expect(firstImage('![](https://a.test/i.png "title")')).toBe(
      "https://a.test/i.png"
    );
    expect(firstImage("No image, [link](/a)")).toBeUndefined();
  });

  it("strips markdown symbols, images and links from an excerpt", () => {
    expect(
      excerpt("# Title\n\n**Bold** and [a link](/a) ![img](/i.png)\n- item")
    ).toBe("Title Bold and a link item");
    expect(excerpt("")).toBe("");
  });

  it("cuts an excerpt to the length", () => {
    expect(excerpt("abcdefghij", 4)).toBe("abcd…");
    expect(excerpt("abc", 4)).toBe("abc");
  });

  it("reads the image and the text of ProseMirror data", () => {
    const data = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Hello " },
            { type: "text", text: "world" },
          ],
        },
        {
          type: "paragraph",
          content: [{ type: "image", attrs: { src: "/i.png" } }],
        },
        { type: "paragraph", content: [{ type: "text", text: "Next" }] },
      ],
    };
    expect(firstImageOf(data)).toBe("/i.png");
    expect(excerptOf(data)).toBe("Hello world Next");
    expect(excerptOf(data, 5)).toBe("Hello…");
    expect(firstImageOf(undefined)).toBeUndefined();
    expect(excerptOf(undefined)).toBe("");
  });
});
