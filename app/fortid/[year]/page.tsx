import { cacheLife } from "next/cache";
import { notFound } from "next/navigation";
import {
  getSortedEvents,
  pastEventsLife,
} from "../../../sources/sourceUtils";
import { danishYearAndMonth } from "../../../utils";
import { PastYear, pastYears } from "../PastYear";

export async function generateStaticParams() {
  const events = await getSortedEvents({ cotemporality: "past" });
  return pastYears(events).map((year) => ({ year: String(year) }));
}

// The year EventList files events under: no past event is in a later one.
// Kept as long as the events, or the pages would be made again sooner, and
// the events are no newer: a new year's come in when this has caught up
async function thisYear() {
  "use cache";
  cacheLife(pastEventsLife);
  return danishYearAndMonth(new Date()).year;
}

// The oldest past event is a club's founding, in 1972
const firstYear = 1970;

export const instant = false;
export default async function FortidYear({
  params,
}: PageProps<"/fortid/[year]">) {
  const { year } = await params;
  // A year that can't have events is turned away before they're loaded: on a
  // server that hasn't loaded them yet, that's fetching every source again
  if (
    !/^\d{4}$/.test(year) ||
    Number(year) < firstYear ||
    Number(year) > (await thisYear())
  ) {
    notFound();
  }

  return <PastYear year={Number(year)} />;
}
