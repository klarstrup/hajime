"use client";
import type {
  clubs as clubsD,
  federations as federationsD,
} from "@/sources/sources";
import { useDebounce } from "@uidotdev/usehooks";
import { getISOWeek } from "date-fns";
import {
  parseAsArrayOf,
  parseAsInteger,
  parseAsStringLiteral,
  useQueryState,
} from "nuqs";
import dynamic from "next/dynamic";
import { useId, useMemo, type ComponentProps } from "react";
import Select, {
  components,
  type InputProps,
  type OnChangeValue,
} from "react-select";
import type { getClasses } from "../../sources/sourceUtils";
import { danishWeekDayRE, ranksByFederation } from "../../utils";
import { zipTowns } from "../../zipTowns";
import DenmarkOutlineSVG from "../../postnumre-outline.svg";

// The postcode map is a ~900 KB SVG compiled to JSX: load it after the list
// instead of making the list wait for it
const ZipMap = dynamic(() => import("../ZipMap"), {
  ssr: false,
  // Denmark's outline, without the postcodes (~6 KB), coloured like the map
  // with no postcode picked
  loading: () => (
    <DenmarkOutlineSVG
      aria-hidden
      fill="red"
      style={{ width: "100%", height: "auto", aspectRatio: "1000 / 1200" }}
    />
  ),
});

type Class = Awaited<ReturnType<typeof getClasses>>["classes"][number];
type Rank = (typeof ranksByFederation)[keyof typeof ranksByFederation][number];

const allRankSlugs = Object.values(ranksByFederation)
  .flat()
  .map((r) => r.slug);

const timeRangeFormat = new Intl.DateTimeFormat("da-DK", {
  timeStyle: "short",
  timeZone: "Europe/Copenhagen",
});
const listFormat = new Intl.ListFormat("da-DK");

const WEEKDAY_NAMES = [
  "SØNDAG",
  "MANDAG",
  "TIRSDAG",
  "ONSDAG",
  "TORSDAG",
  "FREDAG",
  "LØRDAG",
];

function SelectInput<Option>(p: InputProps<Option, false>) {
  return <components.Input {...p} aria-activedescendant={undefined} />;
}

// A class's day in Denmark, whatever the server's time zone, as that date at
// the server's midnight. (TZDate and date-fns's "in" option read the current
// time, which Next.js won't prerender)
const danishDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Copenhagen",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const inDenmark = (date: Date) => {
  const [year, month, day] = danishDay.format(date).split("-").map(Number);
  return new Date(year, month - 1, day);
};

// Weekdays ending a class's name repeat the day it's listed under: "Kamphold
// torsdag", "Børnehold – mandag og onsdag"
const trailingWeekdaysRE = new RegExp(
  `(?:[\\s,/&–-]|\\bog\\b|${danishWeekDayRE.source})*${danishWeekDayRE.source}$`,
  "i",
);

const getRanksFromRankRange = (
  ranks: (typeof ranksByFederation)[keyof typeof ranksByFederation],
  rankRange: { min?: number | null; max?: number | null },
) =>
  ranks.filter(
    (rank) =>
      rank.index >= (rankRange.min ?? -Infinity) &&
      rank.index <= (rankRange.max ?? Infinity),
  );

