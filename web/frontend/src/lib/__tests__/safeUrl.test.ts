import { describe, expect, it } from "vitest";
import { safeHttpUrl } from "@/lib/safeUrl";

describe("safeHttpUrl", () => {
  it("allows valid http and https URLs", () => {
    expect(safeHttpUrl("https://doi.org/10.1038/nature14539")).toBe("https://doi.org/10.1038/nature14539");
    expect(safeHttpUrl("http://arxiv.org/abs/1706.03762")).toBe("http://arxiv.org/abs/1706.03762");
  });

  it("blocks javascript, data, vbscript, file, and empty values", () => {
    expect(safeHttpUrl("javascript:alert(1)")).toBeUndefined();
    expect(safeHttpUrl("JAVASCRIPT:alert(1)")).toBeUndefined();
    expect(safeHttpUrl("data:text/html,<script>alert(1)</script>")).toBeUndefined();
    expect(safeHttpUrl("vbscript:msgbox(1)")).toBeUndefined();
    expect(safeHttpUrl("file:///etc/passwd")).toBeUndefined();
    expect(safeHttpUrl("")).toBeUndefined();
    expect(safeHttpUrl(null)).toBeUndefined();
    expect(safeHttpUrl("/relative/path")).toBeUndefined();
  });
});
