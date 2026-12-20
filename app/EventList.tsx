import { SourcesList } from "@/sources/SourcesList";
import { getSortedEvents } from "@/sources/sourceUtils";
import Link from "next/link";
import { Fragment } from "react";
import { eventsSources, sourceCalendars } from "../sources/sources";
import { danishYearAndMonth } from "../utils";
import { groupLocations } from "../utils.server";

const timeZone = "Europe/Copenhagen";

// Made once: making a formatter costs more than rendering the event it formats
const localTimeFormat = new Intl.DateTimeFormat("da-DK", {
  timeZone,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
// A single day is written like a range of days: "6. nov. 2026", not
// "06.11.2026"
const dayFormat = new Intl.DateTimeFormat("da", {
  dateStyle: "medium",
  timeZone,
});
const timeFormat = new Intl.DateTimeFormat("da", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone,
});
const dayRangeFormat = new Intl.DateTimeFormat("da", {
  dateStyle: "medium",
  timeZone,
});
const timeRangeFormat = new Intl.DateTimeFormat("da", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone,
});

// A title without a detail after a dash, in brackets or after a colon, and not
// in capitals, to show for an event that several calendars list: "Seminar med
// Bob Nash, 7. dan" rather than "Bob Nash seminar Rødovre - fra 3. kyu", and
// "Shoshinsha Cup" rather than "Shoshin Cup(Kata) - Slagelse" or "COACH: 8.
// Shobu Ippon Tournament"
const isPlainTitle = (title: string) => {
  const withoutYear = title.replace(/\b(?:19|20)\d{2}\b/g, "").trim();
  return (
    !/\s[-–]\s|\(|:/.test(withoutYear) &&
    withoutYear !== withoutYear.toUpperCase()
  );
};
const withoutDetail = (title: string) =>
  title
    .replace(/\s[-–]\s.*$/, "")
    .replace(/\s*\(.*?\)/g, "")
    .trim() || title;

// A year at a title's start or end, which the page's year heading already
// shows: "Roskilde Cup 2025". Not one inside it, where it can be part of the
// name: Silkeborg's "Nytårskarate - 2027 slag"
const yearAtEndRE =
  /^(?:19|20)\d\d(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])(?:19|20)\d\d$/gu;

// An end at 23.59 in Danish time is one a calendar gave without its time, as
// the end of its last day: Kumite Technology's BS Cup "08.00–23.59"
const isEndOfDay = (date: Date) =>
  localTimeFormat.format(date).startsWith("23.59");
// A start with its time and an end without: "27. feb. 2027, 10.00-28. feb.
// 2027", or "11. apr. 2026, 08.00" when it's the same day
const startAndLastDay = (start: Date, end: Date) =>
  dayFormat.format(start) === dayFormat.format(end)
    ? timeFormat.format(start)
    : `${timeFormat.format(start)}-${dayFormat.format(end)}`;

const isUTCOrLocalMidnight = (date: Date) =>
  date.getUTCHours() === 0 ||
  date.getHours() === 0 ||
  localTimeFormat.format(date) === "00.00.00";

