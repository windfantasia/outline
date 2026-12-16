import { findNodes, parser, serializer } from "../../test/editor";

const url =
  "https://app.outline.dev/doc/tasks-4qKaY2jQxk?view=4f8d7a0e-7c1a-4f0b-9a55-0f6a3c1d2e3f";

it("reads a paragraph that only links to a database view as an embed", () => {
  const ast = parser.parse(`Before\n\n[${url}](${url})\n\nAfter`);
  const embeds = findNodes(ast?.toJSON(), "embed");

  expect(embeds).toHaveLength(1);
  expect(embeds[0].attrs?.href).toBe(url);
  expect(findNodes(ast?.toJSON(), "paragraph")).toHaveLength(2);
});

it("reads the address alone on a line as an embed", () => {
  const ast = parser.parse(`Before\n\n${url}\n`);

  expect(findNodes(ast?.toJSON(), "embed")).toHaveLength(1);
});

it("keeps the embed when written to markdown and read back", () => {
  const first = parser.parse(`[${url}](${url})`);
  const markdown = serializer.serialize(first);
  const second = parser.parse(markdown);
  const embeds = findNodes(second?.toJSON(), "embed");

  expect(embeds).toHaveLength(1);
  expect(embeds[0].attrs?.href).toBe(url);
});

it("leaves a link with other text as a link", () => {
  const ast = parser.parse(`[Tasks](${url})`);

  expect(findNodes(ast?.toJSON(), "embed")).toHaveLength(0);
});

it("leaves a link inside a sentence as a link", () => {
  const ast = parser.parse(`See [${url}](${url}) for the board.`);

  expect(findNodes(ast?.toJSON(), "embed")).toHaveLength(0);
});

it("leaves a link in a list as a link", () => {
  const ast = parser.parse(`- [${url}](${url})`);

  expect(findNodes(ast?.toJSON(), "embed")).toHaveLength(0);
});

it("leaves links to other pages as links", () => {
  const other = "https://app.outline.dev/collection/tasks-4qKaY2jQxk";
  const ast = parser.parse(`[${other}](${other})`);

  expect(findNodes(ast?.toJSON(), "embed")).toHaveLength(0);
});

it("leaves a link to a document without a view as a link", () => {
  const other = "https://app.outline.dev/doc/tasks-4qKaY2jQxk";
  const ast = parser.parse(`[${other}](${other})`);

  expect(findNodes(ast?.toJSON(), "embed")).toHaveLength(0);
});

it("leaves a link to a document with a view that is not an id as a link", () => {
  const other = "https://app.outline.dev/doc/tasks-4qKaY2jQxk?view=table";
  const ast = parser.parse(`[${other}](${other})`);

  expect(findNodes(ast?.toJSON(), "embed")).toHaveLength(0);
});

it("reads a view address that has other query parameters as an embed", () => {
  const other = `${url}&q=a`;
  const ast = parser.parse(`[${other}](${other})`);

  expect(findNodes(ast?.toJSON(), "embed")).toHaveLength(1);
});

it("leaves the former address of a view as a link", () => {
  const old =
    "https://app.outline.dev/collection/tasks-4qKaY2jQxk/database?view=4f8d7a0e-7c1a-4f0b-9a55-0f6a3c1d2e3f";
  const ast = parser.parse(`[${old}](${old})`);

  expect(findNodes(ast?.toJSON(), "embed")).toHaveLength(0);
});

it("keeps an embedded document when written to markdown and read back", () => {
  const address = "https://app.outline.dev/doc/notes-4qKaY2jQxk";
  const embedded = `${address}?embed=1`;
  const first = parser.parse(`[${embedded}](${embedded})`);
  const second = parser.parse(serializer.serialize(first));
  const embeds = findNodes(second?.toJSON(), "embed");

  expect(embeds).toHaveLength(1);
  expect(embeds[0].attrs?.href).toBe(embedded);

  // A plain link to a document stays a link.
  const plain = parser.parse(`[${address}](${address})`);
  expect(findNodes(plain?.toJSON(), "embed")).toHaveLength(0);
});
