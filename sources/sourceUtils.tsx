import { tz } from "@date-fns/tz";
import * as cheerio from "cheerio";
import {
  addDays,
  addMonths,
  addYears,
  endOfDay,
  format,
  isDate,
  startOfDay,
  startOfMonth,
  startOfToday,
  startOfTomorrow,
  startOfYesterday,
} from "date-fns";
import { cacheLife } from "next/cache";
import { createHash } from "node:crypto";
import { lookup, reverse } from "node:dns/promises";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ParseClassesOptions, TribeEvent } from "../utils.server";
import {
  allDayEnd,
  canBeSameCamp,
  canBeSamePlace,
  compareEventTitles,
  internationalChampionship,
  isGenericTitle,
  namesBoth,
  severalNamesRE,
  shareName,
  withoutRepeatedPlaceParts,
  withoutOwnDate,
  withoutClasses,
  withDaysJoined,
  danishTime,
  facebookNextPage,
  parseEventsTable,
  parseFacebookEvents,
  parseHoldsportActivities,
  parseIcsEvents,
  parseKlubmodulCalendar,
  parseKlubmodulTeamPlan,
  parseMentoclubTrainings,
  parseTribeEvents,
  parseYearListEvents,
  renderClasses,
} from "../utils.server";
import { eventsSources } from "./sources";
import type {
  HoldsportActivity,
  KlubModul,
  LoadParams,
  Mentoclub,
} from "./sourceTypes";

class FetchError extends Error {
  status: number;
  // How long the server asked us to wait before asking again, in ms
  retryAfter?: number;
  constructor(message: string, status: number, retryAfter?: number) {
    super(message);
    this.name = "FetchError";
    this.status = status;
    this.retryAfter = retryAfter;
  }
}
// "Retry-After: 30", or a date, within reason
const retryAfterOf = (res: Response) => {
  const header = res.headers.get("retry-after")?.trim();
  if (!header) return undefined;
  const ms = /^\d+$/.test(header)
    ? Number(header) * 1000
    : Date.parse(header) - Date.now();
  return ms > 0 ? Math.min(ms, 120_000) : undefined;
};
// Some club sites' firewalls (e.g. ModSecurity) reject requests that don't
// look like they come from a browser
const browserHeaders = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Hajime.dk/6.7",
  Accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7",
  "Accept-Language": "da-DK,da;q=0.9,en;q=0.8",
};

