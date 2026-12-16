import {
  canFrameDocument,
  documentEmbedPath,
  isDocumentEmbedUrl,
  parseDocumentEmbedUrl,
  toDocumentEmbedUrl,
} from "./documentUrl";

const origin = "https://wiki.example.com";
const address = `${origin}/doc/notes-aB3dE5gH7j`;

describe("documentUrl", () => {
  it("marks the address of a document and drops the rest", () => {
    expect(toDocumentEmbedUrl(address)).toBe(`${address}?embed=1`);
    expect(toDocumentEmbedUrl(` ${address}?a=b#h-title\n`)).toBe(
      `${address}?embed=1`
    );
    expect(toDocumentEmbedUrl(`${address}?embed=1`)).toBe(`${address}?embed=1`);
  });

  it("keeps the address of a database view and of other pages", () => {
    const view = `${address}?view=0b5d1c6e-3f4a-4c2b-9d7e-1a2b3c4d5e6f`;
    expect(toDocumentEmbedUrl(view)).toBe(view);
    expect(toDocumentEmbedUrl("https://example.com/a")).toBe(
      "https://example.com/a"
    );
  });

  it("does not take a plain link for an embed", () => {
    expect(isDocumentEmbedUrl(address)).toBe(false);
    expect(isDocumentEmbedUrl(`${address}?embed=1`)).toBe(true);
    expect(isDocumentEmbedUrl(`${origin}/home?embed=1`)).toBe(false);
  });

  it("reads documents of the same site only", () => {
    expect(parseDocumentEmbedUrl(`${address}?embed=1`, origin)).toBe(
      "notes-aB3dE5gH7j"
    );
    expect(
      parseDocumentEmbedUrl("https://evil.example/doc/notes?embed=1", origin)
    ).toBeUndefined();
    expect(parseDocumentEmbedUrl(`${address}/edit`, origin)).toBeUndefined();
    expect(parseDocumentEmbedUrl("javascript:alert(1)", origin)).toBe(
      undefined
    );
  });

  it("builds the path of the page in the frame", () => {
    expect(documentEmbedPath("notes-aB3dE5gH7j")).toBe(
      "/embed/document/notes-aB3dE5gH7j"
    );
  });

  it("does not nest frames or frame on shared pages", () => {
    expect(canFrameDocument("/doc/notes-aB3dE5gH7j")).toBe(true);
    expect(canFrameDocument("/embed/document/notes-aB3dE5gH7j")).toBe(false);
    expect(canFrameDocument("/s/abc/doc/notes-aB3dE5gH7j")).toBe(false);
  });
});
