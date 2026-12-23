import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MarkdownPreview } from "@/features/draft-critic/MarkdownPreview";
import { splitMarkdownParagraphs } from "@/features/draft-critic/paragraphs";

describe("MarkdownPreview", () => {
  it("renders headings, bold/italic, lists, blockquotes, and clickable citation pills safely", () => {
    const md = [
      "## Literature Synthesis",
      "Strong **empirical** evidence shows *autonomy* helps [@lovelace2024].",
      "> Direct scholarly excerpt.",
      "- First finding\n- Second finding",
    ].join("\n\n");

    const paragraphs = splitMarkdownParagraphs(md);
    const onSelectParagraph = vi.fn();
    const onClickCitation = vi.fn();
    const citationLookup = new Map([
      [
        "lovelace2024",
        {
          paperId: "p-1",
          title: "Autonomy Study",
          inlineLabel: "(Lovelace, 2024)",
        },
      ],
    ]);

    render(
      <MarkdownPreview
        paragraphs={paragraphs}
        auditsByIndex={new Map()}
        activeParagraphIndex={0}
        onSelectParagraph={onSelectParagraph}
        citationLookup={citationLookup}
        onClickCitation={onClickCitation}
      />,
    );

    expect(screen.getByRole("heading", { level: 2, name: "Literature Synthesis" })).toBeInTheDocument();
    expect(screen.getByText("empirical").tagName).toBe("STRONG");
    expect(screen.getByText("autonomy").tagName).toBe("EM");
    expect(screen.getByText("Direct scholarly excerpt.")).toBeInTheDocument();
    expect(screen.getByText("First finding")).toBeInTheDocument();

    const citeBtn = screen.getByRole("button", { name: "(Lovelace, 2024)" });
    fireEvent.click(citeBtn);
    expect(onClickCitation).toHaveBeenCalledWith("p-1");
  });
});
