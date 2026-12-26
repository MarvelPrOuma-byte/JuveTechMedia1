import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { blogPosts } from "../lib/blog-posts";
import { SITE_URL } from "../lib/seo";
import { serviceDetails } from "../lib/services";

const sitemap = readFileSync("public/sitemap.xml", "utf8");
const locations = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)]
  .map(([, location]) => location)
  .filter((location): location is string => typeof location === "string");

describe("sitemap", () => {
  it("lists every static page and data-backed blog and service route exactly once", () => {
    const expectedPaths = [
      "/",
      "/about",
      "/blog",
      "/contact",
      "/portfolio",
      "/services",
      "/team",
      ...blogPosts.map((post) => `/blog/${post.slug}`),
      ...serviceDetails.map((service) => `/services/${service.id}`),
    ];
    const expectedLocations = expectedPaths
      .map((routePath) => new URL(routePath, SITE_URL).toString())
      .sort();

    expect(locations).toEqual(expectedLocations);
    expect(new Set(locations).size).toBe(locations.length);
    expect(
      locations.every((location) => {
        const url = new URL(location);
        return url.protocol === "https:" && url.hostname === new URL(SITE_URL).hostname;
      }),
    ).toBe(true);
  });
});
