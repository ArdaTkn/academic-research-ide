import { describe, expect, it } from "vitest";
import {
  buildBibliographyMarkdown,
  findCitationTrigger,
  insertCitationToken,
} from "@/features/draft-critic/citations";

describe("findCitationTrigger", () => {
  it("detects an empty trigger right after '@'", () => {
    const text = "Some text @";
    expect(findCitationTrigger(text, text.length)).toEqual({ start: 10, query: "" });
  });

  it("detects a partial query", () => {
    const text = "As shown @smit";
    expect(findCitationTrigger(text, text.length)).toEqual({ start: 9, query: "smit" });
  });

  it("supports triggers at the very start and after '('", () => {
    expect(findCitationTrigger("@lo", 3)).toEqual({ start: 0, query: "lo" });
    expect(findCitationTrigger("abc (@do", 8)).toEqual({ start: 5, query: "do" });
  });

  it("returns null for emails and closed tokens", () => {
    const email = "mail me at user@example.com";
    expect(findCitationTrigger(email, email.length)).toBeNull();
    const closed = "cited [@smith2020] already";
    expect(findCitationTrigger(closed, closed.length)).toBeNull();
  });

  it("returns null when cursor is far from the token", () => {
    const text = "@smith extra words";
    expect(findCitationTrigger(text, text.length)).toBeNull();
  });
});

describe("insertCitationToken", () => {
  it("replaces the trigger with a [@key] token and moves the cursor", () => {
    const text = "See @smit for details.";
    const trigger = findCitationTrigger(text, 9)!;
    const result = insertCitationToken(text, trigger, "smith2020");
    expect(result.text).toBe("See [@smith2020] for details.");
    expect(result.cursor).toBe("See [@smith2020]".length);
  });
});

describe("buildBibliographyMarkdown", () => {
  it("renders heading and bullet entries", () => {
    const block = buildBibliographyMarkdown("References", ["A (2020). X.", "B (2021). Y."]);
    expect(block).toContain("References");
    expect(block).toContain("- A (2020). X.");
    expect(block).toContain("- B (2021). Y.");
  });
});
