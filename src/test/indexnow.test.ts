import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const scriptPath = "scripts/submit-indexnow.mjs";
const publicFiles = readdirSync("public");
const keyFile = publicFiles.find((file) => /^[a-f0-9]{64}\.txt$/.test(file));

describe("IndexNow submission", () => {
  it("builds the official POST payload for deduplicated canonical sitemap URLs", () => {
    const output = execFileSync(
      process.execPath,
      [scriptPath, "--dry-run", "/", "/about", "https://www.juvetechmedia.co.ke/about"],
      { encoding: "utf8" },
    );
    const preview = JSON.parse(output) as {
      endpoint: string;
      method: string;
      headers: Record<string, string>;
      body: { host: string; key: string; keyLocation: string; urlList: string[] };
    };

    expect(preview.endpoint).toBe("https://api.indexnow.org/indexnow");
    expect(preview.method).toBe("POST");
    expect(preview.headers["Content-Type"]).toBe("application/json; charset=utf-8");
    expect(preview.body.host).toBe("www.juvetechmedia.co.ke");
    expect(preview.body.key).toBe(keyFile?.slice(0, -4));
    expect(preview.body.keyLocation).toBe(`https://www.juvetechmedia.co.ke/${keyFile}`);
    expect(preview.body.urlList).toEqual([
      "https://www.juvetechmedia.co.ke/",
      "https://www.juvetechmedia.co.ke/about",
    ]);
  });

  it("rejects URLs outside the current canonical sitemap", () => {
    const result = spawnSync(process.execPath, [scriptPath, "--dry-run", "https://example.com/"], {
      encoding: "utf8",
    });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Only canonical HTTPS URLs");
  });

  it("keeps the IndexNow key file separate from Bing ownership verification", () => {
    expect(keyFile).toBeDefined();
    expect(readFileSync(`public/${keyFile}`, "utf8").trim()).toBe(keyFile?.slice(0, -4));
    expect(readFileSync("public/BingSiteAuth.xml", "utf8")).not.toContain(keyFile?.slice(0, -4));
  });
});
