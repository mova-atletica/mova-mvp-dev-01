import type { Metadata } from "next";
import IOSDesignSystemClient, { type IOSSectionId } from "./IOSDesignSystemClient";

export const metadata: Metadata = {
  title: "iOS Design System — Mova Atlética",
  description:
    "The iOS design system for Mova Atlética: motion signatures, components, charts, and the pages of the production iPhone app.",
  robots: { index: true, follow: true },
};

type SearchParams = {
  embed?: string | string[];
  tab?: string | string[];
  section?: string | string[];
};

function firstParam(raw: string | string[] | undefined): string | undefined {
  if (Array.isArray(raw)) return raw[0];
  return raw;
}

function parseSection(raw: string | undefined): IOSSectionId | undefined {
  if (raw === "overview" || raw === "foundations" || raw === "components" || raw === "patterns") {
    return raw;
  }
  if (raw === "motion" || raw === "data" || raw === "dataviz") return "components";
  if (raw === "haptics") return "patterns";
  if (raw === "try") return "overview";
  return undefined;
}

export default async function IOSDesignSystemPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams> | SearchParams;
}) {
  const params = await Promise.resolve(searchParams);
  const embedValue = firstParam(params.embed);
  const embed = embedValue === "1" || embedValue === "true";
  const initialSection =
    parseSection(firstParam(params.tab)) ?? parseSection(firstParam(params.section));

  return <IOSDesignSystemClient embed={embed} initialSection={initialSection} />;
}
