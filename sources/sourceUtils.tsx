import { tz } from "@date-fns/tz";
import * as cheerio from "cheerio";
import {
  addDays,
  addMonths,
  addYears,
  areIntervalsOverlapping,
  endOfDay,
  format,
  isDate,
  isEqual,
  startOfDay,
  startOfMonth,
  startOfToday,
  startOfTomorrow,
  startOfYesterday,
} from "date-fns";
import { cacheLife } from "next/cache";
import { lookup, reverse } from "node:dns/promises";
import { convertIcsCalendar } from "ts-ics";
import type { ParseClassesOptions } from "../utils";
import {
  fuseCompare,
  parseHoldsportActivities,
  parseKlubmodulCalendar,
  parseKlubmodulTeamPlan,
  parseMentoclubTrainings,
  renderClasses,
} from "../utils";
import { eventsSources } from "./sources";
import type {
  HoldsportActivity,
  KlubModul,
  LoadParams,
  Mentoclub,
} from "./sourceTypes";

export const ignoredFederations = ["dif", "dai", "dgi", "dkc"];

class FetchError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "FetchError";
    this.status = status;
  }
}
// Some club sites' firewalls (e.g. ModSecurity) reject requests that don't
// look like they come from a browser
const browserHeaders = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Hajime.dk/6.7",
  Accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7",
  "Accept-Language": "da-DK,da;q=0.9,en;q=0.8",
};

// A few requests at a time for each key, the rest waiting their turn
const slots = new Map<string, { free: number; waiting: (() => void)[] }>();
const inSlot = async <T,>(key: string, task: () => Promise<T>) => {
  const slot = slots.get(key) ?? { free: 2, waiting: [] };
  slots.set(key, slot);
  if (slot.free > 0) slot.free--;
  else await new Promise<void>((go) => slot.waiting.push(go));
  try {
    return await task();
  } finally {
    const next = slot.waiting.shift();
    if (next) next();
    else slot.free++;
  }
};

// Clubs' sites share web hotels (One.com, UnoEuro), which turn away a client
// asking for many of their sites at once. A site's web hotel is its server's
// domain, "linux149.unoeuro.com" being UnoEuro's, or else the server itself
const webHotels = new Map<string, Promise<string>>();
const webHotelOf = (hostname: string) => {
  const known = webHotels.get(hostname);
  if (known) return known;
  const hotel = lookup(hostname)
    .then(({ address }) =>
      reverse(address).then(
        ([name]) => (name ? name.split(".").slice(-2).join(".") : address),
        () => address,
      ),
    )
    .catch(() => hostname);
  webHotels.set(hostname, hotel);
  return hotel;
};

// Turned away for asking too much: "429 Too Many Requests", "503 Service
// Unavailable", "508 Loop Detected", or the connection closed on us
const isTurnedAway = (err: unknown) =>
  (err instanceof FetchError && [429, 503, 508].includes(err.status)) ||
  (err instanceof TypeError &&
    (err.cause as { code?: string } | undefined)?.code === "UND_ERR_SOCKET");

// A couple of requests at a time to each web hotel, and those turned away
// wait longer each time and try again, within the cache's 300 s
export const fetch1 = async (url: string | URL) => {
  const hotel = await webHotelOf(new URL(url).hostname);
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await inSlot(hotel, () =>
        fetch(url, { headers: browserHeaders }),
      );
      if (!res.ok) {
        throw new FetchError(
          `Failed to fetch ${url}: ${res.status} ${res.statusText}`,
          res.status,
        );
      }
      return res;
    } catch (err) {
      if (!isTurnedAway(err) || attempt === 4) throw err;
      await new Promise((wait) =>
        setTimeout(wait, [10, 30, 60][attempt - 1] * 1000),
      );
    }
  }
};
export const fetchText = async (url: string | URL) =>
  (await fetch1(url)).text();
export const fetchJson = async <T,>(url: string | URL) =>
  (await fetch1(url)).json() as Promise<T>;
export const fetchIcsCalendar = async (url: string | URL) =>
  convertIcsCalendar(
    undefined,
    (await fetchText(url))
      .replace(
        /^(DTSTART:\d{8})$/gm,
        (_, p1) => `DTSTART;VALUE=DATE:${p1.slice(8)}`,
      )
      .replace(
        /^(DTEND:\d{8})$/gm,
        (_, p1) => `DTEND;VALUE=DATE:${p1.slice(6)}`,
      ),
  );