// Each web hotel's queue: a couple of requests at a time, or as many as it
// takes and spaced out as it needs, the rest waiting their turn, and none
// while it cools off after turning one away, or at all once it's shut us out.
// A waiting request's priority says when its turn comes (see nextWaiting)
type Hotel = {
  free: number;
  waiting: { go: () => void; priority: number[] }[];
  // The time between one request starting and the next, and when the last
  // one did, in ms
  gap: number;
  started: number;
  // When it can be asked again, and how many times in a row it's turned us
  // away
  until: number;
  strikes: number;
  shut?: Error;
};
const hotels = new Map<string, Hotel>();
const hotelNamed = (
  name: string,
  { slots = 2, gap = 0 }: { slots?: number; gap?: number } = {},
) => {
  const hotel = hotels.get(name) ?? {
    free: slots,
    waiting: [],
    gap,
    started: 0,
    until: 0,
    strikes: 0,
  };
  hotels.set(name, hotel);
  return hotel;
};
// The waiting request that goes next: the one with the lowest priority, its
// numbers compared one by one, and of those the one that's waited longest
const comparePriorities = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
};
const nextWaiting = (hotel: Hotel) => {
  let next = 0;
  hotel.waiting.forEach((waiting, i) => {
    if (comparePriorities(waiting.priority, hotel.waiting[next].priority) < 0) {
      next = i;
    }
  });
  return hotel.waiting.splice(next, 1).at(0);
};
const inSlot = async <T,>(
  hotel: Hotel,
  priority: number[] = [],
  task: () => Promise<T>,
) => {
  if (hotel.free > 0) hotel.free--;
  else {
    await new Promise<void>((go) => hotel.waiting.push({ go, priority }));
  }
  try {
    // A cooldown can be extended while it's waited out
    const readyAt = () => Math.max(hotel.until, hotel.started + hotel.gap);
    while (readyAt() > Date.now()) {
      await new Promise((wake) => setTimeout(wake, readyAt() - Date.now()));
    }
    if (hotel.shut) throw hotel.shut;
    hotel.started = Date.now();
    return await task();
  } finally {
    const next = nextWaiting(hotel);
    if (next) next.go();
    else hotel.free++;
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
// Unavailable", "508 Loop Detected", or the connection closed on us or not
// made in time
const isTurnedAway = (err: unknown) =>
  (err instanceof FetchError && [429, 503, 508].includes(err.status)) ||
  (err instanceof TypeError &&
    ["UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT", "ECONNRESET"].includes(
      (err.cause as { code?: string } | undefined)?.code ?? "",
    ));

// A request turned away makes its whole hotel wait, as long as it asks or
// longer each time in a row. One turned away while it's cooling off was
// already on its way, and no reason to wait longer
const coolDown = (hotel: Hotel, err: unknown) => {
  if (hotel.until <= Date.now()) hotel.strikes++;
  const backoff = [10, 30, 60][Math.min(Math.max(hotel.strikes, 1), 3) - 1];
  hotel.until = Math.max(
    hotel.until,
    Date.now() +
      ((err instanceof FetchError && err.retryAfter) || backoff * 1000),
  );
};

// A couple of requests at a time to each web hotel, or to the one named, and
// those turned away tried again once it's cooled off. The cooldown starts
// before the request gives up its place, or the next would go ahead of it.
// priority places it in the queue (see nextWaiting)
export const fetch1 = async (
  url: string | URL,
  hotelName?: string,
  init?: RequestInit,
  priority?: number[],
) => {
  const hotel = hotelNamed(
    hotelName ?? (await webHotelOf(new URL(url).hostname)),
  );
  for (let attempt = 1; ; attempt++) {
    try {
      return await inSlot(hotel, priority, async () => {
        try {
          const res = await fetch(url, {
            ...init,
            headers: { ...browserHeaders, ...init?.headers },
          });
          if (!res.ok) {
            throw new FetchError(
              `Failed to fetch ${url}: ${res.status} ${res.statusText}`,
              res.status,
              retryAfterOf(res),
            );
          }
          hotel.strikes = 0;
          return res;
        } catch (err) {
          if (isTurnedAway(err)) coolDown(hotel, err);
          throw err;
        }
      });
    } catch (err) {
      if (!isTurnedAway(err) || attempt === 4) throw err;
    }
  }
};

const building = () => process.env.NEXT_PHASE === "phase-production-build";

// What builds fetched, kept for the builds after them: a build's caches start
// empty, and fetching every source again takes minutes, mento.club's most.
// Next.js's build cache folder is kept between builds, by Vercel too. A day
// old is new enough, as the pages built with it are made again from fresh
// data 15 minutes after they're deployed
const keptForBuilds = 24 * 60 * 60_000;
const keptResponsePath = (url: string | URL) =>
  path.join(
    /* turbopackIgnore: true */ process.cwd(),
    ".next/cache/fetched",
    createHash("sha1").update(String(url)).digest("hex") + ".json",
  );
export const readKeptResponse = async (
  url: string | URL,
  maxAge = keptForBuilds,
) => {
  try {
    const kept = JSON.parse(await readFile(keptResponsePath(url), "utf8")) as {
      url: string;
      fetchedAt: number;
      text: string;
    };
    return kept.url === String(url) && Date.now() - kept.fetchedAt < maxAge
      ? kept.text
      : undefined;
  } catch {
    return undefined;
  }
};
const keepResponse = async (url: string | URL, text: string) => {
  try {
    const file = keptResponsePath(url);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(
      file,
      JSON.stringify({ url: String(url), fetchedAt: Date.now(), text }),
    );
  } catch {}
};

// A response's text. While building, an earlier build's copy is used if there
// is one. isWorthKeeping decides which responses are saved for later builds,
// and which saved copies may be used
export const fetchText = async (
  url: string | URL,
  hotelName?: string,
  init?: RequestInit,
  isWorthKeeping: (text: string) => boolean = () => true,
) => {
  if (!building()) return (await fetch1(url, hotelName, init)).text();
  const kept = await readKeptResponse(url);
  if (kept !== undefined && isWorthKeeping(kept)) return kept;
  const text = await (await fetch1(url, hotelName, init)).text();
  if (isWorthKeeping(text)) await keepResponse(url, text);
  return text;
};
export const fetchJson = async <T,>(url: string | URL, hotelName?: string) =>
  JSON.parse(await fetchText(url, hotelName)) as T;
export const fetchIcsEvents = async (url: string | URL) =>
  parseIcsEvents(await fetchText(url));
// A WordPress site's events from The Events Calendar, past and upcoming:
// "https://middelfartkarate.dk". Its API gives at most 50 at a time
export const fetchTribeEvents = async (siteUrl: string) => {
  const events: TribeEvent[] = [];
  let url: string | undefined =
    `${siteUrl}/wp-json/tribe/events/v1/events?start_date=2000-01-01&per_page=50`;
  while (url) {
    const page: { events: TribeEvent[]; next_rest_url?: string } =
      await fetchJson(url);
    events.push(...page.events);
    url = page.next_rest_url;
  }
  return parseTribeEvents(events);
};
export const fetch$ = async (url: string, hotelName?: string) =>
  cheerio.load(await fetchText(url, hotelName));

export const fetchClasses = async (
  url: URL | string,
  now: Date,
  options?: ParseClassesOptions,
) => renderClasses(await fetchText(url), now, options);
// Events from a page's table of them: "Dato", "Aktivitet", "Sted"
// Facebook answers a page's events to what looks like a browser going to it:
// asked with only a browser's user agent and language, it said 400
const facebookHeaders = {
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  "Sec-Fetch-User": "?1",
  "Upgrade-Insecure-Requests": "1",
};
// The query Facebook's page asks for the next events with, on scrolling to
// the bottom of its list. Facebook gives it a new id now and then: it's in
// the page's scripts, as
// __d("ProfileCometAppCollectionEventsRendererPaginationQuery_facebookRelayOperation",…,a.exports="…")
const facebookEventsQuery = {
  name: "ProfileCometAppCollectionEventsRendererPaginationQuery",
  id: "29241959972165780",
};
// A tab of a Facebook page, from the page's link:
// "https://www.facebook.com/profile.php?id=100063654665814" or
// "https://www.facebook.com/AalborgmixedKarate"
function facebookTab(pageUrl: string, tab: string) {
  const url = new URL(pageUrl);
  if (url.searchParams.has("id")) url.searchParams.set("sk", tab);
  else url.pathname = url.pathname.replace(/\/?$/, `/${tab}`);
  return url.toString();
}
// A Facebook page's upcoming or past events, from its link. The page has the
// first several, and Facebook gives 10 more at a time: up to 30 times, and
// those it gave if it stops
export const fetchFacebookEvents = async (
  pageUrl: string,
  { cotemporality }: LoadParams,
) => {
  const url = facebookTab(
    pageUrl,
    cotemporality === "future"
      ? "upcoming_hosted_events"
      : "past_hosted_events",
  );
  // Only save pages that have events. When Facebook is throttling us, it can
  // answer with a page that has none, and later builds would reuse that empty
  // page for a whole day
  const page = await fetchText(
    url,
    undefined,
    { headers: facebookHeaders },
    (text) => parseFacebookEvents(text).length > 0,
  );
  const events = parseFacebookEvents(page);

  // A token the page has for asking Facebook more without logging in
  const lsd = page.match(/"LSD",\[\],\{"token":"([^"]+)"/)?.[1];
  let next = facebookNextPage(page);
  for (let asked = 0; lsd && next && asked < 30; asked++) {
    try {
      const answer = await (
        await fetch1("https://www.facebook.com/api/graphql/", undefined, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "X-FB-LSD": lsd,
            Origin: "https://www.facebook.com",
            "Sec-Fetch-Site": "same-origin",
            "Sec-Fetch-Mode": "cors",
            "Sec-Fetch-Dest": "empty",
          },
          body: new URLSearchParams({
            av: "0",
            __user: "0",
            __a: "1",
            lsd,
            fb_api_caller_class: "RelayModern",
            fb_api_req_friendly_name: facebookEventsQuery.name,
            variables: JSON.stringify({ count: 10, scale: 1, ...next }),
            server_timestamps: "true",
            doc_id: facebookEventsQuery.id,
          }),
        })
      ).text();
      const more = parseFacebookEvents(answer);
      if (!more.length) {
        console.warn(
          `Facebook gave none of ${url}'s next events: has ${facebookEventsQuery.name} a new id?`,
          answer.slice(0, 500),
        );
      }
      events.push(...more);
      next = facebookNextPage(answer);
    } catch (error) {
      console.warn(`Stopped reading ${url}'s events:`, error);
      break;
    }
  }
  return events.filter(
    (event, index) => events.findIndex((e) => e.id === event.id) === index,
  );
};

// A source's calendar of a Facebook page's events, from the page's link:
// "https://www.facebook.com/profile.php?id=100063654665814" or
// "https://www.facebook.com/AalborgmixedKarate"
export function facebookCalendar(pageUrl: string) {
  return {
    calendarUrl: facebookTab(pageUrl, "events"),
    loadEvents: (loadParams: LoadParams) =>
      fetchFacebookEvents(pageUrl, loadParams),
  };
}

