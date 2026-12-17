import { emailWidthFor, toEmailHTML } from "./emailHTML";

describe("toEmailHTML", () => {
  it("should fit tables to the width of the email", async () => {
    const html = await toEmailHTML(
      `<div id="content"><table style="width: 900px;"><colgroup><col style="width: 225px;"><col style="width: 675px;"></colgroup><tbody><tr><td style="min-width: 225px;">A</td><td style="min-width: 675px;">B</td></tr></tbody></table></div>`
    );

    expect(html).not.toContain("900px");
    expect(html).not.toContain("min-width");
    expect(html).toContain(`width="100%"`);
    expect(html).toContain(`width="25%"`);
    expect(html).toContain(`width="75%"`);
  });

  it("should write colors without variables or transparency", async () => {
    const html = await toEmailHTML(
      `<div id="content"><p><mark style="background-color: var(--highlight-red, #FED6D2)">a</mark><mark style="background-color: rgba(0, 0, 0, 0.5)">b</mark></p><table><tbody><tr><td style="--cell-bg-color: var(--x, #E3F0FE); --cell-text-color: initial;">c</td></tr></tbody></table></div>`
    );

    expect(html).toContain("background-color:#fed6d2");
    expect(html).toContain("background-color:#808080");
    expect(html).toContain("background-color:#e3f0fe");
    expect(html).not.toContain("var(");
    expect(html).not.toContain("rgba(");
  });

  it("should replace checkboxes with symbols", async () => {
    const html = await toEmailHTML(
      `<div id="content"><ul class="checkbox_list"><li data-type="checkbox_item"><span role="checkbox" aria-checked="true"><svg></svg></span><div><p>Done</p></div></li><li data-type="checkbox_item"><span role="checkbox" aria-checked="false"><svg></svg></span><div><p>Todo</p></div></li></ul></div>`
    );

    expect(html).toContain("☑ Done");
    expect(html).toContain("☐ Todo");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("<li");
  });

  it("should keep the lines and indentation of code", async () => {
    const html = await toEmailHTML(
      `<div id="content"><div class="code-block"><pre><code>a\n    b</code></pre></div></div>`
    );

    expect(html).toContain("a<br>&nbsp; &nbsp; b");
  });

  it("should scale down images that are too wide", async () => {
    const html = await toEmailHTML(
      `<div id="content"><img src="a.png" width="2000" height="1000"><img src="b.png" width="100" height="50"></div>`
    );

    expect(html).toContain(`width="516"`);
    expect(html).not.toContain(`height="1000"`);
    expect(html).toContain(`height="50"`);
  });

  it("should mark what was inserted and deleted", async () => {
    const html = await toEmailHTML(
      `<div id="content"><p><span class="diff-deletion">old</span><span class="diff-insertion">new</span></p></div>`
    );

    expect(html).toMatch(/line-through">old/);
    expect(html).toMatch(/background-color:#D9ECDD">new/);
  });
});

describe("emailWidthFor", () => {
  it("should be wider only for the tables of a document", () => {
    expect(emailWidthFor("<table><tr></tr></table>")).toBeGreaterThan(
      emailWidthFor(`<table role="presentation"></table>`)
    );
    expect(emailWidthFor(undefined)).toEqual(emailWidthFor("<p>a</p>"));
  });
});