export function cleanClassName(name: string, club?: string) {
  let className = name
    // The club's own name, which its cards repeat under each team's:
    // "Powertraining, Sydkystens Karate Klub"
    .split(", ")
    .filter((part) => !club || part.toLowerCase() !== club.toLowerCase())
    .join(", ")
    .replace("(alle aldre)", "")
    .replace("(alle grader)", "")
    .replace("(alle niveauer)", "")
    .replace(/[-–,] alle grader/, "")
    .replace(/[-–,] Åben for alle/, "")
    .replace(/^Karate, /, "")
    .replace(/^Kyokushin Karate /, "")
    // A start long past: "Fra september: PANDAERNE - Børn/Ungdom (7-14år)"
    .replace(
      /^Fra (?:januar|februar|marts|april|maj|juni|juli|august|september|oktober|november|december):\s*/i,
      "",
    )
    // Sign-ups, which the club's page has: "Unge & voksne begyndere (+13 år) - ÅBEN FOR TILMELDING"
    .replace(/\s*[-–]\s*åben for tilmelding$/i, "")
    // A colon ahead of a note: "Elite & Talent: (åben for talenter og landsholdsudøvere)"
    .replace(/:\s*(?=\()/g, " ")
    // A sentence in brackets, about who can start or how long they train: "Kobra (6-7år) (Her kan nye børn i denne alders gruppe starte)",
    // "Kobra (5 årige) (De små træner en halv time )"
    .replace(/\s*\((?=[^)]*(?:\bkan\b|\btræner\b|\bstarte\b))[^)]*\)/gi, "")
    // Spaces just inside brackets: "Pandaer ( 8-10 år)", "(violet/brun/sort )".
    // And one before a bracket that has none: "Panter 4-6 år(nye+let øvede)",
    // though not before an ending: "instruktør(er)"
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/(?<=[\p{L}\d])\((?![\p{L}]{1,3}\))/gu, " (")
    // A team's year, which goes stale: "Nybegyndere 2025 (7-13år)". Not a
    // start date: "Familiehold (Forældre & Barn) - Start januar 2027"
    .replace(
      /(?<!(?:januar|februar|marts|april|maj|juni|juli|august|september|oktober|november|december))\s+20\d\d(?=\s*(?:\(|$))/gi,
      "",
    )
    // Ages, which the list shows on their own: "Børnehold: Alder 7 – 12 år"
    .replace(/:\s*alder\b.*$/i, "")
    // The spaces the removals leave: "Kumite  (obligatorisk for alle hold)",
    // "Traditionel karate Øvede "
    .replace(/\s+/g, " ")
    .trim();
  className = className.replace(trailingWeekdaysRE, "") || className;
  // A label rather than a name, from "Træningen foregår: onsdag 18.00 – 19.00"
  if (/^træningen$/i.test(className)) return "";

  if (!className) return className;
  className = className[0].toUpperCase() + className.slice(1);

  // if there are more than two words, prevent orphaned words by replacing the last space with a non-breaking space
  if (className.split(" ").length > 2) {
    className = className.replace(/ (\S+)$/, " $1");
  }

  if (className === className.toUpperCase()) {
    // Avoid all uppercase class names by converting them to title case, supporting danish characters like æ, ø, å
    className = toDanishTitleCase(className);
  }
  // reduce Karate (X) to just X
  if (/^Karate \([^)]+\)$/.test(className)) {
    className = toDanishTitleCase(
      className.replace(/^Karate \(([^)]+)\)$/, "$1"),
    );
  }
  return className;
}

function getAgeRangeText(ageRange: Class["ageRange"]) {
  // A class for one age is that age: "5 år", not "5-5 år"
  if (ageRange?.min != null && ageRange.min === ageRange.max) {
    return `${ageRange.min} år`;
  } else if (ageRange?.min != null && ageRange.max != null) {
    return `${ageRange.min}-${ageRange.max} år`;
  } else if (ageRange?.min != null) {
    return `${ageRange.min}+ år`;
  } else if (ageRange?.max != null) {
    return `Op til ${ageRange.max} år`;
  }
  return "";
}

function getBelts(c: Class): Rank[] | null {
  const rankFederation = c.federation?.find((f) => f in ranksByFederation);
  if (
    !rankFederation ||
    !c.rankRange ||
    typeof c.rankRange !== "object" ||
    !("min" in c.rankRange || "max" in c.rankRange)
  ) {
    return null;
  }
  return getRanksFromRankRange(
    ranksByFederation[rankFederation as keyof typeof ranksByFederation],
    c.rankRange,
  )
    .filter(
      (r, i, l) =>
        l.findIndex(
          (rr) =>
            rr.colors.join() === r.colors.join() &&
            ("stripes" in rr
              ? "stripes" in r && rr.stripes?.join() === r.stripes?.join()
              : true),
        ) === i,
    )
    .reverse();
}

// Whether a place is in the club's own town, which needn't be said:
// "Vesterhavshallen, Ringkøbing" for a club in 6950 Ringkøbing. "København
// Ø" is in København
function inClubsTown(place: string, zip?: string | null) {
  const town = zip && zipTowns[zip]?.replace(/\s+\p{Lu}{1,2}$/u, "");
  return (
    !!town &&
    new RegExp(
      `(?<!\\p{L})${town.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\p{L})`,
      "iu",
    ).test(place)
  );
}