export const fetchTableEvents = async (
  url: URL | string,
  { now }: LoadParams,
) => parseEventsTable(await fetchText(url), now);
// Events from a page that lists them under their years: "2027", "1. marts -
// 9. Shobu Ippon Tournament, Hørsholm"
export const fetchYearListEvents = async (url: URL | string) =>
  parseYearListEvents(await fetchText(url));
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
// over the next five weeks. Not on the dev server: it takes a cache waiting
// over 10 s on mento.club's queue, a second a request, for a deadlock, and
// cuts it off. Scripts and tests still can
export const fetchMentoclubClasses = async (
  baseUrl: string,
  now: Date,
  options?: ParseClassesOptions,
) => {
  if (process.env.NODE_ENV === "development") return [];
  const trainings = await getMentoclubTrainings(
    baseUrl,
    now,
    addDays(now, 35),
  ).catch((err) => {
    if (mentoclub.shut) return [];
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
    // An all-day event ends at the next day's midnight
    end: e.end
      ? e.allDay
        ? allDayEnd(new Date(e.start), new Date(e.end))
        : new Date(e.end)
      : null,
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

  return fetchJson<
    (Omit<KlubModul.Event, "start" | "end"> & { start: string; end: string })[]
  >(calendarjUrl).then((events) =>
    events.map((e) => ({
      ...e,
      // Its place and its address, unless the place has it already: Itosu-kai
      // Dragør's "ishøj" at "ishøj"
      location: [
        e.location,
        e.address &&
        !e.location?.toLowerCase().includes(e.address.toLowerCase())
          ? e.address
          : "",
      ]
        .filter(Boolean)
        .join(", "),
      // Relative to the /cms/ folder, "ProfileEventEnrollment.aspx?EventID=334",
      // however the site's URL is given: "https://undloese-sport.dk"
      linkEvent: e.linkEvent
        ? new URL(e.linkEvent, new URL("/cms/", cmsUrl)).toString()
        : undefined,
      // In Danish time: "2026-12-01T18:30"
      start: danishTime(e.start),
      end: danishTime(e.end),
    })),
  );
};

// mento.club's sites are one service, behind Cloudflare, which turns away a
// client asking for more than about one a second for long (429), and soon
// blocks one that keeps asking: one web hotel, whatever their domains, asked
// one at a time, a second apart
const mentoclub = hotelNamed("mento.club", { slots: 1, gap: 1000 });
// A build gives it 7 minutes, within the 10 its pages and caches have: what's
// still waiting then is left for the next build, which has the windows this
// one kept
if (building()) {
  setTimeout(() => {
    if (mentoclub.shut) return;
    if (mentoclub.waiting.length) {
      console.error("Out of time for mento.club, the rest is for next build");
    }
    mentoclub.shut = new Error("Out of time for mento.club in this build");
  }, 7 * 60_000).unref();
}
const mentoclubTrainingsUrl = (baseUrl: string, start: string, end: string) => {
  const url = new URL("/cms/gettrainings", baseUrl);
  url.searchParams.set("start", start);
  url.searchParams.set("end", end);
  return url;
};
// A window from mento.club. Like fetchText, a build keeps the response for
// the builds after it
const fetchMentoclubTrainings = async (
  baseUrl: string,
  start: string,
  end: string,
  priority: number[],
) => {
  const url = mentoclubTrainingsUrl(baseUrl, start, end);
  const text = await (
    await fetch1(url, "mento.club", undefined, priority)
  ).text();
  if (building()) await keepResponse(url, text);
  return JSON.parse(text) as Mentoclub.GettrainingsTraining[];
};

// Outside Next.js (scripts, tests) there's no cache to keep things in
const keepFor = (profile: "minutes" | "max") => {
  try {
    if (profile === "max") cacheLife("max");
    else cacheLife("minutes");
  } catch {}
};

// Windows that are over, kept by a build for the next: a build's caches start
// empty, and the past events go back years, two months at a time. Next.js's
// build cache folder is kept between builds, by Vercel too
const keptWindowPath = (baseUrl: string, start: string, end: string) =>
  path.join(
    /* turbopackIgnore: true */ process.cwd(),
    ".next/cache/mento.club",
    `${new URL(baseUrl).hostname} ${start} ${end}.json`.replace(
      /[^\w.-]/g,
      "_",
    ),
  );
const readKeptWindow = async (baseUrl: string, start: string, end: string) => {
  try {
    return JSON.parse(
      await readFile(keptWindowPath(baseUrl, start, end), "utf8"),
    ) as Mentoclub.GettrainingsTraining[];
  } catch {
    return undefined;
  }
};
// The response fetchText kept for a window, if it's no older than maxAge
const readKeptResponseWindow = async (
  baseUrl: string,
  start: string,
  end: string,
  maxAge?: number,
) => {
  const text = await readKeptResponse(
    mentoclubTrainingsUrl(baseUrl, start, end),
    maxAge,
  );
  return text === undefined
    ? undefined
    : (JSON.parse(text) as Mentoclub.GettrainingsTraining[]);
};
const keepWindow = async (
  baseUrl: string,
  start: string,
  end: string,
  trainings: Mentoclub.GettrainingsTraining[],
) => {
  try {
    const file = keptWindowPath(baseUrl, start, end);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(trainings));
  } catch {}
};

// One window of a site's calendar, cached: events and classes ask for the
// same windows. A window that's over doesn't change, and a build keeps it for
// the next. The cache is shared by all server instances, which would each ask
// mento.club otherwise. A failure is kept only for minutes, to be asked again
// (no shorter: the classes and events caching it last longer), and is thrown
// outside the cache: thrown inside, it would fail the page. Not while
// building, though: the caches
// holding it would be out of date before they're filled, so every later page
// would load them all again
async function cachedMentoclubWindow(
  baseUrl: string,
  start: string,
  end: string,
): Promise<
  | { trainings: Mentoclub.GettrainingsTraining[]; kept: boolean }
  | { error: string; status?: number }
> {
  "use cache: remote";
  try {
    const over = new Date(end) < new Date();
    const keptWindow =
      over && building()
        ? await readKeptWindow(baseUrl, start, end)
        : undefined;
    // Otherwise, while building, fetchText would answer with the response it
    // kept in the last day. It's read here so the build log can tell kept
    // windows from fetched ones
    const kept =
      keptWindow ??
      (building()
        ? await readKeptResponseWindow(baseUrl, start, end)
        : undefined);
    // Its place in mento.club's queue. Windows still to come go ahead of
    // those that are over, as they're what most visitors see. Of those, the
    // ones no build has kept go first, then the ones kept more than a day
    // ago, and the nearest first. Of the windows that are over, the latest go
    // first: mento.club stops answering a build partway through, and each
    // club's recent months are worth more than any club's oldest
    const priority = over
      ? [2, -Date.parse(start)]
      : [
          building() &&
          (await readKeptResponseWindow(baseUrl, start, end, Infinity))
            ? 1
            : 0,
          Date.parse(start),
        ];
    const trainings =
      kept ?? (await fetchMentoclubTrainings(baseUrl, start, end, priority));
    if (over) {
      keepFor("max");
      if (!keptWindow && building()) {
        await keepWindow(baseUrl, start, end, trainings);
      }
    }
    return { trainings, kept: kept !== undefined };
  } catch (err) {
    if (!building()) keepFor("minutes");
    return {
      error: err instanceof Error ? err.message : String(err),
      status: err instanceof FetchError ? err.status : undefined,
    };
  }
}

// A window, fetched once while it's being fetched. kept says whether it's a
// copy an earlier build kept
const pendingMentoclubWindows = new Map<
  string,
  Promise<{ trainings: Mentoclub.GettrainingsTraining[]; kept: boolean }>
>();
// Once mento.club has blocked us, a build still has the windows earlier
// builds kept, however old: a window that's over as it was kept for good, or
// else the last response fetched for it
const keptWindowOrShut = async (
  baseUrl: string,
  start: string,
  end: string,
) => {
  const kept = !building()
    ? undefined
    : ((new Date(end) < new Date()
        ? await readKeptWindow(baseUrl, start, end)
        : undefined) ??
      (await readKeptResponseWindow(baseUrl, start, end, Infinity)));
  if (kept) return { trainings: kept, kept: true };
  throw mentoclub.shut;
};
// mento.club blocks clients it doesn't like, with a 403, or a 410 from some
// networks. Every site it serves would then fail the same way, so it isn't
// asked again, not even by the requests waiting their turn. Those, and the
// request it blocked, have the windows earlier builds kept
const fetchMentoclubWindow = async (
  baseUrl: string,
  start: string,
  end: string,
) => {
  if (mentoclub.shut) return keptWindowOrShut(baseUrl, start, end);
  // By the address asked for: two loaders can name a site differently,
  // "https://www.holbaek-karate.dk/kalender" and "https://www.holbaek-karate.dk"
  const key = mentoclubTrainingsUrl(baseUrl, start, end).href;
  const pending =
    pendingMentoclubWindows.get(key) ??
    cachedMentoclubWindow(baseUrl, start, end)
      .then((result) => {
        if ("trainings" in result) return result;
        if (
          (result.status === 403 || result.status === 410) &&
          !mentoclub.shut
        ) {
          console.error(
            `Blocked by mento.club, not asking it again: ${result.error}`,
          );
          mentoclub.shut = new Error("Blocked by mento.club");
        }
        if (mentoclub.shut) return keptWindowOrShut(baseUrl, start, end);
        throw new FetchError(result.error, result.status ?? 0);
      })
      .finally(() => pendingMentoclubWindows.delete(key));
  pendingMentoclubWindows.set(key, pending);
  return pending;
};

// The windows a site's calendar is asked for in between two dates, as start
// and end. It gives about two months at a time, asked for in whole pairs of
// months (January–February, March–April, …) so that any two ranges share
// their windows
const mentoclubWindows = (from: Date, to: Date) => {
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
  return windows
    .slice(0, -1)
    .map((start, i) => ({ start, end: windows[i + 1] }));
};

// A site's calendar between two dates. Times are local: "2026-12-02 17:00:00"
const getMentoclubTrainings = async (baseUrl: string, from: Date, to: Date) => {
  const copenhagen = { in: tz("Europe/Copenhagen") };
  const results = await Promise.allSettled(
    mentoclubWindows(from, to).map(({ start, end }) =>
      fetchMentoclubWindow(baseUrl, start, end),
    ),
  );
  // A window that couldn't be had leaves a gap, not the whole calendar empty
  const failed = results.filter((result) => result.status === "rejected");
  const had = results
    .filter((result) => result.status === "fulfilled")
    .map((result) => result.value);
  // The build log says where each calendar's windows came from: a copy kept by
  // an earlier build or earlier in this one, mento.club, or nowhere. A window
  // fetched for one calendar can be counted as fetched for another too
  if (building()) {
    const [first, last] = [from, to].map((date) =>
      format(date, "yyyy-MM-dd", copenhagen),
    );
    const kept = had.filter((window) => window.kept).length;
    console.log(
      `mento.club windows for ${new URL(baseUrl).hostname} ${first} to ${last}: ` +
        `${kept} from kept copies, ${had.length - kept} fetched, ${failed.length} missing`,
    );
  }
  if (failed.length === results.length) throw failed[0].reason;
  if (failed.length && !mentoclub.shut) {
    console.error(
      `${failed.length} of ${results.length} windows of ${baseUrl}'s calendar missing:`,
      failed[0].reason,
    );
  }
  const trainings = had.flatMap((window) => window.trainings);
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

  // A build loads past events first, and mento.club blocks it after about a
  // dozen requests, before upcoming events or classes are loaded. So the
  // upcoming windows are asked for now too: they go ahead of the past ones in
  // mento.club's queue, and what's fetched is kept for the rest of the build
  if (building() && cotemporality === "past") {
    for (const { start, end } of mentoclubWindows(now, addYears(now, 1))) {
      fetchMentoclubWindow(baseUrl, start, end).catch(() => {});
    }
  }

  return (
    await getMentoclubTrainings(baseUrl, from, to).catch((err) => {
      if (mentoclub.shut) return [];
      throw err;
    })
  )
    .map((training) => ({
      ...training,
      id: training.id + "-" + training.ident,
      // In Danish time: "2026-12-31 00:00:00". An all-day event runs from
      // midnight to midnight
      start: danishTime(training.start),
      end: [training.start, training.end].every((t) => t.endsWith(" 00:00:00"))
        ? allDayEnd(danishTime(training.start), danishTime(training.end))
        : danishTime(training.end),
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
                zip: "zip" in source ? source.zip : undefined,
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

// The days an event is on, as times: from the start of its first day to its
// end, or the end of that day
const eventDays = ({ start, end }: { start: Date; end?: Date }) =>
  [
    +startOfDay(start, { in: tz("Europe/Copenhagen") }),
    +(end ?? endOfDay(start, { in: tz("Europe/Copenhagen") })),
  ].sort((a, b) => a - b);

// Past events hardly change, and fetching them all asks every source for
// years of them: every few hours is often enough. Future events keep the
// default, every 15 minutes
export const pastEventsLife = {
  stale: 5 * 60,
  revalidate: 3 * 60 * 60,
  expire: 365 * 24 * 60 * 60,
};

export const fetchEvents = async ({
  cotemporality,
}: {
  cotemporality: "past" | "future";
}) => {
  "use cache";
  if (cotemporality === "past") cacheLife(pastEventsLife);
  // a TZDate will stringify with its local time zone representation, which parsers can
  // fail to parse, so we convert it to a standard Date object which always toISOString()'s in Z(UTC)
  const now =
    cotemporality === "past"
      ? new Date(startOfTomorrow({ in: tz("Europe/Copenhagen") }))
      : new Date(startOfYesterday({ in: tz("Europe/Copenhagen") }));

  // A build loads past events first, and mento.club blocks it after a while,
  // before classes are loaded. So classes are loaded now too, for the clubs
  // whose calendars no events load asks for (TOKON's): their windows go
  // ahead of past ones in mento.club's queue, and the classes page has
  // what's fetched
  if (building() && cotemporality === "past") getClasses().catch(() => {});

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
      .flatMap((source) =>
        ("calendars" in source ? source.calendars : []).map((calendar) => {
          if (!("loadEvents" in calendar)) return [];
          const label = `Loading events for source: ${source.name} ${calendar.calendarUrl} ${cotemporality}`;
          if (process.env.VERCEL) console.time(label);
          return calendar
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
                sourceCalendarUrl: calendar.calendarUrl,
              })),
            )
            .catch((err) => {
              console.error(
                `Error loading events for source: ${source.name} ${calendar.calendarUrl}`,
                err,
              );

              return [];
            })
            .finally(() => {
              if (process.env.VERCEL) console.timeEnd(label);
            });
        }),
      ),
  ).then((events) => events.flat());
};