export const fetchIcsEvents = async (url: string | URL) =>
  ((await fetchIcsCalendar(url))?.events || []).map((e) => ({
    ...e,
    end: e.end?.date
      ? isEqual(e.end?.date, e.start?.date)
        ? {
            ...e.end,
            date: endOfDay(e.start.date, { in: tz("Europe/Copenhagen") }),
          }
        : e.end
      : {
          ...e.start,
          date: endOfDay(e.start.date, { in: tz("Europe/Copenhagen") }),
        },
  }));
export const fetch$ = async (url: string) => cheerio.load(await fetchText(url));

export const fetchClasses = async (
  url: URL | string,
  now: Date,
  options?: ParseClassesOptions,
) => renderClasses(await fetchText(url), now, options);
// Classes from a Klubmodul site's team plan, given its /cms/ base URL like
// fetchKlubModul's
export const fetchKlubmodulClasses = async (
  baseUrl: string,
  now: Date,
  options?: ParseClassesOptions,
) =>
  parseKlubmodulTeamPlan(
    await fetchText(new URL("teamoverviewplan.aspx", baseUrl)),
    now,
    options,
  );

// Holdsport's activities between two dates, for a club's calendar
const holdsportActivitiesUrl = (
  { clubId, contentId }: { clubId: number; contentId: number },
  start: Date,
  end: Date,
) => {
  const url = new URL(
    "https://www.holdsport.net/klub/hvidovre-karateskole/activities",
  );
  url.searchParams.set("club_id", String(clubId));
  url.searchParams.set("content_id", String(contentId));
  url.searchParams.set("activity_types", "null");
  url.searchParams.set("start", start.toISOString());
  url.searchParams.set("end", end.toISOString());
  url.searchParams.set("timeZone", "Europe/Copenhagen");
  return url;
};

// Weekly classes from the team trainings in a mento.club site's calendar
// over the next five weeks
export const fetchMentoclubClasses = async (
  baseUrl: string,
  now: Date,
  options?: ParseClassesOptions,
) => {
  const trainings = await getMentoclubTrainings(
    baseUrl,
    now,
    addDays(now, 35),
  ).catch((err) => {
    if (bannedFromMentoclub) return [];
    throw err;
  });
  return parseMentoclubTrainings(trainings, now, options);
};

// Weekly classes from the training sessions in a Holdsport club's calendar
// over the next five weeks
export const fetchHoldsportClasses = async (
  club: { clubId: number; contentId: number },
  now: Date,
  options?: ParseClassesOptions & { trainingTypes?: number[] },
) =>
  parseHoldsportActivities(
    await fetchJson<HoldsportActivity[]>(
      holdsportActivitiesUrl(club, now, addDays(now, 35)),
    ),
    now,
    options,
  );

export const fetchHoldsportEvents = async (
  {
    clubId,
    contentId,
  }: {
    clubId: number;
    contentId: number;
  },
  { cotemporality, now }: LoadParams,
) => {
  const start = cotemporality === "past" ? farPast : now;
  const end = cotemporality === "future" ? farFuture : now;
  const events = await fetchJson<HoldsportActivity[]>(
    holdsportActivitiesUrl({ clubId, contentId }, start, end),
  );
  return events.map((e) => ({
    ...e,
    title: cheerio
      .load(e.title)(".inner_event_wrapper > div")
      .eq(0)
      .text()
      .replace(cheerio.load(e.title)(".event_time").text(), ""),
    description: cheerio.load(e.tooltip).text(),
    start: new Date(e.start),
    end: e.end ? new Date(e.end) : null,
    location: cheerio
      .load(e.tooltip)(".activity_tooltip_subinfo")
      .has(".fa-location-pin")
      .text(),
  }));
};

// Weekly classes from a Klubmodul site's calendar over the next five weeks,
// for clubs whose team plan only lists memberships
export const fetchKlubmodulCalendarClasses = async (
  cmsUrl: string,
  now: Date,
  options?: ParseClassesOptions,
) => {
  const url = new URL("/cms/include/api/calendarj.aspx", cmsUrl);
  url.searchParams.set("start", now.toISOString());
  url.searchParams.set("end", addDays(now, 35).toISOString());
  return parseKlubmodulCalendar(
    // As the JSON has them: "2026-12-01T18:30"
    await fetchJson<
      (Omit<KlubModul.Event, "start" | "end"> & {
        start: string;
        end: string;
      })[]
    >(url),
    now,
    options,
  );
};

