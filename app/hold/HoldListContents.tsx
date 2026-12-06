"use client";
import type {
  clubs as clubsD,
  federations as federationsD,
} from "@/sources/sources";
import { useDebounce } from "@uidotdev/usehooks";
import { getWeek } from "date-fns";
import {
  parseAsArrayOf,
  parseAsInteger,
  parseAsStringLiteral,
  useQueryState,
} from "nuqs";
import { useId, useMemo, type ComponentProps } from "react";
import Select, { components, OnChangeValue } from "react-select";
import type { getClasses } from "../../sources/sourceUtils";
import { danishWeekDayRE, ranksByFederation } from "../../utils";
import ZipMap from "../ZipMap";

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

export default function HoldListContents({
  classes,
  ignoredFederations,
  federations,
  clubs,
}: {
  classes: Awaited<ReturnType<typeof getClasses>>;
  ignoredFederations: string[];
  federations: typeof federationsD;
  clubs: typeof clubsD;
}) {
  const [myFokus, setMyFokus] = useQueryState(
    "fokus",
    parseAsArrayOf(parseAsStringLiteral(["kata", "kamp"])),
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
    parseAsInteger.withDefault(1250),
  );
  const [myFederation, setMyFederation] = useQueryState(
    "forbund",
    parseAsStringLiteral(federations),
  );
  const [myRankSlug, setMyRankSlug] = useQueryState(
    "rang",
    parseAsStringLiteral<
      (typeof ranksByFederation)[keyof typeof ranksByFederation][number]["slug"]
    >(
      Object.values(ranksByFederation)
        .flat()
        .map((r) => r.slug),
    ),
  );
  const myRank =
    myRankSlug && myFederation && myFederation in ranksByFederation
      ? ranksByFederation[myFederation as keyof typeof ranksByFederation]?.find(
          (r) => r.slug === myRankSlug,
        )
      : undefined;
  const [myClub, setMyClub] = useQueryState(
    "klub",
    parseAsStringLiteral(clubs.map((c) => c.sourceId)),
  );

  const debouncedZipRange = useDebounce(zipRange, 300);

  const nextWeekOfClasses = useMemo(
    () =>
      classes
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
      classes,
      myClub,
      myFokus,
      myAge,
      myRank,
      myFederation,
      myZip,
      debouncedZipRange,
    ],
  );

  const classesByWeekAndWeekday = nextWeekOfClasses.reduce(
    (acc, classItem) => {
      const weekNo = getWeek(inDenmark(classItem.nextStart));
      const weekDay = inDenmark(classItem.nextStart).getDay();
      if (!acc[weekNo]) acc[weekNo] = {};
      if (!acc[weekNo][weekDay]) acc[weekNo][weekDay] = [];
      acc[weekNo][weekDay].push(classItem);
      return acc;
    },
    {} as Record<number, Record<number, typeof nextWeekOfClasses>>,
  );

  return (
    <>
      <div className="flex flex-col max-w-120 w-full">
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
                <label htmlFor="fokus-kata" className="flex-1 pl-0.5">
                  <input
                    id="fokus-kata"
                    name="fokus"
                    type="checkbox"
                    value="kata"
                    checked={myFokus?.includes("kata")}
                    onChange={() =>
                      setMyFokus(
                        myFokus?.includes("kata")
                          ? myFokus.filter((f) => f !== "kata")
                          : [...(myFokus ?? []), "kata"],
                      )
                    }
                  />{" "}
                  Kata
                </label>
                <label htmlFor="fokus-kamp" className="flex-1 pl-0.5">
                  <input
                    id="fokus-kamp"
                    name="fokus"
                    type="checkbox"
                    value="kamp"
                    checked={myFokus?.includes("kamp")}
                    onChange={() =>
                      setMyFokus(
                        myFokus?.includes("kamp")
                          ? myFokus.filter((f) => f !== "kamp")
                          : [...(myFokus ?? []), "kamp"],
                      )
                    }
                  />{" "}
                  Kamp
                </label>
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
                  components={{
                    Input: (p) => (
                      <components.Input
                        {...p}
                        aria-activedescendant={undefined}
                      />
                    ),
                  }}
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
                      if (club && !club.federation.includes(myFederation)) {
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
                  disabled={
                    !(myFederation && myFederation in ranksByFederation)
                  }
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
                  components={{
                    Input: (p) => (
                      <components.Input
                        {...p}
                        aria-activedescendant={undefined}
                      />
                    ),
                  }}
                  isDisabled={!!myZip}
                  isMulti={false}
                  className="text-black rounded-none"
                  value={
                    myClub
                      ? {
                          label:
                            clubs.find((c) => c.sourceId === myClub)?.name ||
                            "",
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
                      max={
                        myZip ? (myZip > 5000 ? myZip : 10000 - myZip) : 10000
                      }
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
        <div className="mb-4 text-sm text-gray-500">
          Viser {nextWeekOfClasses.length} hold{" "}
          {myAge || myRank
            ? ` ${myAge ? ` for ${myAge}-årige` : ""}${myAge && myRank ? "  " : ""}${myRank ? ` af ${myRank.name}` : ""}`
            : ""}{" "}
          fra{" "}
          {
            nextWeekOfClasses
              .map((c) => c.sourceId)
              .filter((s, i, self) => self.indexOf(s) === i).length
          }{" "}
          {myFederation ? myFederation + " " : ""}
          klubber {myZip ? `inden for ${zipRange} postnumre af ${myZip}` : ""}
        </div>
        {nextWeekOfClasses.length === 0 && (
          <center className=" font-semibold text-2xl mt-4">
            Ingen karatehold fundet 👊
          </center>
        )}
        <div className="flex flex-col gap-2">
          {Object.entries(classesByWeekAndWeekday).map(
            ([weekIndex, eventsByWeekDay]) => (
              <div key={weekIndex} className="flex gap-1">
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
                    {weekIndex}
                  </h2>
                </div>
                <div className="flex flex-col gap-2 flex-1">
                  {Object.entries(eventsByWeekDay).map(
                    ([weekDayIndex, weekDayClasses]) => (
                      <div
                        key={weekIndex + "-" + weekDayIndex}
                        className="flex"
                      >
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
                            {[
                              "SØNDAG",
                              "MANDAG",
                              "TIRSDAG",
                              "ONSDAG",
                              "TORSDAG",
                              "FREDAG",
                              "LØRDAG",
                            ][Number(weekDayIndex)]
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
                        <div className="max-w-full w-full flex-1 flex flex-col flex-wrap gap-2">
                          {weekDayClasses
                            // sort alphabetically before sorting by start time
                            .sort((a, b) =>
                              a.className.localeCompare(b.className),
                            )
                            .sort(
                              (a, b) =>
                                new Date(a.nextStart).getTime() -
                                new Date(b.nextStart).getTime(),
                            )
                            // get uniques
                            .filter((c, i, l) => {
                              for (let j = 0; j < i; j++) {
                                if (
                                  c.source === l[j].source &&
                                  c.nextStart.getTime() ===
                                    l[j].nextStart.getTime() &&
                                  c.className === l[j].className
                                ) {
                                  return false;
                                }
                              }
                              return true;
                            })
                            .map((c) => {
                              let className = c.className
                                .replace("(alle aldre)", "")
                                .replace("(alle grader)", "")
                                .replace("(alle niveauer)", "")
                                .replace(/[-–,] alle grader/, "")
                                .replace(/[-–,] Åben for alle/, "")
                                .replace(/^Karate, /, "")
                                .replace(/^Kyokushin Karate /, "");
                              className =
                                className.replace(trailingWeekdaysRE, "") ||
                                className;

                              className =
                                className[0].toUpperCase() + className.slice(1);

                              // if there are more than two words, prevent orphaned words by replacing the last space with a non-breaking space
                              if (className.split(" ").length > 2) {
                                className = className.replace(
                                  / (\S+)$/,
                                  "\u00A0$1",
                                );
                              }

                              if (className === className.toUpperCase()) {
                                // Avoid all uppercase class names by converting them to title case, supporting danish characters like æ, ø, å
                                className = toDanishTitleCase(className);
                              }
                              // reduce Karate (X) to just X
                              if (/^Karate \([^)]+\)$/.test(className)) {
                                className = toDanishTitleCase(
                                  className.replace(
                                    /^Karate \(([^)]+)\)$/,
                                    "$1",
                                  ),
                                );
                              }

                              let ageRangeText = "";
                              if (c.ageRange) {
                                if (
                                  c.ageRange.min != null &&
                                  c.ageRange.max != null
                                ) {
                                  ageRangeText = `${c.ageRange.min}-${c.ageRange.max} år`;
                                } else if (c.ageRange.min != null) {
                                  ageRangeText = `${c.ageRange.min}+ år`;
                                } else if (c.ageRange.max != null) {
                                  ageRangeText = `Op til ${c.ageRange.max} år`;
                                }
                              }

                              return (
                                <div
                                  key={
                                    c.source +
                                    c.nextStart.toISOString() +
                                    c.className
                                  }
                                  className="dark:bg-gray-800 bg-white p-2 flex flex-col leading-0"
                                >
                                  <div>
                                    <div className="flex flex-row justify-between items-baseline">
                                      <div>
                                        <span className="whitespace-nowrap font-semibold">
                                          {new Intl.DateTimeFormat("da-DK", {
                                            timeStyle: "short",
                                            timeZone: "Europe/Copenhagen",
                                          }).formatRange(
                                            c.nextStart,
                                            c.nextEnd,
                                          )}
                                        </span>{" "}
                                        <button
                                          className="font-lighter text-xs text-red-400 cursor-pointer"
                                          onClick={() => {
                                            if (myClub === c.sourceId) {
                                              setMyClub(null);
                                            } else {
                                              setMyClub(c.sourceId);
                                              // Clear the zip filter if a club is selected, a club is only ever in one zip code
                                              if (myZip) setMyZip(null);
                                            }
                                          }}
                                        >
                                          {c.source}
                                        </button>
                                      </div>
                                      <div className="flex flex-row gap-2">
                                        {c.federation
                                          ?.filter(
                                            (f) =>
                                              !ignoredFederations.includes(f),
                                          )
                                          .map((f) => (
                                            <button
                                              key={f}
                                              className="font-lighter text-xs text-red-400"
                                              onClick={() =>
                                                f === myFederation
                                                  ? setMyFederation(null)
                                                  : setMyFederation(f)
                                              }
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
                                      {className || "Træning"}
                                    </a>{" "}
                                    {ageRangeText && (
                                      <span className="font-lighter text-xs leading-tight italic">
                                        {ageRangeText}
                                      </span>
                                    )}
                                    {"instructors" in c &&
                                      Array.isArray(c.instructors) &&
                                      c.instructors.length > 0 && (
                                        <div className="font-lighter text-xs leading-tight italic">
                                          v.&nbsp;
                                          {new Intl.ListFormat("da-DK").format(
                                            c.instructors,
                                          )}
                                        </div>
                                      )}
                                  </div>
                                  {c.federation &&
                                  c.federation.some(
                                    (f) => f in ranksByFederation,
                                  ) &&
                                  "rankRange" in c &&
                                  c.rankRange &&
                                  typeof c.rankRange === "object" &&
                                  ("min" in c.rankRange ||
                                    "max" in c.rankRange) ? (
                                    <div
                                      className="flex flex-row gap-[1%] mt-1 -mx-2 -mb-2 relative"
                                      style={{
                                        background: "var(--color-background)",
                                      }}
                                    >
                                      {getRanksFromRankRange(
                                        ranksByFederation[
                                          c.federation.find(
                                            (f) => f in ranksByFederation,
                                          ) as keyof typeof ranksByFederation
                                        ],
                                        c.rankRange,
                                      )
                                        .filter(
                                          (r, i, l) =>
                                            l.findIndex(
                                              (rr) =>
                                                rr.colors.join() ===
                                                  r.colors.join() &&
                                                ("stripes" in rr
                                                  ? "stripes" in r &&
                                                    rr.stripes?.join() ===
                                                      r.stripes?.join()
                                                  : true),
                                            ) === i,
                                        )
                                        .reverse()
                                        .map((r) => (
                                          <Belt
                                            key={r.index}
                                            rank={r}
                                            className="w-[13.44%] relative"
                                            onClick={() =>
                                              r === myRank
                                                ? setMyRankSlug(null)
                                                : setMyRankSlug(r.slug)
                                            }
                                          />
                                        ))}
                                    </div>
                                  ) : null}
                                </div>
                              );
                            })}
                        </div>
                      </div>
                    ),
                  )}
                </div>
              </div>
            ),
          )}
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
                    onClick={() =>
                      r === myRank ? setMyRankSlug(null) : setMyRankSlug(r.slug)
                    }
                  />
                ))
              : null}
          </div>
        </>
      )}
    </>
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
