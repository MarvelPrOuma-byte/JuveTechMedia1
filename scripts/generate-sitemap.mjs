import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const rootDirectory = fileURLToPath(new URL("../", import.meta.url));

async function readSource(relativePath) {
  const filePath = path.join(rootDirectory, relativePath);
  const text = await readFile(filePath, "utf8");
  const sourceFile = ts.createSourceFile(
    filePath,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );

  if (sourceFile.parseDiagnostics.length > 0) {
    throw new Error(`Could not parse ${relativePath}`);
  }

  return sourceFile;
}

function findExport(sourceFile, name) {
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const declaration = statement.declarationList.declarations.find(
      (item) => ts.isIdentifier(item.name) && item.name.text === name,
    );
    if (declaration) return declaration.initializer;
  }

  throw new Error(`Could not find ${name} in ${sourceFile.fileName}`);
}

function unwrapExpression(expression) {
  let current = expression;
  while (
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isParenthesizedExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function readStringExport(sourceFile, name) {
  const expression = findExport(sourceFile, name);
  const initializer = expression && unwrapExpression(expression);
  if (!initializer || !ts.isStringLiteral(initializer)) {
    throw new Error(`Expected ${name} to be a string literal in ${sourceFile.fileName}`);
  }

  return initializer.text;
}

function readArrayStringProperty(sourceFile, arrayName, propertyName) {
  const expression = findExport(sourceFile, arrayName);
  const initializer = expression && unwrapExpression(expression);
  if (!initializer || !ts.isArrayLiteralExpression(initializer)) {
    throw new Error(`Expected ${arrayName} to be an array literal in ${sourceFile.fileName}`);
  }

  return initializer.elements.map((element) => {
    if (!ts.isObjectLiteralExpression(element)) {
      throw new Error(`Expected objects in ${arrayName} in ${sourceFile.fileName}`);
    }

    const property = element.properties.find(
      (item) =>
        ts.isPropertyAssignment(item) &&
        (ts.isIdentifier(item.name) || ts.isStringLiteral(item.name)) &&
        item.name.text === propertyName,
    );
    if (
      !property ||
      !ts.isPropertyAssignment(property) ||
      !ts.isStringLiteral(property.initializer)
    ) {
      throw new Error(
        `Expected ${propertyName} string literals in ${arrayName} in ${sourceFile.fileName}`,
      );
    }

    return property.initializer.text;
  });
}

const seoSource = await readSource("src/lib/seo.ts");
const blogSource = await readSource("src/lib/blog-posts.ts");
const servicesSource = await readSource("src/lib/services.ts");
const siteUrl = new URL(readStringExport(seoSource, "SITE_URL"));

if (siteUrl.protocol !== "https:" || siteUrl.pathname !== "/" || siteUrl.search || siteUrl.hash) {
  throw new Error("SITE_URL must be an HTTPS origin without a path, query, or fragment");
}

const staticPaths = ["/", "/about", "/blog", "/contact", "/portfolio", "/services", "/team"];
const blogSlugs = readArrayStringProperty(blogSource, "blogPosts", "slug");
const serviceIds = readArrayStringProperty(servicesSource, "serviceDetails", "id");
const dynamicSegments = [...blogSlugs, ...serviceIds];

if (dynamicSegments.some((segment) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(segment))) {
  throw new Error("Blog slugs and service IDs must be URL-safe lowercase path segments");
}

const paths = [
  ...staticPaths,
  ...blogSlugs.map((slug) => `/blog/${slug}`),
  ...serviceIds.map((id) => `/services/${id}`),
].sort();
const urls = paths.map((routePath) => new URL(routePath, siteUrl).toString());

if (new Set(urls).size !== urls.length) {
  throw new Error("Duplicate URLs found while generating the sitemap");
}

const sitemap = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...urls.map((url) => `  <url><loc>${url}</loc></url>`),
  "</urlset>",
  "",
].join("\n");

await writeFile(path.join(rootDirectory, "public/sitemap.xml"), sitemap);
console.log(`Generated sitemap.xml with ${urls.length} URLs from public routes and content.`);