export const fetchKlubModul = (
  cmsUrl: string,
  { cotemporality, now }: LoadParams,
) => {
  const start = cotemporality === "past" ? farPast : now;
  const end = cotemporality === "future" ? farFuture : now;
  const calendarjUrl = new URL("/cms/include/api/calendarj.aspx", cmsUrl);
  calendarjUrl.searchParams.set("start", start.toISOString());
  calendarjUrl.searchParams.set("end", end.toISOString());

  return fetchJson<KlubModul.Event[]>(calendarjUrl).then((events) =>
    events.map((e) => ({
      ...e,
      location: [e.location, e.address].filter(Boolean).join(", "),
      linkEvent: e.linkEvent
        ? new URL(e.linkEvent, cmsUrl).toString()
        : undefined,
      start: new Date(e.start),
      end: new Date(e.end),
    })),
  );
};

// mento.club's sites are one service, behind Cloudflare, which turns away a
// client asking for many at once (429) as one web hotel
const fetchMentoclubTrainings = async (
  baseUrl: string,
  start: string,
  end: string,
) => {
  const url = new URL("/cms/gettrainings", baseUrl);
  url.searchParams.set("start", start);
  url.searchParams.set("end", end);
  return inSlot("mento.club", () =>
    fetchJson<Mentoclub.GettrainingsTraining[]>(url),
  );
};

// Outside Next.js (scripts, tests) there's no cache to keep things in
const keepFor = (profile: "minutes" | "max") => {
  try {
    if (profile === "max") cacheLife("max");
    else cacheLife("minutes");
  } catch {}
};

// One window of a site's calendar, cached: events and classes ask for the
// same windows. A window that's over doesn't change. The cache is shared by
// all server instances, which would each ask mento.club otherwise. A failure
// is kept only for minutes, to be asked again (no shorter: the classes and
// events caching it last longer), and is thrown outside the cache: thrown
// inside, it would fail the page
async function cachedMentoclubWindow(
  baseUrl: string,
  start: string,
  end: string,
): Promise<
  | { trainings: Mentoclub.GettrainingsTraining[] }
  | { error: string; status?: number }
> {
  "use cache: remote";
  try {
    const trainings = await fetchMentoclubTrainings(baseUrl, start, end);
    if (new Date(end) < new Date()) keepFor("max");
    return { trainings };
  } catch (err) {
    keepFor("minutes");
    return {
      error: err instanceof Error ? err.message : String(err),
      status: err instanceof FetchError ? err.status : undefined,
    };
  }
}

// mento.club blocks clients it doesn't like, with a 403, or a 410 from some
// networks. Every site it serves would then fail the same way, so it isn't
// asked again
let bannedFromMentoclub = false;
// A window, fetched once while it's being fetched
const pendingMentoclubWindows = new Map<
  string,
  Promise<Mentoclub.GettrainingsTraining[]>
>();
const fetchMentoclubWindow = (baseUrl: string, start: string, end: string) => {
  if (bannedFromMentoclub) throw new Error("Blocked by mento.club");
  const key = [baseUrl, start, end].join(" ");
  const pending =
    pendingMentoclubWindows.get(key) ??
    cachedMentoclubWindow(baseUrl, start, end)
      .then((result) => {
        if ("trainings" in result) return result.trainings;
        if (result.status === 403 || result.status === 410) {
          if (!bannedFromMentoclub) {
            console.error("Blocked by mento.club, not asking it again");
          }
          bannedFromMentoclub = true;
        }
        throw new FetchError(result.error, result.status ?? 0);
      })
      .finally(() => pendingMentoclubWindows.delete(key));
  pendingMentoclubWindows.set(key, pending);
  return pending;
};

