import Link from "next/link";
import { Suspense } from "react";
import {
  clubs,
  eventsSources,
  federations,
  ignoredFederations,
} from "../../sources/sources";
import { SourcesList } from "../../sources/SourcesList";
import { getClasses } from "../../sources/sourceUtils";
import HoldListContents, { HoldListFallback } from "./HoldListContents";

export default async function HoldList() {
  const { classes: nextWeekOfClasses } = await getClasses();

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
              Karatehold
            </span>
          </header>
          <div className="text-right flex flex-col font-semibold">
            <Link
              className="text-xs 2xs:text-sm text-red-400 whitespace-nowrap"
              href="/"
            >
              Se karatetræf
            </Link>
          </div>
        </div>
        <Suspense
          fallback={
            <HoldListFallback federations={federations} clubs={clubs} />
          }
        >
          <HoldListContents
            classes={nextWeekOfClasses}
            ignoredFederations={ignoredFederations}
            federations={federations}
            clubs={clubs}
          />
        </Suspense>
      </div>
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
                  className="bg-gray-400"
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
          eventsSources={eventsSources.filter((e) => "loadClasses" in e)}
          type="classes"
        />
      </div>
    </>
  );
}
