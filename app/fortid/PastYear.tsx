import { notFound } from "next/navigation";
import { getSortedEvents } from "../../sources/sourceUtils";
import { danishYearAndMonth } from "../../utils";
import { EventList } from "../EventList";

type PastEvents = Awaited<ReturnType<typeof getSortedEvents>>;

// The same year EventList files an event under
const eventYear = (gEvents: PastEvents[number]) =>
  danishYearAndMonth(gEvents[0].start).year;

// Newest first
export function pastYears(events: PastEvents) {
  return [...new Set(events.map(eventYear))].sort((a, b) => b - a);
}

// One year of past events: all of them at once are several MB. Without a
// year, the newest one
export async function PastYear({ year }: { year?: number }) {
  const events = await getSortedEvents({ cotemporality: "past" });
  const years = pastYears(events);
  const shownYear = year ?? years[0];
  if (!years.includes(shownYear)) notFound();

  return (
    <EventList
      cotemporality="past"
      events={events.filter((gEvents) => eventYear(gEvents) === shownYear)}
      title="Karatetruf"
      years={years}
      year={shownYear}
    />
  );
}
