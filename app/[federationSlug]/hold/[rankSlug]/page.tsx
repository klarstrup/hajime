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

  return federationSlugs
    .filter((f) => f in ranksByFederation)
    .flatMap((federationSlug) =>
      ranksByFederation[federationSlug as keyof typeof ranksByFederation].map(
        (rank) => ({ federationSlug, rankSlug: rank.slug }),
      ),
    );
}

export const instant = false;
export default async function TræningPage({
  params,
}: PageProps<"/[federationSlug]/hold/[rankSlug]">) {
  const queryRank = (await params).rankSlug;
  const federationSlug = (await params).federationSlug;
  const ranks: readonly (typeof ranksByFederation)[keyof typeof ranksByFederation][number][] =
    federationSlug in ranksByFederation
      ? ranksByFederation[federationSlug as keyof typeof ranksByFederation]
      : dkuRanks;
  const myRank = ranks.find((rank) => rank.slug === queryRank);

  return <HoldList myRank={myRank} federationSlug={federationSlug} />;
}