// Everything about a class that doesn't depend on the filters, worked out once
// instead of on every render, in display order
function prepareClasses(classes: Class[]) {
  // A club training in several places says where each class is,
  // "Kraftværket, Videbæk"; one training in one place needn't
  const placesByClub = new Map<string, Set<string>>();
  for (const c of classes) {
    if ("location" in c && typeof c.location === "string") {
      placesByClub.set(
        c.source,
        (placesByClub.get(c.source) ?? new Set()).add(c.location),
      );
    }
  }
  return classes
    .map((c) => {
      const day = inDenmark(c.nextStart);
      return {
        ...c,
        key: c.source + c.nextStart.toISOString() + c.className,
        // Danish week numbers are ISO weeks, Monday to Sunday: 29 December 2026
        // is in week 53
        weekNo: getISOWeek(day),
        weekDay: day.getDay(),
        displayName: cleanClassName(c.className, c.source),
        timeText: timeRangeFormat.formatRange(c.nextStart, c.nextEnd),
        ageRangeText: getAgeRangeText(c.ageRange),
        instructorsText:
          "instructors" in c &&
          Array.isArray(c.instructors) &&
          c.instructors.length > 0
            ? listFormat.format(c.instructors as string[])
            : "",
        locationText:
          "location" in c &&
          typeof c.location === "string" &&
          (placesByClub.get(c.source)?.size ?? 0) > 1 &&
          !inClubsTown(c.location, c.zip)
            ? c.location
            : "",
        belts: getBelts(c),
      };
    })
    .sort(
      (a, b) =>
        a.nextStart.getTime() - b.nextStart.getTime() ||
        a.className.localeCompare(b.className),
    );
}
type PreparedClass = ReturnType<typeof prepareClasses>[number];

type HoldListProps = {
  classes: Awaited<ReturnType<typeof getClasses>>["classes"];
  ignoredFederations: string[];
  federations: typeof federationsD;
  clubs: typeof clubsD;
};

const DEFAULT_ZIP_RANGE = 1250;

function useUrlFilters({
  federations,
  clubs,
}: Pick<HoldListProps, "federations" | "clubs">) {
  const [myFokus, setMyFokus] = useQueryState(
    "fokus",
    parseAsArrayOf(parseAsStringLiteral(["kata", "kamp", "stævne"])),
  );
  const [myAge, setMyAge] = useQueryState(
    "alder",
    parseAsInteger.withOptions({}),
  );
  const [myZip, setMyZip] = useQueryState(
    "postnummer",
    parseAsInteger.withOptions({}),
  );
  const [zipRange, setZipRange] = useQueryState(
    "afstand",
    parseAsInteger.withDefault(DEFAULT_ZIP_RANGE),
  );
  const [myFederation, setMyFederation] = useQueryState(
    "forbund",
    parseAsStringLiteral(federations),
  );
  const [myRankSlug, setMyRankSlug] = useQueryState(
    "rang",
    parseAsStringLiteral<Rank["slug"]>(allRankSlugs),
  );
  const [myClub, setMyClub] = useQueryState(
    "klub",
    parseAsStringLiteral(clubs.map((c) => c.sourceId)),
  );
  return {
    myFokus,
    setMyFokus,
    myAge,
    setMyAge,
    myZip,
    setMyZip,
    zipRange,
    setZipRange,
    myFederation,
    setMyFederation,
    myRankSlug,
    setMyRankSlug,
    myClub,
    setMyClub,
  };
}
type Filters = ReturnType<typeof useUrlFilters>;

const noop = () => Promise.resolve(new URLSearchParams());
const noFilters: Filters = {
  myFokus: null,
  setMyFokus: noop,
  myAge: null,
  setMyAge: noop,
  myZip: null,
  setMyZip: noop,
  zipRange: DEFAULT_ZIP_RANGE,
  setZipRange: noop,
  myFederation: null,
  setMyFederation: noop,
  myRankSlug: null,
  setMyRankSlug: noop,
  myClub: null,
  setMyClub: noop,
};

export default function HoldListContents(props: HoldListProps) {
  return <HoldListView {...props} filters={useUrlFilters(props)} />;
}

// The filters live in the URL, which a prerendered page doesn't know: until
// the page's JS has read it, show the filters and a skeleton of the list
export function HoldListFallback({
  federations,
  clubs,
}: Pick<HoldListProps, "federations" | "clubs">) {
  return (
    <div className="flex flex-col max-w-120 w-full">
      <HoldListFilters
        filters={noFilters}
        federations={federations}
        clubs={clubs}
      />
      <HoldListSkeleton />
    </div>
  );
}