// A title in the words other calendars use for the same: "DAO Graduering" is
// a "Dangraduering", "DM" "Danmarksmesterskaberne". Not "EM" or "VM" (only
// on the card): written out, "Europamesterskaberne" and "Verdensmesterskaberne"
// are near "Danmarksmesterskaberne" to a fuzzy search, and so to one another
const tidyTitle = (title: string) =>
  title
    // Some of SET Online's are HTML-escaped
    .replace(/&amp;/g, "&")
    .replace(/–/g, "-")
    .replace(/DAO Graduering/i, "Dangraduering")
    .replace(/dan graduering/i, "Dangraduering")
    .replace(/dan-graduering/i, "Dangraduering")
    .replace(/sortbæltegradueringen/i, "Dangraduering")
    .replace("DANMARKSMESTERSKABERNE", "Danmarksmesterskaberne")
    // Roskilde's short names for the union's camps
    .replace(/^DKU SB[ -]lejr/i, "DKU Sort- og brunbæltelejr")
    .replace(/^DKU BJ[ -]lejr/i, "DKU Børne- og juniorlejr")
    .replace(/ - Holbæk/g, "")
    // As words, so "DM i Kata" is "Danmarksmesterskaberne i Kata"
    .replace(/(?<![\p{L}\p{N}])DM(?![\p{L}\p{N}])/gu, "Danmarksmesterskaberne")
    .replace("SAVE THE DATE", "")
    // A Klubmodul event made as a copy of another: "NB! Kopi af: Nytårtræning
    // med Bura Sensei"
    .replace(/^NB! Kopi af:/i, "")
    .trim()
    .replace(/^-/, "")
    .trim();