// A site's calendar between two dates. It gives about two months at a time,
// asked for in whole pairs of months (January–February, March–April, …) so
// that any two ranges share their windows. Times are local: "2026-12-02
// 17:00:00"
const getMentoclubTrainings = async (baseUrl: string, from: Date, to: Date) => {
  const copenhagen = { in: tz("Europe/Copenhagen") };
  const first = startOfMonth(from, copenhagen);
  const windows: string[] = [];
  for (
    let start = addMonths(first, -(first.getMonth() % 2), copenhagen);
    start < to;
    start = addMonths(start, 2, copenhagen)
  ) {
    windows.push(new Date(+start).toISOString());
  }
  windows.push(
    new Date(+addMonths(windows.at(-1)!, 2, copenhagen)).toISOString(),
  );
  const trainings = (
    await Promise.all(
      windows
        .slice(0, -1)
        .map((start, i) =>
          fetchMentoclubWindow(baseUrl, start, windows[i + 1]),
        ),
    )
  ).flat();
  const [after, before] = [from, to].map((date) =>
    format(date, "yyyy-MM-dd HH:mm:ss", copenhagen),
  );
  const keys = trainings.map((training) =>
    [training.teamid, training.title, training.start].join(" "),
  );
  return trainings.filter(
    (training, i) =>
      training.start >= after &&
      training.start < before &&
      // A session in two windows, across their boundary
      keys.indexOf(keys[i]) === i,
  );
};

export const fetchMentoclub = async (
  baseUrl: string,
  { cotemporality, now }: LoadParams,
) => {
  if (!process.env.VERCEL) return [];

  const from = cotemporality === "future" ? now : new Date(2019, 0);
  const to = cotemporality === "past" ? now : addYears(now, 1);

  return (
    await getMentoclubTrainings(baseUrl, from, to).catch((err) => {
      if (bannedFromMentoclub) return [];
      throw err;
    })
  )
    .map((training) => ({
      ...training,
      id: training.id + "-" + training.ident,
      start: new Date(training.start),
      end: new Date(training.end),
      url: training.ident
        ? new URL(`/event/${training.ident}`, baseUrl).toString()
        : undefined,
    }))
    .filter((training) => training.teamid === -1);
};

const farPast = new Date(2010, 0, 1);
const farFuture = new Date(2030, 0, 1);

export const getClasses = async () => {
  "use cache";

  const now = new Date(startOfToday({ in: tz("Europe/Copenhagen") }));

  const anySourceHasOnly = eventsSources.some(
    (source) => "only" in source && source.only,
  );

  return Promise.all(
    eventsSources
      .filter((source) =>
        anySourceHasOnly ? "only" in source && source.only : true,
      )
      .filter((source) =>
        !anySourceHasOnly ? !("skip" in source) || !source.skip : true,
      )
      .flatMap(
        (source) =>
          "loadClasses" in source &&
          source.loadClasses &&
          source
            .loadClasses({ now })
            .then((classes) =>
              classes.map((c) => ({
                ...c,
                source: source.name,
                sourceId: source.sourceId,
                classesUrl:
                  "classesUrl" in source ? source.classesUrl : undefined,
                federation:
                  "federation" in source ? source.federation : undefined,
              })),
            )
            .catch((err) => {
              console.error(
                `Error loading classes for source: ${source.sourceId}`,
                err,
              );

              return [];
            }),
      ),
  ).then((classes) => classes.flat().filter(Boolean));
};

function eventsAreCoinciding(
  event1: Awaited<ReturnType<typeof getSortedEvents>>[number][number],
  event2: Awaited<ReturnType<typeof getSortedEvents>>[number][number],
) {
  if (!event1.start) console.warn("Event 1 has no start date", event1);
  if (!event2.start) console.warn("Event 2 has no start date", event2);
  return areIntervalsOverlapping(
    {
      start: startOfDay(event1.start!, { in: tz("Europe/Copenhagen") }),
      end:
        event1.end ?? endOfDay(event1.start!, { in: tz("Europe/Copenhagen") }),
    },
    {
      start: startOfDay(event2.start!, { in: tz("Europe/Copenhagen") }),
      end:
        event2.end ?? endOfDay(event2.start!, { in: tz("Europe/Copenhagen") }),
    },
  );
}

