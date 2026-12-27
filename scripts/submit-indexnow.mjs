import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDirectory = path.join(projectRoot, "public");
const expectedOrigin = "https://www.juvetechmedia.co.ke";
const endpoint = "https://api.indexnow.org/indexnow";

function getSiteUrl() {
  const seoSource = readFileSync(path.join(projectRoot, "src/lib/seo.ts"), "utf8");
  const match = seoSource.match(/export const SITE_URL\s*=\s*(["'])([^"']+)\1\s*;/);
  if (!match) throw new Error("Could not read SITE_URL from src/lib/seo.ts.");

  const siteUrl = new URL(match[2]);
  if (siteUrl.origin !== expectedOrigin || siteUrl.pathname !== "/") {
    throw new Error(`SITE_URL must use the canonical origin ${expectedOrigin}.`);
  }

  return siteUrl;
}

function readSitemap(siteUrl) {
  const xml = readFileSync(path.join(publicDirectory, "sitemap.xml"), "utf8");
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url);
  if (urls.length === 0 || urls.some((url) => typeof url !== "string")) {
    throw new Error("The sitemap is empty or contains an invalid URL.");
  }

  for (const value of urls) {
    const url = new URL(value);
    if (url.origin !== siteUrl.origin || url.protocol !== "https:" || url.href !== value) {
      throw new Error(`Sitemap URL is not canonical for ${siteUrl.origin}: ${value}`);
    }
  }

  if (new Set(urls).size !== urls.length) {
    throw new Error("The sitemap contains duplicate URLs.");
  }

  return urls;
}

function readIndexNowKey() {
  const keyFiles = readdirSync(publicDirectory).filter((name) => /^[a-f0-9]{64}\.txt$/.test(name));
  if (keyFiles.length !== 1) {
    throw new Error("Expected exactly one 64-character IndexNow key file in public/.");
  }

  const key = keyFiles[0].slice(0, -4);
  const contents = readFileSync(path.join(publicDirectory, keyFiles[0]), "utf8").trim();
  if (contents !== key) {
    throw new Error("The IndexNow verification file must contain its filename key.");
  }

  return key;
}

function canonicalizeSelectedUrls(inputs, sitemapUrls, siteUrl) {
  const sitemapSet = new Set(sitemapUrls);
  const selected = new Set();

  for (const input of inputs) {
    let url;
    try {
      url = new URL(input, siteUrl);
    } catch {
      throw new Error(`Invalid URL: ${input}`);
    }

    if (
      url.protocol !== "https:" ||
      url.origin !== siteUrl.origin ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      throw new Error(`Only canonical HTTPS URLs on ${siteUrl.host} may be submitted: ${input}`);
    }

    if (!sitemapSet.has(url.href)) {
      throw new Error(`URL is not present in the current public sitemap: ${url.href}`);
    }

    selected.add(url.href);
  }

  if (selected.size > 10_000) {
    throw new Error("IndexNow accepts at most 10,000 URLs in one request.");
  }

  return [...selected];
}

function getChangedPagePaths(changedFiles, sitemapUrls, siteUrl) {
  const sitemapPaths = new Set(sitemapUrls.map((url) => new URL(url).pathname));
  const selectedPaths = new Set();
  const staticRoutes = new Map([
    ["src/routes/index.tsx", "/"],
    ["src/routes/about.tsx", "/about"],
    ["src/routes/blog.tsx", "/blog"],
    ["src/routes/contact.tsx", "/contact"],
    ["src/routes/portfolio.tsx", "/portfolio"],
    ["src/routes/services.tsx", "/services"],
    ["src/routes/team.tsx", "/team"],
    ["src/components/site/HomeCTA.tsx", "/"],
    ["src/assets/hero-dashboard.jpg", "/"],
  ]);

  const addPath = (routePath) => {
    if (sitemapPaths.has(routePath)) selectedPaths.add(routePath);
  };

  for (const file of changedFiles) {
    const normalizedFile = file.replaceAll("\\", "/");
    const staticRoute = staticRoutes.get(normalizedFile);
    if (staticRoute) addPath(staticRoute);

    if (
      normalizedFile === "src/lib/blog-posts.ts" ||
      normalizedFile === "src/routes/blog/$slug.tsx"
    ) {
      for (const routePath of sitemapPaths) {
        if (routePath === "/blog" || routePath.startsWith("/blog/")) addPath(routePath);
      }
    }

    if (
      normalizedFile === "src/lib/services.ts" ||
      normalizedFile === "src/routes/services.$serviceId.tsx"
    ) {
      for (const routePath of sitemapPaths) {
        if (routePath === "/services" || routePath.startsWith("/services/")) addPath(routePath);
      }
    }
  }

  return [...selectedPaths].map((routePath) => new URL(routePath, siteUrl).href);
}

function getChangedFiles() {
  try {
    return execFileSync("git", ["diff", "--name-only", "HEAD^", "HEAD"], {
      cwd: projectRoot,
      encoding: "utf8",
    })
      .split(/\r?\n/)
      .filter(Boolean);
  } catch (error) {
    throw new Error("Could not determine changed files between HEAD^ and HEAD.", { cause: error });
  }
}

function parseArguments(args) {
  const dryRun = args.includes("--dry-run");
  const remaining = args.filter((arg) => arg !== "--dry-run");
  const changed = remaining[0] === "--changed";

  if (changed && remaining.length !== 1) {
    throw new Error("--changed cannot be combined with manually selected URLs.");
  }
  if (!changed && (remaining.length === 0 || remaining.some((arg) => arg.startsWith("--")))) {
    throw new Error(
      "Usage: npm run indexnow -- [--dry-run] <canonical URL or path>... | [--dry-run] --changed",
    );
  }

  return { changed, dryRun, inputs: changed ? [] : remaining };
}

async function main() {
  const { changed, dryRun, inputs } = parseArguments(process.argv.slice(2));
  const siteUrl = getSiteUrl();
  const sitemapUrls = readSitemap(siteUrl);
  const selectedInputs = changed
    ? getChangedPagePaths(getChangedFiles(), sitemapUrls, siteUrl)
    : inputs;
  const urls = canonicalizeSelectedUrls(selectedInputs, sitemapUrls, siteUrl);

  if (urls.length === 0) {
    console.log("No changed public routes found; skipping IndexNow submission.");
    return;
  }

  const key = readIndexNowKey();
  const payload = {
    host: siteUrl.host,
    key,
    keyLocation: new URL(`${key}.txt`, siteUrl).href,
    urlList: urls,
  };

  if (dryRun) {
    console.log(
      JSON.stringify(
        {
          endpoint,
          method: "POST",
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body: payload,
        },
        null,
        2,
      ),
    );
    return;
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });
  const responseBody = (await response.text()).trim();

  if (!response.ok) {
    throw new Error(
      `IndexNow returned HTTP ${response.status}${responseBody ? `: ${responseBody}` : ""}`,
    );
  }

  const result =
    response.status === 202 ? "accepted; key validation may still be pending" : "submitted";
  console.log(`IndexNow ${result}: HTTP ${response.status} for ${urls.length} URL(s).`);
  if (responseBody) console.log(responseBody);
}

main().catch((error) => {
  console.error("IndexNow submission failed:", error);
  process.exitCode = 1;
});
