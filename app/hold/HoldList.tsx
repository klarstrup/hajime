import { getWeek } from "date-fns";
import Link from "next/link";
import type { ComponentProps } from "react";
import { eventsSources } from "../../sources/sources";
import { SourcesList } from "../../sources/SourcesList";
import { getClasses, ignoredFederations } from "../../sources/sourceUtils";
import { danishWeekDayRE, ranksByFederation } from "../../utils";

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

export default async function HoldList({
  myRank,
  federationSlug,
  clubSlug,
  only,
}: {
  myRank?: (typeof ranksByFederation)[keyof typeof ranksByFederation][number];
  federationSlug?: string;
  clubSlug?: string;
  only?: "kata" | "kamp";
}) {
  let nextWeekOfClasses = await getClasses();
  const myAge = myRank?.index && myRank.index < -10.5 ? 12 : 24;

  const mySource = clubSlug
    ? eventsSources.find((source) => source.sourceId === clubSlug)
    : undefined;

  nextWeekOfClasses = nextWeekOfClasses
    .filter(({ sourceId: slug }) => (clubSlug ? slug === clubSlug : true))
    .filter(({ type }) => (only ? type === only : true))
    .filter(({ rankRange }) =>
      myRank
        ? myRank.index >= (rankRange?.min ?? -Infinity) &&
          myRank.index <= (rankRange?.max ?? Infinity)
        : true,
    )
    .filter(({ ageRange }) =>
      myRank || (!federationSlug && !clubSlug)
        ? myAge >= (ageRange?.min ?? -Infinity) &&
          myAge <= (ageRange?.max ?? Infinity)
        : true,
    )
    .filter(({ federation }) =>
      federation && federationSlug
        ? // @ts-expect-error Array#includes type is stupid
          federation?.includes(federationSlug)
        : true,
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
        <div className="flex gap-2 items-center justify-between">
          <header className="text-xl flex gap-2 mt-2 items-center">
            <Link
              href="/"
              className="text-[1.75rem] md:text-[2rem] lg:text-[2.5rem] xl:text-[3rem] leading-tight"
            >
              🥋
            </Link>
            <span className="text-2xl xs:text-4xl font-extrabold">
              {only
                ? only === "kata"
                  ? "Katahold"
                  : "Kamphold"
                : "Karatehold"}
            </span>
            {myRank !== undefined && (
              <span className="text-sm min-w-15 flex flex-col relative">
                <Belt
                  rank={myRank}
                  href={`/hold`}
                  className="w-full absolute bottom-full"
                />
                <Link href={`/hold`} className="text-red-400 font-semibold">
                  {myRank.name}
                  {federationSlug && `, ${federationSlug}`}
                </Link>
              </span>
            )}
            {federationSlug && !myRank && (
              <Link
                className="text-sm leading-none text-red-400 font-semibold"
                href={"/hold"}
              >
                {federationSlug}
              </Link>
            )}
            {mySource && (
              <Link
                className="text-xs leading-none text-red-400 font-semibold "
                href={"/hold"}
              >
                {mySource.name}
              </Link>
            )}
          </header>
          <div className="text-right flex flex-col font-semibold">
            {myRank !== undefined || federationSlug || clubSlug || only ? (
              <Link
                className="text-xs 2xs:text-sm text-red-400 whitespace-nowrap"
                href="/hold"
              >
                Se alle karatehold
              </Link>
            ) : (
              <Link
                className="text-xs 2xs:text-sm text-red-400 whitespace-nowrap"
                href="/hold/kamp"
              >
                Se kamphold
              </Link>
            )}
            <Link
              className="text-xs 2xs:text-sm text-red-400 whitespace-nowrap"
              href="/"
            >
              Se karatetræf
            </Link>
          </div>
        </div>
        {nextWeekOfClasses.length === 0 && (
          <center className=" font-semibold text-2xl mt-4">
            Ingen {federationSlug ? federationSlug : ""} karatehold fundet 👊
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
                                        <Link
                                          href={
                                            clubSlug === c.sourceId
                                              ? `/hold`
                                              : `/hold/${c.sourceId}`
                                          }
                                          className="font-lighter text-xs text-red-400"
                                        >
                                          {c.source}
                                        </Link>
                                      </div>
                                      <div className="flex flex-row gap-2">
                                        {c.federation
                                          ?.filter(
                                            (f) =>
                                              !ignoredFederations.includes(f),
                                          )
                                          .map((f) => (
                                            <Link
                                              key={f}
                                              className="font-lighter text-xs text-red-400"
                                              href={
                                                f === federationSlug
                                                  ? `/hold`
                                                  : `/${f}/hold`
                                              }
                                            >
                                              {f}
                                            </Link>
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
                                            href={
                                              myRank === r
                                                ? `/hold`
                                                : (`/${c.federation}/hold/${r.slug}` as `/hold`)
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
      {federationSlug && federationSlug in ranksByFederation && (
        <>
          <div className="mt-4 text-gray-500">{federationSlug} grader:</div>
          <div className="flex flex-row justify-center gap-[1%] w-full mt-1 -mx-2 -mb-2 relative max-w-236">
            {federationSlug in ranksByFederation &&
            ranksByFederation[federationSlug as keyof typeof ranksByFederation]
              ? ranksByFederation[
                  federationSlug as keyof typeof ranksByFederation
                ].map((r) => (
                  <Belt
                    vertical
                    key={r.index}
                    rank={r}
                    className="relative"
                    href={
                      myRank === r
                        ? `/hold`
                        : (`/${federationSlug}/hold/${r.slug}` as `/hold`)
                    }
                  />
                ))
              : null}
          </div>
        </>
      )}
      <div className="h-24 flex flex-row gap-1">
        {(["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const).map((day) => {
          const dayClasses = nextWeekOfClasses.filter(
            (c) => c["weekday"] === day,
          );
          return (
            <div key={day} className="flex flex-col">
              <div className="flex-1 flex flex-col items-end justify-end">
                <div
                  style={{
                    width: "100%",
                    height:
                      (dayClasses.length / nextWeekOfClasses.length) * 100 +
                      "%",
                  }}
                  className="bg-gray-200"
                />
              </div>
              <div>{day}</div>
            </div>
          );
        })}
      </div>
      <div className=" mt-20 font-extralight flex flex-col w-full max-w-240 ">
        <div className="max-w-120 w-full self-center pl-12">
          <span className=" text-xl text-gray-500">holdkilder:</span>
        </div>
        <SourcesList
          eventsSources={eventsSources.filter((e) =>
            "federation" in e && e.federation && federationSlug
              ? // @ts-expect-error Array#includes type is stupid
                e.federation?.includes(federationSlug)
              : true,
          )}
          type="classes"
        />
      </div>
    </>
  );
}

function Belt({
  rank,
  vertical,
  ...htmlProps
}: {
  vertical?: boolean;
  rank: (typeof ranksByFederation)[keyof typeof ranksByFederation][number];
} & ComponentProps<typeof Link>) {
  return (
    <Link
      {...htmlProps}
      className={
        (htmlProps.className || "") +
        " inline-block " +
        (vertical ? "w-3 h-12" : "h-3")
      }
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
    </Link>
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