const classNameRE =
  /^(?:hold\s+)?(?:(?:børn|voksne|voksen|unge|junior|ungdom)[\s,]*(?:nybegyndere|begyndere|begynder|let\s*øvede|øvede)|(?:nybegyndere|begyndere|begynder|let\s*øvede|øvede)\s*(?:børn|voksne|voksen|unge|junior|ungdom))(?![\p{L}])/u;

export const getSortedEvents = async ({
  cotemporality,
}: {
  cotemporality: "past" | "future";
}) => {
  "use cache";
  if (cotemporality === "past") cacheLife(pastEventsLife);
  const now =
    cotemporality === "past"
      ? new Date(startOfTomorrow({ in: tz("Europe/Copenhagen") }))
      : new Date(startOfYesterday({ in: tz("Europe/Copenhagen") }));

  const allEvents = await fetchEvents({ cotemporality });

  const listedEvents = allEvents
    .map((e) => {
      const rawTitle =
        "summary" in e
          ? e.summary || null
          : "title" in e
            ? e.title
            : "name" in e
              ? e.name
              : // ical events can actually omit the summary field, so we fall back to null if no title is found
                (e satisfies never) && null;

      const title = rawTitle && tidyTitle(rawTitle);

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
        // Plain dates: a TZDate's JSON, "2026-02-22T23:59:59.999+01:00",
        // comes out of the cache as a string rather than a date
        start:
          "structuredContent" in e
            ? new Date(e.structuredContent.startDate)
            : "start" in e
              ? isDate(e.start)
                ? new Date(e.start)
                : isDate(e.start?.date)
                  ? new Date(e.start.date)
                  : undefined
              : "date" in e
                ? new Date(e.date)
                : (e satisfies never),
        end:
          "structuredContent" in e
            ? new Date(e.structuredContent.endDate)
            : "end" in e
              ? isDate(e.end)
                ? new Date(e.end)
                : e.end?.date
                  ? new Date(e.end.date)
                  : undefined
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
                  ? e.venue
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
    .map((e) => ({
      ...e,
      location:
        (e.location && withoutRepeatedPlaceParts(e.location)) || undefined,
    }))
    // An end before the start is one a calendar gave without its time, as
    // midnight at the start of the day: Itosu-Kai Slagelse's
    // "Venskabsstævne" from 09.00 to 00.00. Such an event ends with its day
    .map((e) =>
      e.start && e.end && e.end < e.start
        ? {
            ...e,
            end: new Date(+endOfDay(e.start, { in: tz("Europe/Copenhagen") })),
          }
        : e,
    )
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
    .map((e) => ({ ...e, title: withoutOwnDate(e.title, e.start, e.end) }))
    .filter(
      // roughly filter out training and internal club events for now
      (e) => {
        const title = e.title.toLowerCase();
        const location = (e.location || "").toLowerCase();
        return (
          // A training with a guest instructor is a seminar: "Træning med
          // Kagawa Shihan", "Shihan Murakami 8. dan - Træning". Not
          // Hillerød's "Shihankai træning", a meeting of its instructors, or
          // Holbæk's monthly "Dangradueringstræning Sensei Tonny N."
          (!title.includes("træning") ||
            (/(?<![\p{L}])(?:sensei|shihan)(?![\p{L}])/u.test(title) &&
              !title.includes("graduering"))) &&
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
          !title.includes("udviklingsgruppe") &&
          !title.includes("trænerweekend") &&
          !title.includes("aspirantsamling") &&
          !title.includes("talent") &&
          !title.includes(
            "minikarate - kom og være med på vores sjoveste hold",
          ) &&
          !title.includes("julefrokost") &&
          !title.includes("julebanko") &&
          !title.includes("juletræsfest") &&
          !title.includes("ferie") &&
          !title.includes("frivillig fredag") &&
          !title.includes("tandlæge") &&
          !title.includes("hudlæge") &&
          !title.includes("prøve-dangraduering") &&
          !title.includes("aflyst") &&
          !title.includes("klublejr") &&
          !title.includes("løbetur") &&
          !title.includes("nytårskur") &&
          !title.includes("udskydes") &&
          !title.includes("placeholder") &&
          !title.includes("afslutning") &&
          !title.includes("aflsutning") &&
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
          !title.includes("sæsonstart") &&
          !title.includes("nye hold") &&
          // Chores at the club: "Arbejdsdag", "Arbejdsfredag", "Arbejdsweekend
          // med køkkenbyggeri i RKK"
          !/(?<![\p{L}])arbejds/u.test(title) &&
          !title.includes("bestyrelsen") &&
          !title.includes("fastelavn") &&
          !title.includes("halloween") &&
          !title.includes("grundlovsdag") &&
          !title.includes("miniput") &&
          !title.includes("klubmesterskab") &&
          !title.includes("administration") &&
          !title.includes("klubstævne") &&
          !title.includes("bjj") &&
          // A class named by its age group and level, which a calendar
          // may list only once ahead: "Børn, begyndere", "Voksen øvede",
          // "Begynder børn", "Hold junior øvede". Not "Begynderstævne"
          !classNameRE.test(title) &&
          !title.includes("kr. himmelfartsdag") &&
          !title.includes("erstatningslokaler") &&
          !title.includes("store bededag") &&
          !title.includes("aflysning") &&
          !title.includes("bus til") &&
          !title.includes("gæsteinstruktør") &&
          !title.includes("førstehjælpskursus") &&
          !title.includes("informationsaften") &&
          !title.includes("nye medlemmer") &&
          !title.includes("yoga") &&
          !title.includes("popcorn") &&
          !title.includes("videoaften") &&
          !title.includes("konditest") &&
          !title.includes("rengøringsdag") &&
          !title.includes("vedligeholdelsesdag") &&
          !title.includes("forældreugen") &&
          !title.includes("indstilling") &&
          // "Dangradueringinstilling"
          !title.includes("instilling") &&
          // Not "Udtagelsesstævne", a tournament
          !title.includes("gradueringsudtagelse") &&
          // Not "Vinterlejr 2017 med t-shirt", the camp
          !(title.includes("t-shirt") && !title.includes("med t-shirt")) &&
          !title.includes("tshirt") &&
          !title.includes("entrebillet") &&
          !title.includes("kristi himmelfartsdag") &&
          // "2. Pinsedag"
          !title.includes("pinsedag") &&
          !title.includes("julefest") &&
          !title.includes("høstfest") &&
          !title.includes("sommerfest") &&
          !title.includes("latvia grand prix") &&
          !title.includes("arawaza cup") &&
          !title.includes("czech open") &&
          !title.includes("polish open") &&
          !title.includes("belgien open") &&
          !title.includes("berlin") &&
          !title.includes("croatia") &&
          !title.includes("frankrig") &&
          !title.includes("prisuddeling") &&
          !title.includes("loppemarked") &&
          !title.includes("dyrehavsbakken") &&
          // SET Online's post of a competition's categories
          !title.includes("kategorier til") &&
          // Meetings: "Udviklingsmøde", "best.møde", "Møde i DGI byen", but
          // not "møder 17.30"
          !/møde(?![\p{L}])/u.test(title) &&
          // Parties, meals and outings
          !/(?<![\p{L}])fest(?![\p{L}])/u.test(title) &&
          !title.includes("spisning") &&
          !title.includes("frokost") &&
          !title.includes("smagning") &&
          !title.includes("pølser") &&
          // Not a jubilee's reception, which is open to all: "Roskilde Karate
          // Klub 50 års jubilæumsreception"
          !(title.includes("reception") && !title.includes("jubilæum")) &&
          !title.includes("airtrix") &&
          // Chores and helping out
          !title.includes("rengøring") &&
          !title.includes("maledag") &&
          !title.includes("arbejdsaften") &&
          !title.includes("opsætning") &&
          !title.includes("kæmper/coach") &&
          !title.includes("frivillig") &&
          !title.includes("hjælpe til") &&
          !title.includes("køre fra") &&
          // Recruiting for classes, and sales. Not events open to the public,
          // though they're for everyone rather than karateka: "Kulturnat",
          // "Åbent hus", "Gladsaxe dagen", "Prøv en idræt"
          !title.includes("introhold") &&
          !title.includes("nyt hold") &&
          !title.startsWith("begynderhold") &&
          !title.includes("gymnasie-besøg") &&
          !title.includes("aftensalg") &&
          !title.includes("lotteri") &&
          // Hillerød's "INFO: cykelløb i Hillerød, vær opmærksom på logistik"
          !title.includes("cykelløb") &&
          // The club's own: its youth council, weight club, teen nights and
          // internal tournaments
          !title.includes("ungeråd") &&
          !title.includes("vægtklub") &&
          !title.includes("teen aften") &&
          !title.includes("klubturnering") &&
          !title.includes("klub stævne") &&
          !title.includes("kettelbell") &&
          !title.includes("kettlebell") &&
          // Holidays and days off: "Skærtorsdag (helligdag)", "Kr.
          // Himmelfartsferie", "Grundlovsdag/ Skole fridag"
          !title.includes("helligdag") &&
          !title.includes("påskedag") &&
          !title.includes("langfredag") &&
          !title.includes("skærtorsdag") &&
          !title.includes("palmesøndag") &&
          !title.includes("himmelfart") &&
          !title.includes("juleaften") &&
          !title.includes("juledag") &&
          !title.includes("nytårsaften") &&
          !title.includes("nytårsdag") &&
          !title.includes("skt. hans") &&
          !title.includes("skole fridag") &&
          !title.includes("sommertid") &&
          title !== "påske" &&
          title !== "pinse" &&
          // Notices about the club's halls, hours and members: "Træning
          // flyttet til Kildeskovshallen", "Al voksentræning SLÅET SAMMEN
          // kl.18-19", "Vi optager nye elever"
          !title.includes("lokaleændring") &&
          !title.includes("holdændring") &&
          !title.includes("flyttet til") &&
          !title.includes("slået sammen") &&
          !title.includes("træner samlet") &&
          !title.includes("flytteweekend") &&
          !title.includes("tilbage i ") &&
          !title.includes("betalingsfrist") &&
          !title.includes("optager nye") &&
          !title.includes("åbent for nye") &&
          !title.includes("modtager ny") &&
          !title.includes("start til karate") &&
          !title.includes("sæson start") &&
          !title.includes("opsparingskonto") &&
          !title.includes("indkøb af gi") &&
          !title.includes("årsmærker") &&
          !title.includes("website seminar") &&
          !title.includes("klub-modul") &&
          !title.includes("general forsamling") &&
          // Things a club sells: Sportskarate.dk's "Sportskarate Mundbind",
          // "DM 2024 (bestilling af t-shirts)"
          !title.includes("bestilling") &&
          !title.includes("mundbind") &&
          !title.includes("keyhanger") &&
          !title.includes("juleskrab") &&
          !title.includes("brodering") &&
          // Placeholders a calendar was left with: "Busy", "Dæk", "Læge"
          title !== "busy" &&
          title !== "dæk" &&
          title !== "læge" &&
          // Parties, outings and other sports. Not "Fælles
          // fødselsdagstræning"
          !(
            (title.includes("fødselsdag") || title.includes("fødseldag")) &&
            !title.includes("træning")
          ) &&
          !title.includes("middag") &&
          !title.includes("pizza") &&
          !title.includes("bowling") &&
          !title.includes("kanotur") &&
          !title.includes("oktoberfest") &&
          !title.includes("pokalfest") &&
          !title.includes("klubfest") &&
          !title.includes("sakurafest") &&
          !title.includes("diskofest") &&
          !title.includes("diskotek") &&
          !title.includes("juleforkost") &&
          !title.includes("socialt") &&
          !title.includes("socialdag") &&
          !title.includes("teambuilding") &&
          !title.includes("forældreaften") &&
          !title.includes("forældredag") &&
          !title.includes("familiedag") &&
          !title.includes("gåtur") &&
          !title.includes("natløb") &&
          !title.includes("nat løb") &&
          !title.includes("gadeløb") &&
          !title.includes("skovløb") &&
          !title.includes("-løb") &&
          !title.includes("mtb") &&
          !title.includes("tour de france") &&
          !title.includes("bakkentur") &&
          !title.includes("overnatning i skoven") &&
          !title.includes("svømning") &&
          !title.includes("håndbold") &&
          !title.includes("triatlon") &&
          !title.includes("trille-trolde") &&
          !title.includes("katten af tønden") &&
          title !== "jujitsu" &&
          // Visits to a school's classes, which aren't open to the public:
          // "Karateintro Idrætstime Grønnevang Skoles 7.klasser", "Undervise
          // elever på Præstemoseskolen". Not "Kvindernes Kampidrætsdag -
          // Karate-intro"
          !(/karate-?intro/u.test(title) && /skole|klasse/u.test(title)) &&
          !title.includes("skoleklasse") &&
          !/(?<![\p{L}])undervise(?![\p{L}])/u.test(title) &&
          // For those who signed up for something else: "for tilmeldte:
          // klargøring til opvisning"
          !title.startsWith("for tilmeldte:") &&
          // Classes: "Elite - Hold 1 (lige uge)", "Børn (Hvid/blå bælter)",
          // "Mini_karate 2", "Mikro Karate", "Kamphold"
          !title.includes("elite - hold") &&
          !/^(?:børn|voksne?)\s*[(/]/u.test(title) &&
          !/^mini[-_ ]?karate/u.test(title) &&
          !title.includes("mikro karate") &&
          !title.includes("mikor karate") &&
          !title.includes("kamphold") &&
          !title.includes("fysisk test") &&
          !title.startsWith("kidzz (") &&
          title !== "kihon" &&
          // Postponed: "Weekendlejr i Hadsund er udsat."
          !/(?<![\p{L}])udsat/u.test(title) &&
          // Abroad
          !title.includes("lund cup") &&
          !title.includes("hamborg") &&
          !title.includes("hamburg") &&
          !title.includes("irish open") &&
          !title.includes("tyskland") &&
          !title.includes("liege") &&
          !title.includes("liège") &&
          !title.includes("dublin") &&
          !title.includes("sävsjö") &&
          !title.includes("gothenburg") &&
          !title.includes("swedish") &&
          !title.includes("helsingborg") &&
          !title.includes("slovakia") &&
          !title.includes("grand prix slovakia") &&
          !title.match(/^test$/i) &&
          !title.match(/^test /i) &&
          !title.includes("swedish karate open") &&
          !(
            (title.includes("graduering") || title.includes("gradering")) &&
            !title.includes("dangraduering") &&
            !title.includes("sortbæltegraduering") &&
            !title.includes("dan graduering")
          ) &&
          !(title.includes("graduering") && title.includes("junior")) &&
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
          !location.includes("italy") &&
          !location.includes("helsingborg") &&
          !location.includes("halmstad") &&
          !location.includes("norway") &&
          !location.includes("malmø") &&
          !location.includes("erfurt") &&
          !location.includes("tyskland") &&
          // Koblenz
          !location.includes("oberwerth") &&
          // Malmö
          !location.includes("baltiska hallen") &&
          !location.includes("england") &&
          !location.includes("romania") &&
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
  const sortedEvents = withDaysJoined(withoutClasses(listedEvents));

  const groupedEvents: [
    (typeof sortedEvents)[number],
    ...(typeof sortedEvents)[number][],
  ][] = [];

  // Whether two events are on the same days, from each one's days worked out
  // once, and asked before comparing their titles: comparing the titles of
  // every pair of the thousands of past events took minutes
  const days = new Map(sortedEvents.map((e) => [e, eventDays(e)]));
  const areCoinciding = (
    a: (typeof sortedEvents)[number],
    b: (typeof sortedEvents)[number],
  ) => {
    const [aStart, aEnd] = days.get(a)!;
    const [bStart, bEnd] = days.get(b)!;
    return aStart < bEnd && bStart < aEnd;
  };

  // Whether two events belong to the same federation: their clubs', or one
  // their titles name. A platform like Karatestævner has no federation, but
  // its "DKarF Danmarksmesterskaberne" is DKarF's. Umbrella bodies that clubs
  // of every style belong to (DGI, DIF, DAI) don't count, and neither does
  // "*"
  const umbrellas = ["dgi", "dif", "dai", "*"];
  const allFederations = [
    ...new Set(
      sortedEvents.flatMap((e): readonly string[] => e.federation ?? []),
    ),
  ];
  const federations = new Map(
    sortedEvents.map((e) => {
      const words = e.title.toLowerCase().split(/[^\p{L}\p{N}]+/u);
      return [
        e,
        [
          ...(e.federation ?? []),
          ...allFederations.filter((f) => words.includes(f)),
        ].filter((f) => !umbrellas.includes(f)),
      ];
    }),
  );
  const shareFederation = (
    a: (typeof sortedEvents)[number],
    b: (typeof sortedEvents)[number],
  ) => federations.get(a)!.some((f) => federations.get(b)!.includes(f));

  const firstAndLastDay = (e: (typeof sortedEvents)[number]) => {
    const [start, end] = days.get(e)!;
    // Not the day before for one that ends as it starts
    const last = Math.max(start, end - 1);
    return [start, +startOfDay(last, { in: tz("Europe/Copenhagen") })];
  };
  const areOnSameDays = (
    a: (typeof sortedEvents)[number],
    b: (typeof sortedEvents)[number],
  ) => {
    const [aFirst, aLast] = firstAndLastDay(a);
    const [bFirst, bLast] = firstAndLastDay(b);
    return aFirst === bFirst && aLast === bLast;
  };
  // Whether two events of several days only overlap, neither starting nor
  // ending together: Gladsaxe's "Sommerlejr" from Sunday to Saturday and
  // Bushi's "JKS Sommerlejr" from that Wednesday to the Sunday after
  const onlyOverlap = (
    a: (typeof sortedEvents)[number],
    b: (typeof sortedEvents)[number],
  ) => {
    const [aFirst, aLast] = firstAndLastDay(a);
    const [bFirst, bLast] = firstAndLastDay(b);
    return (
      aFirst < aLast && bFirst < bLast && aFirst !== bFirst && aLast !== bLast
    );
  };

  // Whether two events have titles that name the same event. A title that
  // only names a kind of event, like "Sommerlejr" or "Gasshuku", matches
  // another only when the two clubs share a federation: in the same week, a
  // DAO club's "Sommerlejr" and a JKS club's "JKS Sommerlejr" are different
  // camps. Titles that differ more but share a name, like "Seminar med Bob
  // Nash, 7. dan" and "Bob Nash seminar Rødovre - fra 3. kyu", match when
  // they're from two calendars whose clubs share a federation. One calendar
  // names an event alike each time, so its "Shotokan Pandaerne" and "Shotokan
  // Tigrene" are two teams. And "Kaizen Sakura Doryoku Cup" and another
  // club's "Sakura Fest" aren't one event. A platform's event has no
  // federation to share, but is some club's, so it matches by a name too:
  // Kumite Technology's "Danish Open 2025 - Ashihara Karate" is Ashihara
  // København's "Danish Open Viborg"
  // So do events on the same days at one address, postcode and all: Roskilde's
  // "Danmarksmesterskaberne i knockdown + Fyn Open" and Ashihara Sønderborg's
  // "Danmarksmesterskaberne i Knock-Down Karate samt Fyn Open i Semikontakt"
  const areAtOneAddress = (
    a: (typeof sortedEvents)[number],
    b: (typeof sortedEvents)[number],
  ) =>
    Boolean(a.location && /\d.*\b[1-9]\d{3}\b/.test(a.location)) &&
    a.location === b.location &&
    areOnSameDays(a, b);
  const hasNoFederation = (e: (typeof sortedEvents)[number]) =>
    federations.get(e)!.length === 0;
  const haveSameTitle = (
    a: (typeof sortedEvents)[number],
    b: (typeof sortedEvents)[number],
  ) =>
    (compareEventTitles(a.title, b.title) < 0.3 &&
      ((!isGenericTitle(a.title, allFederations) &&
        !isGenericTitle(b.title, allFederations)) ||
        (shareFederation(a, b) && !onlyOverlap(a, b)))) ||
    (a.sourceCalendarUrl !== b.sourceCalendarUrl &&
      (shareFederation(a, b) ||
        hasNoFederation(a) ||
        hasNoFederation(b) ||
        areAtOneAddress(a, b)) &&
      shareName(a.title, b.title));

  // Whether two events are the same EM or VM. Titles can't show that: on the
  // same days, two DKU clubs' "EKO EM" and "EM for voksne og U18" are one
  // championship, but a WKB club's "EM i Grækenland" is another. So it goes
  // by the clubs' federation
  const isSameChampionship = (
    a: (typeof sortedEvents)[number],
    b: (typeof sortedEvents)[number],
  ) => {
    const championship = internationalChampionship(a.title);
    return Boolean(
      championship &&
      championship === internationalChampionship(b.title) &&
      shareFederation(a, b),
    );
  };

  // Whether two events are the same camp: one federation's, on the very same
  // days, whatever each club calls it. BS Karate's "Sommerlejr" is Nivå's "WKB
  // Danish summer camp". Camps that only overlap can be two, like the union's
  // summer camp and a club's own
  const isSameCamp = (
    a: (typeof sortedEvents)[number],
    b: (typeof sortedEvents)[number],
  ) =>
    a.sourceId !== b.sourceId &&
    canBeSameCamp(a.title, b.title) &&
    areOnSameDays(a, b) &&
    firstAndLastDay(a)[0] < firstAndLastDay(a)[1] &&
    shareFederation(a, b);

  const isSameEvent = (
    a: (typeof sortedEvents)[number],
    b: (typeof sortedEvents)[number],
  ) =>
    areCoinciding(a, b) &&
    (haveSameTitle(a, b) || isSameChampionship(a, b) || isSameCamp(a, b)) &&
    (a.location && b.location
      ? canBeSamePlace(
          { calendarUrl: a.sourceCalendarUrl, location: a.location },
          { calendarUrl: b.sourceCalendarUrl, location: b.location },
        )
      : true);

  // An entry for two events at once: the union's "Oyama Cup og
  // Danmarksmesterskaberne/Fyn Open 2021" is both "Oyama Cup" and
  // "Danmarksmesterskaberne i knockdown + Fyn Open", which Roskilde's
  // calendar has as two on that day. It's listed with each, and doesn't make
  // them one
  const isForSeveral = (event: (typeof sortedEvents)[number]) => {
    if (!severalNamesRE.test(event.title)) return false;
    const same = sortedEvents.filter(
      (e) => e !== event && isSameEvent(e, event),
    );
    return same.some((a) =>
      same.some(
        (b) =>
          a !== b &&
          a.sourceCalendarUrl === b.sourceCalendarUrl &&
          !isSameEvent(a, b) &&
          namesBoth(event.title, a.title, b.title),
      ),
    );
  };
  const eventsForSeveral = sortedEvents.filter(isForSeveral);

  for (const event of sortedEvents) {
    if (eventsForSeveral.includes(event)) continue;
    // if similar events are already in groupedEvents, add this to their group,
    // and join their groups if there are several: "JKA CAMP" is one event with
    // both "JKA BURA SHIHAN CAMP" and "International Bura Shihan Camp", which
    // are too unlike to be grouped by themselves
    const [existingGroup, ...otherGroups] = groupedEvents.filter((group) =>
      group.some((e) => isSameEvent(e, event)),
    );

    if (existingGroup) {
      existingGroup.push(...otherGroups.flat(), event);
      for (const group of otherGroups) {
        groupedEvents.splice(groupedEvents.indexOf(group), 1);
      }
    } else {
      groupedEvents.push([event]);
    }
  }
  for (const event of eventsForSeveral) {
    for (const group of groupedEvents) {
      if (group.some((e) => isSameEvent(e, event))) group.push(event);
    }
  }

  // One club's event that a group of at least two other clubs names alike,
  // within a week of it, is theirs on a day the club got wrong: Hørsholm's
  // calendar has "9. Shobu Ippon Tournament, Hørsholm" on Monday 1 March, its
  // organiser and nine clubs on Saturday 6 March. The titles must share a
  // name, and not only a kind of event: two clubs' "Sommerlejr" a week apart
  // are two camps, and so are a DAO club's "Dangraduering" and a DKarF club's,
  // or "Wado Danmarksmesterskaberne" and the DKarF championship a week before.
  // Nor a group the club is in already: Bushi's "Opstilling 'kampen om
  // Øresund'" the day before is its own. It's put last in the group, so the
  // group shows the others' day
  const kindOfEventRE = /\p{L}*(?:mesterskab|graduering|dommer)\p{L}*/giu;
  const shareEventName = (a: string, b: string) =>
    shareName(a.replace(kindOfEventRE, " "), b.replace(kindOfEventRE, " "));
  const week = 7 * 24 * 60 * 60 * 1000;
  const offDays = new Set<(typeof sortedEvents)[number]>();
  for (const group of [...groupedEvents]) {
    const sources = new Set(group.map((e) => e.sourceId));
    if (sources.size !== 1) continue;
    const [lone] = group;
    if (isGenericTitle(lone.title, allFederations)) continue;
    const [loneStart, loneEnd] = days.get(lone)!;
    const gap = (e: (typeof sortedEvents)[number]) => {
      const [start, end] = days.get(e)!;
      return Math.max(start - loneEnd, loneStart - end);
    };
    const [nearest] = groupedEvents
      .filter(
        (other) =>
          other !== group &&
          other.every((e) => !sources.has(e.sourceId)) &&
          new Set(other.map((e) => e.sourceId)).size >= 2 &&
          other.some(
            (e) =>
              gap(e) <= week &&
              !isGenericTitle(e.title, allFederations) &&
              compareEventTitles(e.title, lone.title) < 0.3 &&
              shareEventName(e.title, lone.title) &&
              (e.location && lone.location
                ? canBeSamePlace(
                    { calendarUrl: e.sourceCalendarUrl, location: e.location },
                    {
                      calendarUrl: lone.sourceCalendarUrl,
                      location: lone.location,
                    },
                  )
                : true),
          ),
      )
      .sort((a, b) => Math.min(...a.map(gap)) - Math.min(...b.map(gap)));
    if (!nearest) continue;
    nearest.push(...group);
    for (const e of group) offDays.add(e);
    groupedEvents.splice(groupedEvents.indexOf(group), 1);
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
        })
        .sort((a, b) => Number(offDays.has(a)) - Number(offDays.has(b))),
    )
    .sort(([a], [b]) =>
      cotemporality === "past"
        ? (b.start?.valueOf() ?? 0) - (a.start?.valueOf() ?? 0)
        : (a.start?.valueOf() ?? 0) - (b.start?.valueOf() ?? 0),
    );

  // console.log(groupedEvents2.map((group) => group.map((e) => e.title)));

  return groupedEvents2;
};