export function EventList({
  events,
  title,
  cotemporality = "future",
  federationSlug,
  years,
  year,
}: {
  events: Awaited<ReturnType<typeof getSortedEvents>>;
  title: string;
  cotemporality?: "past" | "future";
  federationSlug?: string;
  // The years there are pages for, newest first, and the one shown
  years?: number[];
  year?: number;
}) {
  // A federation's page has the events one of its clubs lists, under only the
  // months and years they're in
  const listedEvents = federationSlug
    ? events.filter((gEvents) =>
        gEvents.some(
          (e) =>
            "federation" in e &&
            Array.isArray(e.federation) &&
            e.federation.includes(federationSlug),
        ),
      )
    : events;
  const eventsByYearAndMonth = listedEvents.reduce(
    (acc, gEvents) => {
      const event = gEvents[0];
      const { year, month } = danishYearAndMonth(event.start);
      if (!acc[year]) acc[year] = {};
      if (!acc[year][month]) acc[year][month] = [];
      acc[year][month].push(gEvents);
      return acc;
    },
    {} as Record<number, Record<number, typeof events>>,
  );
  return (
    <>
      <div className="flex flex-col max-w-120 w-full">
        <div className="flex gap-2 items-center justify-between">
          <header className="text-xl font-extrabold flex gap-2 mt-2 items-center">
            <Link
              href="/"
              className="text-[1.75rem] md:text-[2rem] lg:text-[2.5rem] xl:text-[3rem] leading-tight"
            >
              🥋
            </Link>
            <span className="text-2xl xs:text-4xl">{title}</span>
            {federationSlug && (
              <Link
                className="text-sm leading-none text-red-400 font-semibold"
                href={"/"}
              >
                {federationSlug}
              </Link>
            )}
          </header>
          <div className="text-right flex flex-col leading-none font-semibold">
            {federationSlug ? (
              <Link
                className="text-xs 2xs:text-sm text-red-400"
                href={`/${federationSlug}/hold` as "/"}
              >
                Se {federationSlug} karatehold
              </Link>
            ) : (
              <Link className="text-xs 2xs:text-sm text-red-400" href="/hold">
                Se karatehold
              </Link>
            )}
            {federationSlug ? (
              <Link className="text-xs 2xs:text-sm text-red-400 " href={"/"}>
                Se alle karatetræf
              </Link>
            ) : (
              <Link
                className="text-xs 2xs:text-sm text-red-400 "
                href={cotemporality === "past" ? `/` : (`/fortid` as `/`)}
                // Every past event is several MB: fetch it when it's asked for
                prefetch={cotemporality === "past" ? undefined : false}
              >
                {cotemporality === "past" ? "Se karatetræf" : "Se karatetruf"}
              </Link>
            )}
          </div>
        </div>
        {years && (
          <nav className="flex flex-wrap gap-x-2 gap-y-0.5 mt-1 mb-2 text-sm font-semibold leading-tight">
            {years.map((y, i) =>
              y === year ? (
                <span key={y} aria-current="page">
                  {y}
                </span>
              ) : (
                <Link
                  key={y}
                  className="text-red-400 hover:underline"
                  // The newest year is /fortid itself
                  href={(i === 0 ? "/fortid" : `/fortid/${y}`) as "/"}
                  // A year is still hundreds of KB: fetch it when it's asked for
                  prefetch={false}
                >
                  {y}
                </Link>
              ),
            )}
          </nav>
        )}
        <div className="flex flex-col gap-2">
          {(cotemporality === "past"
            ? Object.entries(eventsByYearAndMonth).reverse()
            : Object.entries(eventsByYearAndMonth)
          ).map(([yearIndex, eventsByMonth]) => (
            <div key={yearIndex} className="flex gap-1">
              <div>
                <h2
                  className="text-xl font-bold sticky top-1 -mt-0.5 -mr-0.5 opacity-60 md:text-2xl lg:text-3xl xl:text-4xl"
                  style={{
                    writingMode: "vertical-rl",
                    textOrientation: "upright",
                    lineHeight: 0.5,
                    letterSpacing: "-0.3em",
                  }}
                >
                  {new Date(Number(yearIndex), 0, 1)
                    .toLocaleString("da-DK", { year: "numeric" })
                    .toUpperCase()}
                </h2>
              </div>
              <div className="flex flex-col gap-2 flex-1">
                {(cotemporality === "past"
                  ? Object.entries(eventsByMonth).reverse()
                  : Object.entries(eventsByMonth)
                ).map(([monthIndex, monthEvents]) => (
                  <div key={yearIndex + "-" + monthIndex} className="flex">
                    <div>
                      <h2
                        className="text-md font-bold sticky top-1.5 md:text-lg lg:text-xl xl:text-2xl"
                        style={{
                          writingMode: "vertical-rl",
                          textOrientation: "upright",
                          lineHeight: 1.25,
                          letterSpacing: "-0.25em",
                        }}
                      >
                        {new Date(Number(yearIndex), Number(monthIndex), 1)
                          .toLocaleString("da-DK", { month: "long" })
                          .toUpperCase()
                          .split("")
                          .map((char, index) =>
                            char === "J" ? (
                              <span
                                key={index}
                                style={{ letterSpacing: "-0.0125em" }}
                              >
                                {char}
                              </span>
                            ) : (
                              <span key={index}>{char}</span>
                            ),
                          )}
                      </h2>
                    </div>
                    <ul className="flex flex-col gap-2 flex-1">
                      {monthEvents.map((gEvents) => {
                        const event =
                          gEvents.find(
                            (e) => e.sourceId === "kumite-technology",
                          ) ??
                          gEvents.find((e) => isPlainTitle(e.title)) ??
                          gEvents[0];
                        // When the calendars give several titles and none
                        // is plain, the first is shown without its detail:
                        // "International JKA Bura Shihan Camp" for "… - 1
                        // dage"
                        const eventTitle =
                          isPlainTitle(event.title) ||
                          gEvents.every((e) => e.title === event.title)
                            ? event.title
                            : withoutDetail(event.title);

                        const uniqueSources = gEvents.filter(
                          (s, index, list) =>
                            list.findIndex((x) => x.source === s.source) ===
                            index,
                        );

                        const usedSources: typeof uniqueSources = [];

                        let usedIndex = usedSources.findIndex(
                          (us) => us.source === event.source,
                        );
                        if (usedIndex === -1) {
                          usedIndex = usedSources.push(event) - 1;
                        }

                        const url =
                          event.url ||
                          gEvents.find((e) => e.url?.trim().length)?.url;
                        let title = eventTitle
                          .replace(
                            /(?<![\p{L}\p{N}])EM(?![\p{L}\p{N}])/gu,
                            "Europamesterskaberne",
                          )
                          .replace(
                            /(?<![\p{L}\p{N}])VM(?![\p{L}\p{N}])/gu,
                            "Verdensmesterskaberne",
                          )
                          .replaceAll(/\s+/g, " ")
                          .trim()
                          .replace(yearAtEndRE, "")
                          .trim()
                          .replace(/ Efterår$/gi, "")
                          .trim()
                          .replace(/ Forår$/gi, "")
                          .trim()
                          .replace(/ Vinter$/gi, "")
                          .trim()
                          .replace(/ Sommer$/gi, "")
                          .trim()
                          .replace(/ –$/g, "")
                          .trim()
                          .replace(/-$/g, "")
                          .replaceAll(/\s+/g, " ")
                          .trim()
                          // Once more, after what followed it: "Dansk Gasshuku
                          // 2026 Efterår", "Foreningernes Dag 2025 -"
                          .replace(yearAtEndRE, "")
                          .trim();
                        // if there are more than two words, prevent orphaned words by replacing the last space with a non-breaking space
                        if (title.split(" ").length > 2) {
                          title = title.replace(/ (\S+)$/, "\u00A0$1");
                        }

                        const federations = gEvents
                          .filter(
                            (e): e is typeof e & { federation: string[] } =>
                              Boolean(
                                "federation" in e &&
                                Array.isArray(e.federation) &&
                                e.federation.length,
                              ),
                          )
                          .map((e) => e.federation);
                        const federationsWithCount = Object.entries(
                          federations
                            // Find the most common federation among the events
                            .reduce((acc: Record<string, number>, feds) => {
                              feds.forEach((fed) => {
                                if (!acc[fed]) acc[fed] = 0;
                                acc[fed] += 1;
                              });
                              return acc;
                            }, {}),
                        ).sort((a, b) => b[1] - a[1]);

                        let federation: string | undefined;
                        if (
                          federations.length > 0 &&
                          federationsWithCount.length > 0
                        ) {
                          federation = federationsWithCount[0][0];
                          if (
                            // If the most common federation has the same count as the second most common, it's ambiguous, so unset it.
                            federationsWithCount[0][1] ===
                            federationsWithCount[1]?.[1]
                          ) {
                            // federation = undefined;
                          }
                        }
                        if (federations.some((feds) => feds.includes("*"))) {
                          federation = "*";
                        }

                        return (
                          <li
                            key={
                              event.id +
                              event.start?.toISOString() +
                              event.end?.toISOString()
                            }
                            className="dark:bg-gray-800 bg-white p-2 pt-1 flex flex-col attribution-container leading-tight nafuda"
                          >
                            <div
                              style={{ paddingRight: "calc(5*min(10px,2vw))" }}
                            >
                              {federation &&
                                (title.includes("graduering") ||
                                  title.includes("mesterskab") ||
                                  title.toLowerCase().includes("lejr") ||
                                  title.toLowerCase().includes("camp") ||
                                  title.toLowerCase().includes("gasshuku")) && (
                                  <Link
                                    href={
                                      federationSlug === federation
                                        ? `/`
                                        : (`/${federation}/` as "/")
                                    }
                                    className={
                                      "text-red-400 w-[calc(6*min(10px,2vw))] text-center absolute right-0 " +
                                      (federation === "*"
                                        ? "text-lg"
                                        : "text-sm")
                                    }
                                  >
                                    {federation === "*" ? "✱" : federation}
                                  </Link>
                                )}
                              {url ? (
                                <a
                                  href={url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-red-500 hover:underline text-xl font-bold"
                                >
                                  {title}
                                </a>
                              ) : (
                                <span className="light:text-gray-600  text-xl font-bold">
                                  {title}
                                </span>
                              )}
                              <span className="text-[8px] align-super text-gray-500 attribution -mr-1">
                                {usedIndex + 1}
                              </span>
                            </div>
                            {gEvents
                              // Prefer an event with a time of day
                              .filter(
                                gEvents.some(
                                  (le) =>
                                    le.start && !isUTCOrLocalMidnight(le.start),
                                )
                                  ? (e) =>
                                      e.start && !isUTCOrLocalMidnight(e.start)
                                  : () => true,
                              )
                              .slice(0, 1)
                              .map((e) => [
                                e,
                                e.start && e.end
                                  ? isUTCOrLocalMidnight(e.start)
                                    ? dayRangeFormat.formatRange(e.start, e.end)
                                    : isEndOfDay(e.end)
                                      ? startAndLastDay(e.start, e.end)
                                      : timeRangeFormat.formatRange(
                                          e.start,
                                          e.end,
                                        )
                                  : e.start
                                    ? (isUTCOrLocalMidnight(e.start)
                                        ? dayFormat
                                        : timeFormat
                                      ).format(e.start)
                                    : null,
                              ])
                              .filter(
                                (
                                  eandtext,
                                ): eandtext is [(typeof gEvents)[0], string] =>
                                  !!eandtext[1],
                              )
                              .filter(
                                ([, etext], index, list) =>
                                  list.findIndex(([, t]) => t === etext) ===
                                  index,
                              )
                              .map((e, index) => {
                                let usedIndex = usedSources.findIndex(
                                  (us) => us.sourceId === e[0].sourceId,
                                );
                                if (usedIndex === -1) {
                                  usedIndex = usedSources.push(e[0]) - 1;
                                }
                                return (
                                  <span
                                    key={index}
                                    className="leading-none opacity-90 font-medium"
                                    style={{
                                      paddingRight: "calc(3 * min(10px, 2vw))",
                                    }}
                                  >
                                    {e[1]}
                                    <span className="text-[8px] align-super text-gray-500 attribution -mr-1">
                                      {usedIndex + 1}
                                    </span>
                                  </span>
                                );
                              })}
                            {groupLocations(gEvents)
                              // Each place by its fullest address, with
                              // every source that gives it
                              .map(
                                (place) =>
                                  [
                                    place.reduce((a, b) =>
                                      b.location!.length > a.location!.length
                                        ? b
                                        : a,
                                    ),
                                    place
                                      .filter((ge) => ge.source)
                                      .filter(
                                        (ge, i, l) =>
                                          l.findIndex(
                                            (x) => x.source === ge.source,
                                          ) === i,
                                      ),
                                  ] as const,
                              )
                              .sort(([, a], [, b]) => b.length - a.length)
                              .reduce(
                                (
                                  memo: (typeof eventLocationSourcesPair)[],
                                  eventLocationSourcesPair,
                                  index,
                                  list,
                                ) => {
                                  // If one location has clear consensus just keep that one
                                  const [, locationSources] =
                                    eventLocationSourcesPair;
                                  const maxLength = Math.max(
                                    ...list.map(([, ls]) => ls.length),
                                  );
                                  if (locationSources.length === maxLength) {
                                    memo.push(eventLocationSourcesPair);
                                  }
                                  return memo;
                                },
                                [],
                              )
                              .map(([e, locationSources], index) => {
                                return (
                                  <span
                                    key={index}
                                    className="text-sm text-gray-400 flex gap-0.5 items-baseline"
                                    style={{
                                      paddingRight: "calc(3 * min(10px, 2vw))",
                                    }}
                                  >
                                    <span className="text-gray-400 text-[11px]">
                                      @
                                    </span>
                                    <span>
                                      {e.location}
                                      {locationSources
                                        .map((s) => {
                                          let usedIndex = usedSources.findIndex(
                                            (us) => us.sourceId === s.sourceId,
                                          );
                                          if (usedIndex === -1) {
                                            usedIndex = usedSources.push(s) - 1;
                                          }
                                          return s;
                                        })
                                        .sort(
                                          (a, b) =>
                                            usedSources.findIndex(
                                              (us) =>
                                                us.sourceId === a.sourceId,
                                            ) -
                                            usedSources.findIndex(
                                              (us) =>
                                                us.sourceId === b.sourceId,
                                            ),
                                        )
                                        .map((s, i) => {
                                          let usedIndex = usedSources.findIndex(
                                            (us) => us.sourceId === s.sourceId,
                                          );
                                          if (usedIndex === -1) {
                                            usedIndex = usedSources.push(s) - 1;
                                          }

                                          return (
                                            <span
                                              key={s.sourceId}
                                              className="text-[8px] align-super text-gray-500 attribution"
                                            >
                                              {i > 0 ? "," : ""}
                                              {usedIndex + 1}
                                            </span>
                                          );
                                        })}
                                    </span>
                                  </span>
                                );
                              })}
                            <span className="text-xs text-gray-600">
                              via{" "}
                              {[...usedSources, ...uniqueSources]
                                .filter(
                                  (e, i, l) =>
                                    l.findIndex(
                                      (x) => x.source === e.source,
                                    ) === i,
                                )
                                .map((e, i, l) => (
                                  <Fragment key={i}>
                                    {l.length > 1 && i === l.length - 1
                                      ? " og "
                                      : i > 0
                                        ? ", "
                                        : ""}
                                    {usedSources.includes(e) && (
                                      <span className="text-[6px] align-super text-gray-500 attribution font-bold">
                                        {i + 1}
                                      </span>
                                    )}
                                    <a
                                      href={e.sourceCalendarUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-red-400 hover:underline"
                                    >
                                      {e.source}
                                    </a>
                                  </Fragment>
                                ))}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className=" mt-20 font-extralight flex flex-col w-full  max-w-240">
        <div className="max-w-120 w-full self-center pl-12">
          <span className=" text-xl text-gray-500">træfkilder:</span>
        </div>
        <SourcesList
          eventsSources={eventsSources.filter((source) =>
            sourceCalendars(source).some((c) => c.loadEvents),
          )}
          type="events"
        />
      </div>
    </>
  );
}
