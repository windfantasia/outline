import { filterQueryString, filterRequestLine, sanitize } from "./sanitize";

describe("sanitize", () => {
  it("should return primitives unchanged", () => {
    expect(sanitize("text")).toEqual("text");
    expect(sanitize(42)).toEqual(42);
    expect(sanitize(true)).toEqual(true);
    expect(sanitize(null)).toEqual(null);
    expect(sanitize(undefined)).toEqual(undefined);
  });

  it("should filter sensitive fields", () => {
    expect(
      sanitize({
        id: "123",
        accessToken: "a",
        refreshToken: "b",
        token: "c",
        password: "d",
        content: "e",
        verificationCode: "f",
        deleteConfirmationCode: "g",
      })
    ).toEqual({
      id: "123",
      accessToken: "[Filtered]",
      refreshToken: "[Filtered]",
      token: "[Filtered]",
      password: "[Filtered]",
      content: "[Filtered]",
      verificationCode: "[Filtered]",
      deleteConfirmationCode: "[Filtered]",
    });
  });

  it("should filter additional sensitive fields", () => {
    expect(sanitize({ apiKey: "a", secret: "b", authorization: "c" })).toEqual({
      apiKey: "[Filtered]",
      secret: "[Filtered]",
      authorization: "[Filtered]",
    });
  });

  it("should match sensitive fields regardless of case and separators", () => {
    expect(
      sanitize({
        access_token: "a",
        "refresh-token": "b",
        AccessToken: "c",
        API_KEY: "d",
        Authorization: "e",
        PASSWORD: "f",
      })
    ).toEqual({
      access_token: "[Filtered]",
      "refresh-token": "[Filtered]",
      AccessToken: "[Filtered]",
      API_KEY: "[Filtered]",
      Authorization: "[Filtered]",
      PASSWORD: "[Filtered]",
    });
  });

  it("should not filter fields that only contain a sensitive name", () => {
    expect(sanitize({ tokenId: "a", contentType: "b", apiKeyId: "c" })).toEqual(
      { tokenId: "a", contentType: "b", apiKeyId: "c" }
    );
  });

  it("should filter sensitive fields that have object values", () => {
    expect(sanitize({ content: { type: "doc" } })).toEqual({
      content: "[Filtered]",
    });
  });

  it("should filter sensitive fields in nested objects", () => {
    expect(
      sanitize({ props: { to: "user@example.com", token: "secret" } })
    ).toEqual({ props: { to: "user@example.com", token: "[Filtered]" } });
  });

  it("should filter sensitive fields in arrays", () => {
    expect(sanitize([{ token: "a" }, { id: "1" }])).toEqual([
      { token: "[Filtered]" },
      { id: "1" },
    ]);
    expect(sanitize({ items: [{ password: "a" }] })).toEqual({
      items: [{ password: "[Filtered]" }],
    });
  });

  it("should not mutate the input", () => {
    const input = { token: "a", nested: { password: "b" } };
    sanitize(input);
    expect(input).toEqual({ token: "a", nested: { password: "b" } });
  });

  it("should convert errors to plain objects", () => {
    const error = new Error("Failed");
    expect(sanitize(error)).toEqual({
      name: "Error",
      message: "Failed",
      stack: error.stack,
    });
  });

  it("should convert nested errors to plain objects", () => {
    const error = new Error("Failed");
    expect(sanitize({ error })).toEqual({
      error: { name: "Error", message: "Failed", stack: error.stack },
    });
  });

  it("should keep dates", () => {
    const date = new Date("2026-01-01T00:00:00.000Z");
    expect(JSON.stringify(sanitize({ date }))).toEqual(
      JSON.stringify({ date })
    );
  });

  it("should keep URLs", () => {
    expect(sanitize({ url: new URL("https://example.com/path") })).toEqual({
      url: "https://example.com/path",
    });
  });

  it("should filter sensitive fields in serialized values", () => {
    const model = {
      toJSON: () => ({ id: "1", accessToken: "secret" }),
    };
    expect(sanitize({ model })).toEqual({
      model: { id: "1", accessToken: "[Filtered]" },
    });
  });

  it("should filter sensitive fields when toJSON returns the same value", () => {
    const model = {
      id: "1",
      token: "secret",
      toJSON() {
        return this;
      },
    };
    expect(JSON.stringify(sanitize({ model }))).toEqual(
      JSON.stringify({ model: { id: "1", token: "[Filtered]" } })
    );
  });

  it("should not call toJSON on its own result", () => {
    const model = {
      id: "1",
      token: "secret",
      toJSON() {
        return { ...this };
      },
    };
    expect(JSON.stringify(sanitize({ model }))).toEqual(
      JSON.stringify({ model: { id: "1", token: "[Filtered]" } })
    );
  });

  it("should keep values at the maximum depth", () => {
    expect(sanitize({ a: { b: { c: { d: "value" } } } })).toEqual({
      a: { b: { c: { d: "value" } } },
    });
  });

  it("should truncate objects deeper than the maximum depth", () => {
    expect(sanitize({ a: { b: { c: { d: { e: "value" } } } } })).toEqual({
      a: { b: { c: { d: "[…]" } } },
    });
  });

  it("should not recurse forever on circular references", () => {
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    const input: Record<string, any> = { id: "1" };
    input.self = input;
    expect(() => JSON.stringify(sanitize(input))).not.toThrow();
  });

  it("should filter sensitive query parameters in URLs within strings", () => {
    expect(
      sanitize({
        error:
          "request to https://iframe.ly/api/iframely?url=https%3A%2F%2Fexample.com&api_key=secret failed",
      })
    ).toEqual({
      error:
        "request to https://iframe.ly/api/iframely?url=https%3A%2F%2Fexample.com&api_key=%5BFiltered%5D failed",
    });
  });

  it("should filter sensitive query parameters in error messages", () => {
    const result = sanitize(
      new Error("request to https://example.com/?token=secret failed")
    ) as unknown as Error;
    expect(result.message).toEqual(
      "request to https://example.com/?token=%5BFiltered%5D failed"
    );
    expect(result.stack).not.toContain("secret");
  });

  it("should not change URLs without sensitive query parameters", () => {
    const text = "see https://example.com/page?id=1&q=test";
    expect(sanitize(text)).toEqual(text);
  });

  it("should filter the token of a calendar feed address", () => {
    expect(filterQueryString("token=secret&x=1")).toEqual(
      "token=%5BFiltered%5D&x=1"
    );
    const result = sanitize({
      url: "https://example.com/api/databaseCalendarFeeds.ics?token=secret",
    });
    expect(JSON.stringify(result)).not.toContain("secret");
  });
});

