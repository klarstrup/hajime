import { eventsSources, ignoredFederations } from "../../sources/sources";
import { getSortedEvents } from "../../sources/sourceUtils";
import { EventList } from "../EventList";

export function generateStaticParams() {
  return eventsSources
    .filter((source): source is typeof source & { federation: string[] } =>
      Boolean(
        "federation" in source &&
        Array.isArray(source.federation) &&
        source.federation.length,
      ),
    )
    .flatMap((source) => ("federation" in source ? source.federation : []))
    .filter((f) => !ignoredFederations.includes(f))
    .filter((s, i, l) => i === l.findIndex((t) => t === s))
    .map((federationSlug) => ({ federationSlug }));
}

export const instant = false;
export default async function FederationEvents({
  params,
}: PageProps<"/[federationSlug]">) {
  const federationSlug = (await params).federationSlug;
  const events = await getSortedEvents({
    cotemporality: "future",
    federationSlug,
  });

  return (
    <EventList
      cotemporality="future"
      events={events}
      title="Karatetræf"
      federationSlug={federationSlug}
    />
  );
}
