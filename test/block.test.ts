import { describe, expect, it } from "vitest";
import { blockAt, insertion, replaceBlock } from "../src/block";

const block = (b: string, p = "") => ["```wavedrom", ...b.split("\n"), "```"].map((s) => p + s).join("\n");

describe("replaceBlock", () => {
  it("replaces only the matching block", () => expect(replaceBlock(`a\n${block("one")}\n${block("two")}\nz`, "two", "new\nx")).toBe(`a\n${block("one")}\n${block("new\nx")}\nz`));
  it("keeps callout prefixes and CRLF", () => expect(replaceBlock("> [!note]\r\n> ```wavedrom\r\n> one\r\n> ```\r\n", "one", "n1\nn2")).toBe("> [!note]\r\n> ```wavedrom\r\n> n1\r\n> n2\r\n> ```\r\n"));
  it("uses the section to tell duplicates apart", () => {
    const note = `${block("one")}\n${block("one")}`;
    expect(() => replaceBlock(note, "one", "n")).toThrow(/identical/);
    expect(replaceBlock(note, "one", "n", { text: note, lineStart: 3, lineEnd: 5 })).toBe(`${block("one")}\n${block("n")}`);
  });
  it("does not trust line numbers from an embedded part of the note", () => {
    const note = `# A\n${block("one")}\n# B\n${block("one")}`;
    expect(() => replaceBlock(note, "one", "n", { text: `# B\n${block("one")}`, lineStart: 1, lineEnd: 3 })).toThrow(/identical/);
  });
  it("finds indented blocks whichever way their indentation was stripped", () => {
    const note = `- item\n\n${block("{\n  a\n}", "    ")}`;
    for (const seen of ["{\n  a\n}", "    {\n      a\n    }"]) expect(replaceBlock(note, seen, "x\ny")).toBe(`- item\n\n${block("x\ny", "    ")}`);
  });
  it("handles a block on the line of a list marker", () => expect(replaceBlock("- ```wavedrom\n  one\n  ```\n- b", "one", "n")).toBe("- ```wavedrom\n  n\n  ```\n- b"));
  it("ignores examples inside other code blocks", () => expect(replaceBlock(`~~~~md\n${block("one")}\n~~~~\n${block("one")}`, "one", "n")).toBe(`~~~~md\n${block("one")}\n~~~~\n${block("n")}`));
  it("ends an unclosed block with its callout", () => expect(replaceBlock("> ```wavedrom\n> one\nafter", "one", "n")).toBe("> ```wavedrom\n> n\nafter"));
  it("refuses a block which has changed", () => expect(() => replaceBlock(block("edited"), "one", "n")).toThrow(/changed/));
});

describe("insertion", () => {
  const put = (note: string, line: number) => { const at = insertion(note, line, "x"), l = note.split("\n"); l[at.line] += at.text; return l.join("\n"); };
  it("puts a new block on lines of its own", () => expect(put("a\nb", 0)).toBe("a\n\n```wavedrom\nx\n```\n\nb"));
  it("stays in the callout", () => expect(put("> [!note]\n> a", 1)).toBe("> [!note]\n> a\n>\n> ```wavedrom\n> x\n> ```\n"));
  it("stays in the list item", () => expect(put("- a\n- b", 0)).toBe("- a\n\n  ```wavedrom\n  x\n  ```\n\n- b"));
  it("leaves properties and other code blocks whole", () => {
    expect(put("---\nt: 1\n---\na", 1)).toMatch(/^---\nt: 1\n---\n\n```wavedrom/);
    expect(put("```js\n1\n```\nz", 1)).toMatch(/^```js\n1\n```\n\n```wavedrom/);
  });
  it("can be found again", () => { const note = put("> [!note]\n> a", 1); expect(blockAt(note, 4)?.body).toBe("x"); expect(blockAt(note, 1)).toBeNull(); });
});
