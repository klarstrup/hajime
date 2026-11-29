import { eventsSources } from "@/sources/sources";
import { ignoredFederations } from "@/sources/sourceUtils";
import { dkuRanks, ranksByFederation } from "@/utils";
import HoldList from "../../../hold/HoldList";

export function generateStaticParams() {
  const federationSlugs = eventsSources
    .filter((source): source is typeof source & { federation: string[] } =>
      Boolean(
        "federation" in source &&
        Array.isArray(source.federation) &&
        source.federation.length,
      ),
    )
    .flatMap<string>((source) => source.federation)
    .filter((f) => !ignoredFederations.includes(f))
    .filter((s, i, l) => i === l.findIndex((t) => t === s));

  const rankSlugs = dkuRanks.map((rank) => rank.slug);

  return federationSlugs
    .filter((f) => f in ranksByFederation)
    .flatMap((federationSlug) =>
      rankSlugs.map((rankSlug) => ({ federationSlug, rankSlug })),
    );
}

export const instant = false;
export default async function TræningPage({
  params,
}: PageProps<"/[federationSlug]/hold/[rankSlug]">) {
  const queryRank = (await params).rankSlug;
  const myRank = dkuRanks.find((rank) => rank.slug === queryRank);
  const federationSlug = (await params).federationSlug;

  return <HoldList myRank={myRank} federationSlug={federationSlug} />;
}
