import { CSVHelper, decodeCsv, escapeFormula, parseCsv, toCsv } from "./csv";

describe("CSVHelper", () => {
  describe("sanitizeValue", () => {
    it("should leave a value unchanged", () => {
      const value = "Hello, World!";
      const sanitizedValue = CSVHelper.sanitizeValue(value);
      expect(sanitizedValue).toBe(value);
    });

    it("should escape formula trigger character", () => {
      expect(CSVHelper.sanitizeValue("@1x2")).toBe(`'@1x2`);
      expect(CSVHelper.sanitizeValue("=1x2")).toBe(`'=1x2`);
      expect(CSVHelper.sanitizeValue("＝1x2")).toBe(`'＝1x2`);
      expect(CSVHelper.sanitizeValue("≠1x2")).toBe(`'≠1x2`);
      expect(CSVHelper.sanitizeValue("+1x2")).toBe(`'+1x2`);
      expect(CSVHelper.sanitizeValue("∑1x2")).toBe(`'∑1x2`);
    });

    it("should escape a formula trigger behind removed characters", () => {
      expect(CSVHelper.sanitizeValue("\u200B=1x2")).toBe(`'=1x2`);
      expect(CSVHelper.sanitizeValue("\u0001=1x2")).toBe(`'=1x2`);
      expect(CSVHelper.sanitizeValue("\u202E\uFEFF@1x2")).toBe(`'@1x2`);
    });

    it("should remove control characters", () => {
      expect(CSVHelper.sanitizeValue("\u00011x2")).toBe(`1x2`);
    });

    it("should remove zero-width characters", () => {
      expect(CSVHelper.sanitizeValue("\u200B1x2")).toBe(`1x2`);
    });

    it("should remove whitespace characters", () => {
      expect(CSVHelper.sanitizeValue("\u200B1x2")).toBe(`1x2`);
    });
  });

  describe("escapeCSVField", () => {
    it("should escape fields with commas", () => {
      expect(CSVHelper.escapeCSVField("Doe, John")).toBe('"Doe, John"');
    });

    it("should escape fields with quotes", () => {
      expect(CSVHelper.escapeCSVField('John "Johnny" Doe')).toBe(
        '"John ""Johnny"" Doe"'
      );
    });

    it("should escape fields with newlines", () => {
      expect(CSVHelper.escapeCSVField("John\nDoe")).toBe('"John\nDoe"');
    });

    it("should escape fields with carriage returns", () => {
      expect(CSVHelper.escapeCSVField("John\rDoe")).toBe('"John\rDoe"');
    });

    it("should handle null values", () => {
      expect(CSVHelper.escapeCSVField(null)).toBe("");
    });

    it("should handle undefined values", () => {
      expect(CSVHelper.escapeCSVField(undefined)).toBe("");
    });

    it("should handle empty strings", () => {
      expect(CSVHelper.escapeCSVField("")).toBe("");
    });

    it("should leave simple values unchanged", () => {
      expect(CSVHelper.escapeCSVField("John")).toBe("John");
    });
  });

  describe("convertToCSV", () => {
    it("should convert simple data to CSV", () => {
      const data = [
        { id: "1", name: "John Doe", email: "john@example.com" },
        { id: "2", name: "Jane Smith", email: "jane@example.com" },
      ];
      const headers: (keyof (typeof data)[0])[] = ["id", "name", "email"];
      const result = CSVHelper.convertToCSV(data, headers);

      expect(result).toBe(
        "id,name,email\n1,John Doe,john@example.com\n2,Jane Smith,jane@example.com"
      );
    });

    it("should escape fields with commas", () => {
      const data = [{ id: "1", name: "Doe, John", email: "john@example.com" }];
      const headers: (keyof (typeof data)[0])[] = ["id", "name", "email"];
      const result = CSVHelper.convertToCSV(data, headers);

      expect(result).toBe('id,name,email\n1,"Doe, John",john@example.com');
    });

    it("should escape fields with quotes", () => {
      const data = [
        { id: "1", name: 'John "Johnny" Doe', email: "john@example.com" },
      ];
      const headers: (keyof (typeof data)[0])[] = ["id", "name", "email"];
      const result = CSVHelper.convertToCSV(data, headers);

      expect(result).toBe(
        'id,name,email\n1,"John ""Johnny"" Doe",john@example.com'
      );
    });

    it("should escape fields with newlines", () => {
      const data = [{ id: "1", name: "John\nDoe", email: "john@example.com" }];
      const headers: (keyof (typeof data)[0])[] = ["id", "name", "email"];
      const result = CSVHelper.convertToCSV(data, headers);

      expect(result).toBe('id,name,email\n1,"John\nDoe",john@example.com');
    });

    it("should handle empty values", () => {
      const data = [{ id: "1", name: "", email: null as unknown as string }];
      const headers: (keyof (typeof data)[0])[] = ["id", "name", "email"];
      const result = CSVHelper.convertToCSV(data, headers);

      expect(result).toBe("id,name,email\n1,,");
    });

    it("should handle undefined values", () => {
      const data = [
        {
          id: "1",
          name: undefined as unknown as string,
          email: "john@example.com",
        },
      ];
      const headers: (keyof (typeof data)[0])[] = ["id", "name", "email"];
      const result = CSVHelper.convertToCSV(data, headers);

      expect(result).toBe("id,name,email\n1,,john@example.com");
    });

    it("should handle empty data array", () => {
      const data: { id: string; name: string }[] = [];
      const headers: (keyof (typeof data)[0])[] = ["id", "name"];
      const result = CSVHelper.convertToCSV(data, headers);

      expect(result).toBe("id,name\n");
    });

    it("should handle different data types", () => {
      const data = [{ id: 1, active: true, date: new Date("2024-01-01") }];
      const headers: (keyof (typeof data)[0])[] = ["id", "active", "date"];
      const result = CSVHelper.convertToCSV(data, headers);

      // Should convert all types to strings
      expect(result).toContain("1");
      expect(result).toContain("true");
      expect(result).toContain("2024");
    });

    it("should sanitize formula trigger characters", () => {
      const data = [{ id: "1", name: "=John", email: "+john@example.com" }];
      const headers: (keyof (typeof data)[0])[] = ["id", "name", "email"];
      const result = CSVHelper.convertToCSV(data, headers);

      expect(result).toBe("id,name,email\n1,'=John,'+john@example.com");
    });
  });
});

