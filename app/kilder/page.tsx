import { eventsSources, sourceCalendars } from "@/sources/sources";
import { fetchEvents, getClasses } from "@/sources/sourceUtils";
import type { LoadFailure } from "@/sources/sourceUtils";
import Link from "next/link";

// A mark for what couldn't be loaded, saying why when pointed at
function Failed({ failures }: { failures: LoadFailure[] }) {
  if (!failures.length) return null;
  return (
    <span
      title={`Kunne ikke hentes ved seneste opdatering: ${failures
        .map((failure) => failure.error)
        .join("; ")}`}
    >
      {" "}
      ⚠️
    </span>
  );
}

export default async function KilderPage() {
  // What the coming events and classes were last loaded with. Not the past
  // events: loading them is slow where they aren't cached yet, and they're
  // loaded the same way
  const [{ failures: eventFailures }, { failures: classFailures }] =
    await Promise.all([fetchEvents({ cotemporality: "future" }), getClasses()]);
  const failedSources = new Set(
    [...eventFailures, ...classFailures].map((failure) => failure.sourceId),
  );

  return (
    <div>
      <h1 className="text-3xl font-bold mb-4">Karatekilder</h1>
      <p>
        <Link href="/" className="text-red-500">
          Hajime
        </Link>{" "}
        ajourfører hold og træf fra {eventsSources.length} kilder.
      </p>
      <p>
        Automatisk indhenter vi træf fra{" "}
        {
          eventsSources.filter((e) =>
            sourceCalendars(e).some((c) => c.loadEvents),
          ).length
        }{" "}
        af dem, samt hold fra{" "}
        {eventsSources.filter((e) => "loadClasses" in e).length} af dem.
      </p>
      {failedSources.size > 0 && (
        <p>
          ⚠️ Ved seneste opdatering kunne {failedSources.size}{" "}
          {failedSources.size === 1 ? "kilde" : "kilder"} ikke hentes.
        </p>
      )}
      <br />
      <table>
        <thead>
          <tr>
            <th align="center">Træf</th>
            <th align="center" className="px-1">
              Hold
            </th>
            <th>Navn</th>
          </tr>
        </thead>
        <tbody>
          {eventsSources.map((source) => (
            <tr key={source.sourceId} className="border-t border-gray-300">
              <td align="center">
                {sourceCalendars(source).length
                  ? sourceCalendars(source).map(({ calendarUrl }) => (
                      <a
                        key={calendarUrl}
                        href={calendarUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        🗓️
                      </a>
                    ))
                  : "-"}{" "}
                {sourceCalendars(source).some((c) => c.loadEvents) ? "🌐" : "-"}
                <Failed
                  failures={eventFailures.filter(
                    (failure) => failure.sourceId === source.sourceId,
                  )}
                />
              </td>
              <td align="center">
                {"classesUrl" in source &&
                source.classesUrl &&
                typeof source.classesUrl === "string" ? (
                  <a
                    href={source.classesUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    ⏱️
                  </a>
                ) : (
                  "-"
                )}{" "}
                {"loadClasses" in source ? "🌐" : "-"}
                <Failed
                  failures={classFailures.filter(
                    (failure) => failure.sourceId === source.sourceId,
                  )}
                />
              </td>
              <td>
                {source.name}
                <div className="text-xs text-gray-500 font-[monospace]">
                  {source.sourceId}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
