import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const robots = readFileSync("public/robots.txt", "utf8");

describe("robots.txt", () => {
  it("explicitly permits OAI-SearchBot and preserves wildcard crawl access", () => {
    expect(robots).toContain("User-agent: OAI-SearchBot\nAllow: /");
    expect(robots).toContain("User-agent: *\nAllow: /");
    expect(robots).toContain("Sitemap: https://www.juvetechmedia.co.ke/sitemap.xml");
  });
});
