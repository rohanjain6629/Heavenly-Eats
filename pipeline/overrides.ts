// Manual website corrections, keyed by OSM "type/id". They win over both OSM and Overture.
// `website: null` removes a wrong link (the place is then treated as having no website).
// Add an entry only for a verified problem, with the reason and date.

export interface WebsiteOverride {
  website: string | null;
  reason: string;
  added: string; // YYYY-MM-DD
}

export const WEBSITE_OVERRIDES: Record<string, WebsiteOverride> = {
  "node/318886214": {
    website: null,
    reason: "Aki's Japanese Restaurant (2505 Hearst Ave, Berkeley): Overture lists akiphilly.com, a Philadelphia restaurant.",
    added: "2026-12-02",
  },
};

export function websiteOverride(osmType: string | null, osmId: number | null): WebsiteOverride | undefined {
  return osmType ? WEBSITE_OVERRIDES[`${osmType}/${osmId}`] : undefined;
}