export const fetchEvents = async ({
  cotemporality,
}: {
  cotemporality: "past" | "future";
}) => {
  "use cache";
  // a TZDate will stringify with its local time zone representation, which parsers can
  // fail to parse, so we convert it to a standard Date object which always toISOString()'s in Z(UTC)
  const now =
    cotemporality === "past"
      ? new Date(startOfTomorrow({ in: tz("Europe/Copenhagen") }))
      : new Date(startOfYesterday({ in: tz("Europe/Copenhagen") }));

  // For debugging
  const anySourceHasOnly = eventsSources.some(
    (source) => "only" in source && source.only,
  );

  return Promise.all(
    eventsSources
      .filter((source) =>
        anySourceHasOnly ? "only" in source && source.only : true,
      )
      .filter((source) =>
        !anySourceHasOnly ? !("skip" in source) || !source.skip : true,
      )
      .map((source) => {
        if (!("loadEvents" in source)) return [];
        if (process.env.VERCEL) {
          console.time(
            `Loading events for source: ${source.name} ${source.calendarUrl} ${cotemporality}`,
          );
        }
        const events = source
          .loadEvents({ cotemporality, now })
          .then((events) =>
            events.map((e) => ({
              federation:
                "federation" in source
                  ? source.federation
                  : "federation" in e
                    ? e.federation
                    : undefined,
              ...e,
              source: source.name,
              sourceId: source.sourceId,
              sourceCalendarUrl: source.calendarUrl,
            })),
          );

        return events
          .catch((err) => {
            console.error(
              `Error loading events for source: ${source.name}`,
              err,
            );

            return [];
          })
          .finally(() => {
            if (process.env.VERCEL) {
              console.timeEnd(
                `Loading events for source: ${source.name} ${source.calendarUrl} ${cotemporality}`,
              );
            }
          });
      }),
  ).then((events) => events.flat());
};