const SKELETON_DAYS = [3, 2, 4];

function HoldListSkeleton() {
  return (
    <div aria-busy="true" aria-label="Henter hold" className="animate-pulse">
      <div className="mb-4 h-5 w-3/4 bg-gray-300/50" />
      <div className="flex gap-1">
        <div className="w-3.5 shrink-0 md:w-5 lg:w-6 xl:w-8" />
        <div className="flex flex-col gap-2 flex-1">
          {SKELETON_DAYS.map((cards, day) => (
            <div key={day} className="flex">
              <div className="w-4 shrink-0 md:w-5 lg:w-6 xl:w-7" />
              <div className="flex flex-col gap-2 flex-1">
                {Array.from({ length: cards }, (_, card) => (
                  <div
                    key={card}
                    className="dark:bg-gray-800 bg-white p-2 flex flex-col gap-2"
                  >
                    <div className="h-4 w-2/5 bg-gray-200 dark:bg-gray-700" />
                    <div className="h-5 w-3/5 bg-gray-200 dark:bg-gray-700" />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function HoldListView({
  classes,
  ignoredFederations,
  federations,
  clubs,
  filters,
}: HoldListProps & { filters: Filters }) {
  const {
    myFokus,
    myAge,
    myZip,
    setMyZip,
    zipRange,
    myFederation,
    setMyFederation,
    myRankSlug,
    setMyRankSlug,
    myClub,
    setMyClub,
  } = filters;
  const myRank = findRank(myFederation, myRankSlug);

  const debouncedZipRange = useDebounce(zipRange, 300);

  const preparedClasses = useMemo(() => prepareClasses(classes), [classes]);

  const nextWeekOfClasses = useMemo(
    () =>
      preparedClasses
        .filter(({ sourceId: slug }) => (myClub ? slug === myClub : true))
        .filter(({ type }) =>
          myFokus?.length ? type && myFokus.includes(type) : true,
        )
        .filter((c) =>
          myAge != null && c.ageRange?.min != null && c.ageRange?.max != null
            ? myAge >= (c.ageRange?.min ?? -Infinity) &&
              myAge <= (c.ageRange?.max ?? Infinity)
            : true,
        )
        .filter(({ rankRange }) =>
          myRank
            ? myRank.index >= (rankRange?.min ?? -Infinity) &&
              myRank.index <= (rankRange?.max ?? Infinity)
            : true,
        )
        .filter(({ ageRange }) =>
          (myRank || (!myFederation && !myClub)) &&
          myAge !== null &&
          myAge !== undefined
            ? myAge >= (ageRange?.min ?? -Infinity) &&
              myAge <= (ageRange?.max ?? Infinity)
            : true,
        )
        .filter(({ federation }) =>
          federation && myFederation
            ? // @ts-expect-error Array#includes type is stupid
              federation?.includes(myFederation)
            : true,
        )
        .filter((es) =>
          es.zip && myZip
            ? Math.abs(parseInt(es.zip) - myZip) <= debouncedZipRange
            : true,
        ),
    [
      preparedClasses,
      myClub,
      myFokus,
      myAge,
      myRank,
      myFederation,
      myZip,
      debouncedZipRange,
    ],
  );

  // Grouped by week, then weekday, in the order the classes come in
  // (chronological), without classes listed twice
  const classesByWeekAndWeekday = useMemo(() => {
    const weeks = new Map<number, Map<number, PreparedClass[]>>();
    const seen = new Set<string>();
    for (const c of nextWeekOfClasses) {
      if (seen.has(c.key)) continue;
      seen.add(c.key);
      let week = weeks.get(c.weekNo);
      if (!week) weeks.set(c.weekNo, (week = new Map()));
      let day = week.get(c.weekDay);
      if (!day) week.set(c.weekDay, (day = []));
      day.push(c);
    }
    return weeks;
  }, [nextWeekOfClasses]);

  const clubCount = useMemo(
    () => new Set(nextWeekOfClasses.map((c) => c.sourceId)).size,
    [nextWeekOfClasses],
  );

  const toggleClub = (sourceId: Class["sourceId"]) => {
    if (myClub === sourceId) {
      setMyClub(null);
    } else {
      setMyClub(sourceId);
      // Clear the zip filter if a club is selected, a club is only ever in one zip code
      if (myZip) setMyZip(null);
    }
  };
  const toggleFederation = (f: (typeof federations)[number]) =>
    f === myFederation ? setMyFederation(null) : setMyFederation(f);
  const toggleRank = (r: Rank) =>
    r === myRank ? setMyRankSlug(null) : setMyRankSlug(r.slug);

  return (
    <>
      <div className="flex flex-col max-w-120 w-full">
        <HoldListFilters
          filters={filters}
          federations={federations}
          clubs={clubs}
        />
        <div className="mb-4 text-sm text-gray-500">
          Viser {nextWeekOfClasses.length} hold{" "}
          {myAge || myRank
            ? ` ${myAge ? ` for ${myAge}-årige` : ""}${myAge && myRank ? "  " : ""}${myRank ? ` af ${myRank.name}` : ""}`
            : ""}{" "}
          fra {clubCount} {myFederation ? myFederation + " " : ""}
          klubber {myZip ? `inden for ${zipRange} postnumre af ${myZip}` : ""}
        </div>
        {nextWeekOfClasses.length === 0 && (
          <center className=" font-semibold text-2xl mt-4">
            Ingen karatehold fundet 👊
          </center>
        )}
        <div className="flex flex-col gap-2">
          {[...classesByWeekAndWeekday].map(([weekNo, classesByWeekDay]) => (
            <div key={weekNo} className="flex gap-1">
              <div>
                <h2
                  className="text-xl font-bold sticky top-1 -mr-0.5 opacity-60 md:text-2xl lg:text-3xl xl:text-4xl"
                  style={{
                    writingMode: "vertical-rl",
                    textOrientation: "upright",
                    lineHeight: 0.5,
                    letterSpacing: "-0.3em",
                  }}
                >
                  <span
                    className="text-[20px]"
                    style={{ letterSpacing: "-0.25em" }}
                  >
                    UGE
                  </span>
                  {weekNo}
                </h2>
              </div>
              <div className="flex flex-col gap-2 flex-1">
                <HolidayNote classesByWeekDay={classesByWeekDay} />
                {[...classesByWeekDay].map(([weekDay, weekDayClasses]) => (
                  <div key={weekNo + "-" + weekDay} className="flex">
                    <div>
                      <h2
                        className="text-md font-bold sticky top-1 md:text-lg lg:text-xl xl:text-2xl"
                        style={{
                          writingMode: "vertical-rl",
                          textOrientation: "upright",
                          lineHeight: 1.25,
                          letterSpacing: "-0.25em",
                        }}
                      >
                        {WEEKDAY_NAMES[weekDay].split("").map((char, index) =>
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
                    <div className="max-w-full w-full flex-1 flex flex-col flex-wrap gap-2">
                      {weekDayClasses.map((c) => (
                        <ClassCard
                          key={c.key}
                          c={c}
                          ignoredFederations={ignoredFederations}
                          onClubClick={toggleClub}
                          onFederationClick={toggleFederation}
                          onRankClick={toggleRank}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
      {myFederation && myFederation in ranksByFederation && (
        <>
          <div className="mt-4 text-gray-500">{myFederation} grader:</div>
          <div className="flex flex-row justify-center gap-[1%] w-full mt-1 -mx-2 -mb-2 relative max-w-236">
            {myFederation in ranksByFederation &&
            ranksByFederation[myFederation as keyof typeof ranksByFederation]
              ? ranksByFederation[
                  myFederation as keyof typeof ranksByFederation
                ].map((r) => (
                  <Belt
                    vertical
                    key={r.index}
                    rank={r}
                    className="relative"
                    onClick={() => toggleRank(r)}
                  />
                ))
              : null}
          </div>
        </>
      )}
    </>
  );
}

function findRank(federation: string | null, rankSlug: string | null) {
  return rankSlug && federation && federation in ranksByFederation
    ? ranksByFederation[federation as keyof typeof ranksByFederation]?.find(
        (r) => r.slug === rankSlug,
      )
    : undefined;
}

function HoldListFilters({
  federations,
  clubs,
  filters: {
    myFokus,
    setMyFokus,
    myAge,
    setMyAge,
    myZip,
    setMyZip,
    zipRange,
    setZipRange,
    myFederation,
    setMyFederation,
    myRankSlug,
    setMyRankSlug,
    myClub,
    setMyClub,
  },
}: Pick<HoldListProps, "federations" | "clubs"> & { filters: Filters }) {
  const myRank = findRank(myFederation, myRankSlug);

  return (
    <form className="mb-4 mt-4">
      <div className="flex flex-row ">
        <div className="flex flex-col flex-1 justify-between border-r-2 border-background *:border-t-2 *:border-background *:flex-1">
          <div className="flex flex-col border-t-0!">
            <label
              htmlFor="fokus"
              className="border-b-2 border-background flex-1 pl-0.5"
            >
              Fokus:
            </label>
            {(
              [
                ["kata", "Kata"],
                ["kamp", "Kamp"],
                ["stævne", "Stævne"],
              ] as const
            ).map(([fokus, label]) => (
              <label
                key={fokus}
                htmlFor={`fokus-${fokus}`}
                className="flex-1 pl-0.5"
              >
                <input
                  id={`fokus-${fokus}`}
                  name="fokus"
                  type="checkbox"
                  value={fokus}
                  checked={myFokus?.includes(fokus)}
                  onChange={() =>
                    setMyFokus(
                      myFokus?.includes(fokus)
                        ? myFokus.filter((f) => f !== fokus)
                        : [...(myFokus ?? []), fokus],
                    )
                  }
                />{" "}
                {label}
              </label>
            ))}
          </div>
          <div className="flex flex-col border-t-0!">
            <label
              htmlFor="alder"
              className="border-b-2 border-background flex-1 pl-0.5"
            >
              Alder:
            </label>
            <input
              id="alder"
              name="alder"
              className="bg-white text-black! flex-2 pl-0.5"
              type="number"
              value={myAge ?? ""}
              onChange={(e) =>
                setMyAge(e.target.value ? parseInt(e.target.value) : null)
              }
            />
          </div>
          <div className="flex flex-col">
            <label
              className="border-b-2 border-background flex-1 pl-0.5"
              htmlFor="forbund"
            >
              Forbund:
            </label>
            <Select
              placeholder=""
              styles={{
                control: (base) => ({
                  ...base,
                  border: "none",
                  borderRadius: 0,
                  cursor: "text",
                  height: "100%",
                  flex: 2,
                }),
                indicatorSeparator: (base) => ({
                  ...base,
                  display: "none",
                }),
              }}
              inputId="forbund"
              components={{ Input: SelectInput }}
              isMulti={false}
              instanceId={useId()}
              className="text-black"
              defaultValue={
                myFederation
                  ? { label: myFederation, value: myFederation }
                  : null
              }
              isClearable
              options={federations.map((f) => ({ label: f, value: f }))}
              onChange={(
                newFederation: OnChangeValue<
                  { label: string; value: string },
                  false
                >,
              ) => {
                setMyFederation(
                  newFederation
                    ? (newFederation.value as (typeof federations)[number])
                    : null,
                );
                if (myClub && myFederation) {
                  const club = clubs.find((c) => c.sourceId === myClub);
                  // If the currently selected club does not belong to the newly selected federation, reset the club selection
                  // @ts-expect-error TypeScript can't infer the type after filtering by federation
                  if (club && !club.federation?.includes(myFederation)) {
                    setMyClub(null);
                  }
                }
              }}
            />
          </div>
          <div className="flex flex-col">
            <label
              className="flex flex-col border-background border-b-2 pl-0.5 flex-1"
              htmlFor="rang"
            >
              Rang:
            </label>
            <select
              id="rang"
              name="rang"
              disabled={!(myFederation && myFederation in ranksByFederation)}
              className=" text-black  bg-white h-auto max-h-none flex-2 disabled:opacity-50 disabled:cursor-not-allowed"
              value={myRank ? myRank.slug : ""}
              onChange={(e) => {
                const selectedRank = Object.values(ranksByFederation)
                  .flat()
                  .find((r) => r.slug === e.target.value);
                setMyRankSlug(selectedRank?.slug || null);
              }}
            >
              <option value="">Vælg rang</option>
              {ranksByFederation[
                myFederation as keyof typeof ranksByFederation
              ]?.map((r) => (
                <option key={r.slug} value={r.slug}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col">
            <label
              className="flex flex-col border-background border-b-2 pl-0.5 flex-1"
              htmlFor="klub"
            >
              Klub:
            </label>
            <Select
              placeholder=""
              styles={{
                control: (base) => ({
                  ...base,
                  border: "none",
                  borderRadius: 0,
                  cursor: "text",
                  flex: 2,
                  ...(myZip ? { opacity: 0.5, cursor: "not-allowed" } : {}),
                }),
              }}
              inputId="klub"
              name="klub"
              instanceId={useId()}
              components={{ Input: SelectInput }}
              isDisabled={!!myZip}
              isMulti={false}
              className="text-black rounded-none"
              value={
                myClub
                  ? {
                      label:
                        clubs.find((c) => c.sourceId === myClub)?.name || "",
                      value: myClub,
                    }
                  : null
              }
              onChange={(e) => {
                const newClubSlug = e
                  ? (e.value as (typeof clubsD)[number]["sourceId"])
                  : null;
                setMyClub(newClubSlug);
                // Clear the zip filter if a club is selected, a club is only ever in one zip code
                if (newClubSlug && myZip) setMyZip(null);
              }}
              isClearable
              options={clubs.map((c) => ({
                label: c.name,
                value: c.sourceId,
              }))}
            />
          </div>
          <div className="flex flex-row">
            <div className="flex flex-col flex-1">
              <label
                className="border-b-2 border-background flex-1 pl-0.5"
                htmlFor="postnummer"
              >
                Postnummer:
              </label>
              <input
                id="postnummer"
                name="postnummer"
                className="text-black  bg-white flex-2 disabled:opacity-50 disabled:cursor-not-allowed"
                type="number"
                value={myZip ?? ""}
                min={1000}
                disabled={!!myClub}
                max={9999}
                minLength={4}
                maxLength={4}
                style={{}}
                onChange={(e) => {
                  const newZip = e.target.value
                    ? parseInt(e.target.value)
                    : null;
                  setMyZip(newZip);
                  // Clear the zip range if the zip code is cleared
                  if (!newZip) setZipRange(null);
                }}
              />
            </div>
            <div className="flex flex-col flex-1 border-l-2 border-background">
              <label
                htmlFor="spaend"
                className="border-b-2 border-background flex-1 pl-0.5"
              >
                Afstand:
              </label>
              <div className="flex flex-col justify-center flex-2 px-1">
                <input
                  id="spaend"
                  type="range"
                  name="spaend"
                  disabled={!myZip}
                  className=" text-black disabled:opacity-50 disabled:cursor-not-allowed "
                  min={1}
                  max={myZip ? (myZip > 5000 ? myZip : 10000 - myZip) : 10000}
                  value={zipRange ?? ""}
                  onChange={(e) =>
                    setZipRange(
                      e.target.value ? parseInt(e.target.value) : null,
                    )
                  }
                />
              </div>
            </div>
          </div>
        </div>
        <div className="flex-1 p-2">
          <ZipMap
            zipCode={myZip}
            zipRange={zipRange}
            onZipClick={(newZip) => {
              if (newZip !== myZip) {
                setMyZip(newZip);
              } else {
                setMyZip(null);
              }
            }}
          />
        </div>
      </div>
    </form>
  );
}

// One note for a week's classes that may be cancelled for a school holiday,
// which show faded: "Juleferie: de nedtonede hold er måske aflyst, spørg
// klubben"
function HolidayNote({
  classesByWeekDay,
}: {
  classesByWeekDay: Map<number, PreparedClass[]>;
}) {
  const holidays = [
    ...new Set(
      [...classesByWeekDay.values()]
        .flat()
        .map((c) => ("likelyBreak" in c ? c.likelyBreak : undefined))
        .filter(Boolean),
    ),
  ];
  if (!holidays.length) return null;
  const names = listFormat.format(holidays as string[]);
  return (
    <div className="text-sm italic text-amber-600 dark:text-amber-400">
      {names[0].toUpperCase() + names.slice(1)}: de nedtonede hold er måske
      aflyst, spørg klubben
    </div>
  );
}

function ClassCard({
  c,
  ignoredFederations,
  onClubClick,
  onFederationClick,
  onRankClick,
}: {
  c: PreparedClass;
  ignoredFederations: string[];
  onClubClick: (sourceId: PreparedClass["sourceId"]) => void;
  onFederationClick: (
    federation: NonNullable<PreparedClass["federation"]>[number],
  ) => void;
  onRankClick: (rank: Rank) => void;
}) {
  return (
    <div
      className={
        "dark:bg-gray-800 bg-white p-2 flex flex-col leading-0" +
        ("likelyBreak" in c && c.likelyBreak ? " opacity-50" : "")
      }
      title={
        "likelyBreak" in c && c.likelyBreak
          ? `Måske ${c.likelyBreak}: klubben skriver ikke, om den holder fri`
          : undefined
      }
    >
      <div>
        <div className="flex flex-row justify-between items-baseline">
          <div>
            <span className="whitespace-nowrap font-semibold">
              {c.timeText}
            </span>{" "}
            <button
              className="font-lighter text-xs text-red-400 cursor-pointer"
              onClick={() => onClubClick(c.sourceId)}
            >
              {c.source}
            </button>
          </div>
          <div className="flex flex-row gap-2">
            {c.federation
              ?.filter((f) => !ignoredFederations.includes(f))
              .map((f) => (
                <button
                  key={f}
                  className="font-lighter text-xs text-red-400"
                  onClick={() => onFederationClick(f)}
                >
                  {f}
                </button>
              ))}
          </div>
        </div>
        <a
          href={c.classesUrl}
          target="_blank"
          rel="noopener noreferrer"
          className=" text-red-500 leading-none hover:underline font-bold text-xl"
        >
          {c.displayName || "Træning"}
        </a>{" "}
        {c.ageRangeText && (
          <span className="font-lighter text-xs leading-tight italic">
            {c.ageRangeText}
          </span>
        )}
        {c.instructorsText && (
          <div className="font-lighter text-xs leading-tight italic">
            v.&nbsp;{c.instructorsText}
          </div>
        )}
        {c.locationText && (
          <div className="font-lighter text-xs leading-tight italic">
            @&nbsp;{c.locationText}
          </div>
        )}
        {/* A training in the club's break, from its calendar */}
        {"oneOff" in c && c.oneOff && (
          <div className="font-lighter text-xs leading-tight italic">
            Kun denne gang, i klubbens ferie
          </div>
        )}
      </div>
      {c.belts ? (
        <div
          className="flex flex-row gap-[1%] mt-1 -mx-2 -mb-2 relative"
          style={{ background: "var(--color-background)" }}
        >
          {c.belts.map((r) => (
            <Belt
              key={r.index}
              rank={r}
              className="w-[13.44%] relative"
              onClick={() => onRankClick(r)}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Belt({
  rank,
  vertical,
  onClick,
  ...htmlProps
}: {
  vertical?: boolean;
  rank: (typeof ranksByFederation)[keyof typeof ranksByFederation][number];
  onClick?: () => void;
} & ComponentProps<"button">) {
  return (
    <button
      {...htmlProps}
      className={
        (htmlProps.className || "") +
        " cursor-pointer inline-block " +
        (vertical ? "w-3 h-12" : "h-3")
      }
      onClick={onClick}
    >
      {rank.colors.map((background, i) => (
        <div
          key={i}
          className="absolute inset-0"
          style={{
            background,
            [vertical ? "width" : "height"]: 100 / rank.colors.length + "%",
            position: "absolute",
            [vertical ? "left" : "top"]: (100 / rank.colors.length) * i + "%",
          }}
        />
      ))}
      {"stripes" in rank && rank.stripes?.length ? (
        <div
          className={
            vertical
              ? "absolute inset-0 flex flex-col"
              : "absolute inset-0 flex flex-row"
          }
        >
          {rank.stripes?.map((background, i) => (
            <div
              style={{ background }}
              key={i}
              className={vertical ? "h-1 w-full mt-1" : "h-full w-1 ml-1"}
            />
          ))}
        </div>
      ) : null}
    </button>
  );
}

const SMALL_WORDS_DA = new Set([
  "og",
  "i",
  "på",
  "af",
  "til",
  "for",
  "med",
  "en",
  "et",
  "den",
  "det",
  "de",
  "som",
  "at",
]);

function toDanishTitleCase(str: string) {
  if (!str) return "";

  const words = str.toLocaleLowerCase("da-DK").split(/\s+/);

  return words
    .map((word, index) => {
      const clean = word.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
      const isFirstOrLast = index === 0 || index === words.length - 1;

      if (!isFirstOrLast && SMALL_WORDS_DA.has(clean)) {
        return word;
      }

      return word.replace(/\p{L}/u, (char) => char.toLocaleUpperCase("da-DK"));
    })
    .join(" ");
}