describe("filterRequestLine", () => {
  const gray = (text: string) => `\u001b[90m${text}\u001b[39m`;
  const bold = (text: string) => `\u001b[1m${text}\u001b[22m`;

  it("should filter the token in a colored request line", () => {
    const line = `  ${gray("<--")} ${bold("GET")} ${gray(
      "/api/databaseCalendarFeeds.ics?token=secret&q=a%20b+c"
    )}`;
    const result = filterRequestLine(line);

    expect(result).not.toContain("secret");
    expect(result).toEqual(
      `  ${gray("<--")} ${bold("GET")} ${gray(
        "/api/databaseCalendarFeeds.ics?token=%5BFiltered%5D&q=a%20b+c"
      )}`
    );
  });

  it("should filter the token in a colored response line", () => {
    const line = `  \u001b[32m-->\u001b[39m ${bold("GET")} ${gray(
      "/api/databaseCalendarFeeds.ics?x=1&token=secret"
    )} \u001b[32m200\u001b[39m ${gray("12ms")} ${gray("1.2kb")}`;
    const result = filterRequestLine(line);

    expect(result).not.toContain("secret");
    expect(result).toContain("?x=1&token=%5BFiltered%5D\u001b[39m");
    expect(result).toContain("\u001b[32m200\u001b[39m");
  });

  it("should filter an encoded parameter name", () => {
    expect(filterRequestLine("GET /api/x?%74oken=secret")).toEqual(
      "GET /api/x?%74oken=%5BFiltered%5D"
    );
  });

  it("should keep lines without sensitive parameters", () => {
    const withoutQuery = `  ${gray("<--")} ${bold("POST")} ${gray("/api/documents.info")}`;
    const withQuery = "  <-- GET /api/shares.sitemap?id=abc&q=a%2Fb";

    expect(filterRequestLine(withoutQuery)).toEqual(withoutQuery);
    expect(filterRequestLine(withQuery)).toEqual(withQuery);
  });
});