describe("parseCsv", () => {
  it("should parse rows separated by LF or CRLF", () => {
    expect(parseCsv("a,b\n1,2\r\n3,4")).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
    ]);
  });

  it("should parse quoted fields", () => {
    expect(parseCsv('a,b\n"x, y","line 1\nline 2"\n"say ""hi""",z')).toEqual([
      ["a", "b"],
      ["x, y", "line 1\nline 2"],
      ['say "hi"', "z"],
    ]);
  });

  it("should remove a leading byte order mark", () => {
    expect(parseCsv("\uFEFFName,Age\nAnn,3")).toEqual([
      ["Name", "Age"],
      ["Ann", "3"],
    ]);
  });

  it("should detect semicolon and tab delimiters", () => {
    expect(parseCsv("a;b;c\n1;2,5;3")).toEqual([
      ["a", "b", "c"],
      ["1", "2,5", "3"],
    ]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("should ignore delimiters inside quotes when detecting", () => {
    expect(parseCsv('"a;b;c",d\n1,2')).toEqual([
      ["a;b;c", "d"],
      ["1", "2"],
    ]);
  });

  it("should keep empty fields and skip blank lines", () => {
    expect(parseCsv("a,b,c\n,,\n\n1,,3\n")).toEqual([
      ["a", "b", "c"],
      ["", "", ""],
      ["1", "", "3"],
    ]);
  });

  it("should return no rows for empty text", () => {
    expect(parseCsv("")).toEqual([]);
  });
});

describe("toCsv", () => {
  it("should start with a byte order mark and end lines with CRLF", () => {
    expect(
      toCsv([
        ["a", "b"],
        ["1", "2"],
      ])
    ).toBe("\uFEFFa,b\r\n1,2\r\n");
  });

  it("should quote only the fields that need it", () => {
    expect(toCsv([["x, y", 'say "hi"', "line 1\nline 2", "plain"]])).toBe(
      '\uFEFF"x, y","say ""hi""","line 1\nline 2",plain\r\n'
    );
  });

  it("should round trip through parseCsv", () => {
    const rows = [
      ["Name", "Notes"],
      ["A, B", 'a "quoted" word\nand a second line'],
      ["", "x"],
    ];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
});

describe("escapeFormula", () => {
  it("should prefix values that start a formula", () => {
    for (const text of ["=1+1", "+1", "-1", "@SUM(A1)", "\tx", "\rx"]) {
      expect(escapeFormula(text)).toBe(`'${text}`);
    }
  });

  it("should leave other values unchanged", () => {
    for (const text of ["", "hello", "a=b", "1-2"]) {
      expect(escapeFormula(text)).toBe(text);
    }
  });
});

describe("decodeCsv", () => {
  it("should read UTF-8 without the byte order mark", () => {
    const bytes = new TextEncoder().encode("\uFEFF이름,금액");
    expect(decodeCsv(bytes)).toBe("이름,금액");
  });

  it("should read a file written by Excel on a Korean system", () => {
    // "이름,한글" in code page 949.
    const bytes = new Uint8Array([
      0xc0, 0xcc, 0xb8, 0xa7, 0x2c, 0xc7, 0xd1, 0xb1, 0xdb,
    ]);
    expect(decodeCsv(bytes)).toBe("이름,한글");
  });
});