export const getSortedEvents = async ({
  cotemporality,
}: {
  cotemporality: "past" | "future";
}) => {
  "use cache";
  const now =
    cotemporality === "past"
      ? new Date(startOfTomorrow({ in: tz("Europe/Copenhagen") }))
      : new Date(startOfYesterday({ in: tz("Europe/Copenhagen") }));

  const allEvents = await fetchEvents({ cotemporality });

  const sortedEvents = allEvents
    .map((e) => {
      let title =
        "summary" in e
          ? e.summary || null
          : "title" in e
            ? e.title
            : "name" in e
              ? e.name
              : "eventname_raw" in e
                ? e.eventname_raw
                : // ical events can actually omit the summary field, so we fall back to null if no title is found
                  (e satisfies never) && null;

      if (title) {
        for (const f of e.federation || []) {
          if (title.toLowerCase().includes(f.toLowerCase())) {
            title = title
              .replace(new RegExp(f, "i"), "")
              .trim()
              // Remove any leading hyphen after federation removal
              .replace(/^-/, "");
          }
        }

        title = title
          .replace(/–/g, "-")
          .replace(/DAO Graduering/i, "Dangraduering")
          .replace(/dan graduering/i, "Dangraduering")
          .replace(/dan-graduering/i, "Dangraduering")
          .replace(/sortbæltegradueringen/i, "Dangraduering")
          .replace("DANMARKSMESTERSKABERNE", "Danmarksmesterskaberne")
          .replace(/ - Holbæk/g, "")
          .replace(/^DM$/, "Danmarksmesterskaberne")
          .replace(/^DM /, "Danmarksmesterskaberne ")
          .replace(/ DM$/, " Danmarksmesterskaberne")
          .replace(/^Dansk/i, "")
          .replace(/^Børne/i, "")
          .replace("SAVE THE DATE", "")
          .trim()
          .replace(/^-/, "")
          .trim();
      }

      return {
        ...e,
        id: String(
          e.sourceId +
            "-" +
            ("uid" in e
              ? e.uid
              : "id" in e
                ? e.id
                : "fullUrl" in e
                  ? e.fullUrl
                  : "url" in e
                    ? e.url
                    : (e satisfies never)),
        ),
        url:
          "fullUrl" in e
            ? e.fullUrl
            : "url" in e
              ? e.url
              : "linkEvent" in e
                ? e.linkEvent
                : "entityId" in e && e.entityId
                  ? `https://kumitetechnology.com/en/tournament/${e.entityId}/`
                  : /*"origin_url" in e
                  ? e.origin_url
                  :*/ undefined,
        title,
        start:
          "structuredContent" in e
            ? new Date(e.structuredContent.startDate)
            : "start" in e
              ? isDate(e.start)
                ? e.start
                : isDate(e.start?.date)
                  ? e.start.date
                  : undefined
              : "date" in e
                ? new Date(e.date)
                : "start_time" in e
                  ? new Date(e.start_time * 1000)
                  : (e satisfies never),
        end:
          "structuredContent" in e
            ? new Date(e.structuredContent.endDate)
            : "end" in e
              ? isDate(e.end)
                ? e.end
                : e.end?.date
                  ? new Date(e.end.date)
                  : undefined
              : "end_time" in e
                ? new Date(e.end_time * 1000)
                : undefined,
        location:
          ("address" in e && typeof e.address === "object"
            ? e.address.fullAddress
            : "location" in e && typeof e.location === "object" && e.location
              ? [
                  e.location.addressTitle,
                  e.location.addressLine1,
                  e.location.addressLine2,
                  e.location.addressCountry,
                ]
                  .filter((s) => s.trim())
                  .join(", ")
              : "location" in e && typeof e.location === "string"
                ? e.location
                : "venue" in e
                  ? typeof e.venue === "string"
                    ? e.venue
                    : e.venue.full_address
                  : ""
          )
            .trim()
            .replace(/\s+/g, " ")
            .replace(/, ,/g, ",")
            .replace(/ ,/g, ",")
            .replace(/Denmark/gi, "Danmark")
            .replace("Copenhagen", "København")
            .replace("Roskilde Karateklub", "Roskilde Karate Klub")
            .replace(/^Danmark$/, "")
            .replace(/, Danmark/gi, "")
            .replace(/, DK/gi, "")
            .trim() || undefined,
      };
    })
    .filter((e): e is typeof e & { title: string } => Boolean(e.title))
    .filter(
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      (e, i, l): e is (typeof l)[number] & { start: Date } => {
        if (!e.start) {
          console.warn("Event has no start date:", e);
          return false;
        }
        return (
          e.start &&
          (cotemporality === "past"
            ? e.start <= now
            : e.end
              ? e.end >= now
              : e.start >= now)
        );
      },
    )
    .filter(
      // roughly filter out training and internal club events for now
      (e) => {
        const title = e.title.toLowerCase();
        const location = (e.location || "").toLowerCase();
        return (
          !title.includes("træning") &&
          !title.includes("tilmelding") &&
          !title.includes("prøvetime") &&
          !title.includes("lukket") &&
          !title.includes("bestyrelsesmøde") &&
          !title.includes("bestyrelsemøde") &&
          !title.includes("instruktørmøde") &&
          !title.includes("assistentmøde") &&
          !title.includes("åben dojo") &&
          !title.includes("generalforsamling") &&
          !title.includes("chefinstruktørmøde") &&
          !title.includes("aspirantsamling") &&
          !title.includes("talent") &&
          !title.includes("julefrokost") &&
          !title.includes("juletræsfest") &&
          !title.includes("ferie") &&
          !title.includes("frivillig fredag") &&
          !title.includes("aflyst") &&
          !title.includes("klublejr") &&
          !title.includes("udskydes") &&
          !title.includes("placeholder") &&
          !title.includes("afslutning") &&
          !title.includes("rengøringsdojo") &&
          !title.includes("tekken") &&
          !title.includes("juleklip") &&
          !title.includes("julemiddag") &&
          !title.includes("fælles middag") &&
          !title.includes("nissecup") &&
          !title.includes("hygge") &&
          !title.includes("grill") &&
          !title.includes("gløgg") &&
          !title.includes("filmaften") &&
          !title.includes("fællesmøde") &&
          !title.includes("pizza og hygge") &&
          !title.includes("lalandia") &&
          !title.includes("kagami biraki") &&
          !title.includes("opstart") &&
          !title.includes("arbejdsdag") &&
          !title.includes("bestyrelsen") &&
          !title.includes("fastelavn") &&
          !title.includes("halloween") &&
          !title.includes("miniput") &&
          !title.includes("klubmesterskab") &&
          !title.includes("bjj") &&
          !title.includes("kr. himmelfartsdag") &&
          !title.includes("erstatningslokaler") &&
          !title.includes("store bededag") &&
          !title.includes("aflysning") &&
          !title.includes("bus til") &&
          !title.includes("gæsteinstruktør") &&
          !title.includes("førstehjælpskursus") &&
          !title.includes("kristi himmelfartsdag") &&
          !title.includes("latvia grand prix") &&
          !title.includes("arawaza cup") &&
          !title.includes("czech open") &&
          !title.includes("polish open") &&
          !title.includes("slovakia grand prix") &&
          !title.match(/^test$/i) &&
          !title.match(/^test /i) &&
          !title.includes("swedish karate open") &&
          !(
            (title.includes("graduering") || title.includes("gradering")) &&
            !title.includes("dangraduering") &&
            !title.includes("sortbæltegraduering") &&
            !title.includes("dan graduering")
          ) &&
          !location.includes("spanien") &&
          !location.includes("ungarn") &&
          !location.includes("finland") &&
          !location.includes("montesilvano") &&
          !location.includes("letland") &&
          !location.includes("tokyo") &&
          !location.includes("georgia") &&
          !location.includes("sverige") &&
          !location.includes("sweden") &&
          !location.includes("barcelona") &&
          !location.includes("united kingdom") &&
          !location.includes("slovakia") &&
          !location.includes("helsingborg") &&
          !location.includes("norway") &&
          !location.includes("malmø") &&
          !location.includes("tyskland") &&
          !location.includes("zoom")
        );
      },
    )
    .sort((a, b) =>
      cotemporality === "past"
        ? (b.start?.valueOf() ?? 0) - (a.start?.valueOf() ?? 0)
        : (a.start?.valueOf() ?? 0) - (b.start?.valueOf() ?? 0),
    )
    .sort((a, b) => {
      // sort by event hours
      const aLength = a.start
        ? (a.end || a.start).valueOf() - a.start.valueOf()
        : 0;
      const bLength = b.start
        ? (b.end || b.start).valueOf() - b.start.valueOf()
        : 0;
      return bLength - aLength;
    })
    .sort((a, b) => a.title.localeCompare(b.title));

  const groupedEvents: [
    (typeof sortedEvents)[number],
    ...(typeof sortedEvents)[number][],
  ][] = [];

  for (const event of sortedEvents) {
    // if a similar event is already in groupedEvents, add this to the same group
    const existingGroup = groupedEvents.find((group) =>
      group.some(
        (e) =>
          fuseCompare(e.title, event.title) < 0.3 &&
          eventsAreCoinciding(e, event) &&
          (e.location && event.location
            ? fuseCompare(e.location, event.location) < 0.42
            : true),
      ),
    );

    if (existingGroup) {
      existingGroup.push(event);
    } else {
      groupedEvents.push([event]);
    }
  }

  const groupedEvents2 = groupedEvents
    .map((events) =>
      events
        .sort((a, b) =>
          cotemporality === "past"
            ? (b.start?.valueOf() ?? 0) - (a.start?.valueOf() ?? 0)
            : (a.start?.valueOf() ?? 0) - (b.start?.valueOf() ?? 0),
        )
        .sort((a, b) => {
          // sort by event hours
          const aLength =
            a.end && a.start ? a.end.valueOf() - a.start.valueOf() : 0;
          const bLength =
            b.end && b.start ? b.end.valueOf() - b.start.valueOf() : 0;
          return aLength - bLength;
        })
        .sort((a, b) => {
          // sort by event days
          const aDays =
            a.end && a.start
              ? Math.ceil(
                  (endOfDay(a.end, { in: tz("Europe/Copenhagen") }).valueOf() -
                    startOfDay(a.start, {
                      in: tz("Europe/Copenhagen"),
                    }).valueOf()) /
                    (1000 * 60 * 60 * 24),
                )
              : 0;
          const bDays =
            b.end && b.start
              ? Math.ceil(
                  (endOfDay(b.end, { in: tz("Europe/Copenhagen") }).valueOf() -
                    startOfDay(b.start, {
                      in: tz("Europe/Copenhagen"),
                    }).valueOf()) /
                    (1000 * 60 * 60 * 24),
                )
              : 0;

          return bDays - aDays;
        }),
    )
    .sort(([a], [b]) =>
      cotemporality === "past"
        ? (b.start?.valueOf() ?? 0) - (a.start?.valueOf() ?? 0)
        : (a.start?.valueOf() ?? 0) - (b.start?.valueOf() ?? 0),
    );

  // console.log(groupedEvents2.map((group) => group.map((e) => e.title)));

  return groupedEvents2;
};
