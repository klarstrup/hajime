import { eventsSources, sourceCalendars } from "@/sources/sources";
import Link from "next/link";

export default function KilderPage() {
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
