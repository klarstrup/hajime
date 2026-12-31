import { tz } from "@date-fns/tz";
import * as cheerio from "cheerio";
import {
  addDays,
  addMonths,
  addWeeks,
  addYears,
  differenceInCalendarMonths,
  endOfDay,
  format,
  isDate,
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
  afterBreaks,
  afterSchoolHolidays,
  danishHolidays,
  likelyBreak,
  allDayEnd,
  isBreak,
  throughHoliday,
  trainingsInBreaks,
  withoutPageTagline,
  withoutRepeatedPlaceParts,
  withoutOwnDate,
  withoutClasses,
  groupEvents,
  isForListing,
  tidyTitle,
  withDaysJoined,
  danishTime,
  facebookNextPage,
  parseEventsTable,
  parseFacebookEvents,
  parseHoldsportActivities,
  parseHoldsportCalendar,
  parseHoldsportEvents,
  parseIcsEvents,
  parseKlubmodulCalendar,
  parseKlubmodulTeamPlan,
  parseMentoclubTrainings,
  parseTribeEvents,
  parseDatedListEvents,
  parseNemtilmeldEvents,
  parseYearListEvents,
  renderClasses,
  renderLiveReplies,
} from "../utils.server";
import { eventsSources } from "./sources";
import { zipTowns } from "../zipTowns";
import type { KlubModul, LoadParams, Mentoclub } from "./sourceTypes";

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
// A response's text in its own charset: the header's, or else the page's
// <meta>, as Shin Go Ryu's "windows-1252" pages have it, or else UTF-8
const responseText = async (res: Response) => {
  const bytes = new Uint8Array(await res.arrayBuffer());
  const head = new TextDecoder("latin1").decode(bytes.slice(0, 4096));
  const charset =
    /charset=["']?([\w-]+)/i.exec(res.headers.get("content-type") ?? "")?.[1] ??
    /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ??
    "utf-8";
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
};

export const fetchText = async (
  url: string | URL,
  hotelName?: string,
  init?: RequestInit,
  isWorthKeeping: (text: string) => boolean = () => true,
) => {
  if (!building()) return responseText(await fetch1(url, hotelName, init));
  const kept = await readKeptResponse(url);
  if (kept !== undefined && isWorthKeeping(kept)) return kept;
  const text = await responseText(await fetch1(url, hotelName, init));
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

// Whether a place is in a zip code's town: "Vesterhavshallen, Ringkøbing"
// in 6950 Ringkøbing. "København Ø" is in København
const inTown = (place: string, zip?: string) => {
  const town = zip && zipTowns[zip]?.replace(/\s+\p{Lu}{1,2}$/u, "");
  return (
    !!town &&
    new RegExp(
      `(?<!\\p{L})${town.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\p{L})`,
      "iu",
    ).test(place)
  );
};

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
export const fetchYearListEvents = async (
  url: URL | string,
  init?: RequestInit,
) => parseYearListEvents(await fetchText(url, undefined, init));
// Some web hotels, as SiteGround's, close the connection on a request that
// says it's Chrome but doesn't connect like Chrome, and take one that says
// what it is
export const ownUserAgent = {
  headers: { "User-Agent": "Mozilla/5.0 (compatible; Hajime.dk/6.7)" },
};
export const fetchDatedListEvents = async (url: URL | string) =>
  parseDatedListEvents(await fetchText(url));
// A NemTilmeld sign-up site's coming events, or one category's
export const fetchNemtilmeldEvents = async (url: URL | string) =>
  parseNemtilmeldEvents(await fetchText(url));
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

// A Holdsport club calendar's months, from a session with its page. The page
// is a Phoenix LiveView: the calendar comes over a WebSocket, a month at a
// time, as the page asks for it (MonthCalendar's "load_calendar") and as its
// buttons step from month to month ("change_selected_month"). The socket
// takes the page's cookie and tokens. back and ahead are how many months
// before and after this one, in Danish time
const fetchHoldsportMonths = async (
  pageUrl: string,
  back: number,
  ahead: number,
) => {
  const hotel = hotelNamed(await webHotelOf(new URL(pageUrl).hostname));
  return inSlot(hotel, [], async () => {
    const res = await fetch(pageUrl, { headers: browserHeaders });
    if (!res.ok) {
      throw new FetchError(
        `Failed to fetch ${pageUrl}: ${res.status} ${res.statusText}`,
        res.status,
        retryAfterOf(res),
      );
    }
    const $ = cheerio.load(await res.text());
    const main = $("[data-phx-main]").first();
    const calendar = $('[phx-hook="MonthCalendar"]').first();
    const csrfToken = $('meta[name="csrf-token"]').attr("content");
    if (!main.length || !calendar.length || !csrfToken) {
      throw new Error(`No Holdsport calendar on ${pageUrl}`);
    }
    const cid = Number(calendar.attr("phx-target"));
    const topic = `lv:${main.attr("id")}`;
    const page = new URL(res.url);
    const socketUrl = new URL("/live/websocket", page);
    socketUrl.protocol = "wss:";
    socketUrl.searchParams.set("_csrf_token", csrfToken);
    socketUrl.searchParams.set("vsn", "2.0.0");
    // Bun's and Node's WebSockets take headers, unlike a browser's
    const socket = new WebSocket(socketUrl.href, {
      headers: {
        ...browserHeaders,
        Cookie: res.headers
          .getSetCookie()
          .map((cookie) => cookie.split(";")[0])
          .join("; "),
        Origin: page.origin,
      },
    } as unknown as string[]);
    const replies: Parameters<typeof renderLiveReplies>[0] = [];
    const waiting = new Map<
      string,
      { resolve: (response: never) => void; reject: (err: Error) => void }
    >();
    const failAll = (err: Error) => {
      waiting.forEach(({ reject }) => reject(err));
      waiting.clear();
    };
    let ref = 0;
    // A message's reply. Each waits its turn, as the page's buttons do
    const ask = (event: string, payload: object) =>
      new Promise<never>((resolve, reject) => {
        const key = String(++ref);
        const timeout = setTimeout(() => {
          waiting.delete(key);
          reject(new Error(`No answer from ${pageUrl} to ${event}`));
        }, 30_000);
        waiting.set(key, {
          resolve: (response) => {
            clearTimeout(timeout);
            resolve(response);
          },
          reject: (err) => {
            clearTimeout(timeout);
            reject(err);
          },
        });
        socket.send(JSON.stringify(["1", key, topic, event, payload]));
      });
    socket.onmessage = (message) => {
      const [, key, , event, payload] = JSON.parse(String(message.data));
      // What changed without being asked for, between replies
      if (event === "diff") replies.push({ diff: payload });
      if (event !== "phx_reply") return;
      const reply = waiting.get(key);
      waiting.delete(key);
      if (payload.status === "ok") reply?.resolve(payload.response as never);
      else {
        reply?.reject(
          new Error(`${pageUrl} refused: ${JSON.stringify(payload.response)}`),
        );
      }
    };
    socket.onclose = () =>
      failAll(new Error(`${pageUrl}'s live connection closed`));
    // Phoenix closes a socket that's quiet for a minute
    const heartbeat = setInterval(
      () =>
        socket.send(JSON.stringify([null, "hb", "phoenix", "heartbeat", {}])),
      25_000,
    );
    try {
      await new Promise<void>((open, fail) => {
        socket.onopen = () => open();
        socket.onerror = () =>
          fail(new Error(`No live connection to ${pageUrl}`));
      });
      socket.onerror = () =>
        failAll(new Error(`${pageUrl}'s live connection failed`));
      const step = (direction: string) =>
        ask("event", {
          type: "click",
          event: "change_selected_month",
          value: { direction },
          cid,
        });
      const { rendered } = await ask("phx_join", {
        url: page.href,
        params: { _csrf_token: csrfToken, _mounts: 0, _mount_attempts: 0 },
        session: main.attr("data-phx-session"),
        static: main.attr("data-phx-static"),
        sticky: false,
      });
      replies.push({ rendered });
      replies.push(
        await ask("event", {
          type: "hook",
          event: "load_calendar",
          value: {},
          cid,
        }),
      );
      for (let i = 0; i < back; i++) replies.push(await step("previous"));
      if (back && ahead) replies.push(await step("today"));
      for (let i = 0; i < ahead; i++) replies.push(await step("next"));
      return renderLiveReplies(replies);
    } finally {
      clearInterval(heartbeat);
      socket.onclose = null;
      socket.close();
    }
  });
};

// A Holdsport club calendar's activities in the months from one date to
// another, from its page. Like fetchText, a build uses an earlier build's
// copy if there is one
const fetchHoldsportCalendar = async (
  pageUrl: string,
  from: Date,
  to: Date,
) => {
  const copenhagen = { in: tz("Europe/Copenhagen") };
  // The page starts at this month, by Holdsport's clock
  const now = new Date();
  const back = Math.max(differenceInCalendarMonths(now, from, copenhagen), 0);
  const ahead = Math.max(differenceInCalendarMonths(to, now, copenhagen), 0);
  const key = `${pageUrl}#${format(now, "yyyy-MM", copenhagen)}-${back}+${ahead}`;
  type Activity = ReturnType<typeof parseHoldsportCalendar>[number];
  const kept = building() ? await readKeptResponse(key) : undefined;
  if (kept !== undefined) return JSON.parse(kept) as Activity[];
  const activities = parseHoldsportCalendar(
    await fetchHoldsportMonths(pageUrl, back, ahead),
  );
  if (building()) await keepResponse(key, JSON.stringify(activities));
  return activities;
};
// How far a Holdsport calendar's past and future events are asked for: each
// month is a step through the calendar
const holdsportMonthsBack = 24;
const holdsportMonthsAhead = 12;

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

// Classes found in the weeks before now, at their next times after it, by
// the clock in Denmark: for a calendar with no trainings ahead, as over
// Christmas before the new season's are in
const movedPast = <C extends { nextStart: Date; nextEnd: Date }>(
  classes: C[],
  now: Date,
) =>
  classes.map((c) => {
    const copenhagen = { in: tz("Europe/Copenhagen") };
    let weeks = 0;
    while (addWeeks(c.nextStart, weeks, copenhagen) < now) weeks++;
    return {
      ...c,
      nextStart: new Date(+addWeeks(c.nextStart, weeks, copenhagen)),
      nextEnd: new Date(+addWeeks(c.nextEnd, weeks, copenhagen)),
    };
  });

// Weekly classes from the training sessions in a Holdsport club's calendar
// over the next five weeks, from the page it's on, or else over the five
// weeks before
export const fetchHoldsportClasses = async (
  pageUrl: string,
  now: Date,
  options?: Parameters<typeof parseHoldsportActivities>[2],
) => {
  const ahead = parseHoldsportActivities(
    await fetchHoldsportCalendar(pageUrl, now, addDays(now, 35)),
    now,
    options,
  );
  if (ahead.length) return ahead;
  const before = addDays(now, -35);
  return movedPast(
    parseHoldsportActivities(
      await fetchHoldsportCalendar(pageUrl, before, now),
      before,
      options,
    ),
    now,
  );
};

// A Holdsport club calendar's events, from the page it's on: the past two
// years', or the next year's
export const fetchHoldsportEvents = async (
  pageUrl: string,
  { cotemporality, now }: LoadParams,
) => {
  const start =
    cotemporality === "past" ? addMonths(now, -holdsportMonthsBack) : now;
  const end =
    cotemporality === "future" ? addMonths(now, holdsportMonthsAhead) : now;
  return parseHoldsportEvents(
    await fetchHoldsportCalendar(pageUrl, start, end),
  );
};

// Weekly classes from a Klubmodul site's calendar over the next five weeks,
// or else over the five weeks before, for clubs whose team plan only lists
// memberships
export const fetchKlubmodulCalendarClasses = async (
  cmsUrl: string,
  now: Date,
  options?: ParseClassesOptions,
) => {
  const weeksFrom = async (start: Date) => {
    const url = new URL("/cms/include/api/calendarj.aspx", cmsUrl);
    url.searchParams.set("start", start.toISOString());
    url.searchParams.set("end", addDays(start, 35).toISOString());
    return parseKlubmodulCalendar(
      // As the JSON has them: "2026-12-01T18:30"
      await fetchJson<
        (Omit<KlubModul.Event, "start" | "end"> & {
          start: string;
          end: string;
        })[]
      >(url),
      start,
      options,
    );
  };
  const ahead = await weeksFrom(now);
  return ahead.length
    ? ahead
    : movedPast(await weeksFrom(addDays(now, -35)), now);
};

// Without the weekly trainings in a Klub-modul calendar: an event at the same
// time of day in a week and the next, over and over, like Budo Sportskarate
// Holstebro's "Mini/junior karate" at 16.45 on Tuesdays and Thursdays, and the
// odd copy of one. By title, as a copy is an event of its own. Not a camp's
// days, in a week or two, nor a monthly "TC Vest - Ålborg"
const withoutWeekly = <T extends { title: string; start: string }>(
  events: T[],
) => {
  // In Danish time: "2026-08-11T16:45"
  const slot = (e: T) => `${e.title.toLowerCase()} ${e.start.slice(11, 16)}`;
  // Weeks from Monday
  const week = (e: T) =>
    Math.floor((Date.parse(e.start.slice(0, 10)) / 86400000 + 3) / 7);
  const weeks = new Map<string, Set<number>>();
  for (const e of events) {
    weeks.set(slot(e), (weeks.get(slot(e)) ?? new Set()).add(week(e)));
  }
  const isWeekly = (slotWeeks: Set<number>) =>
    [...slotWeeks].filter((w) => slotWeeks.has(w + 1)).length >= 3;
  return events.filter((e) => !isWeekly(weeks.get(slot(e))!));
};

// Without an event's copy entered in the wrong year: the same day and times
// in a later year, with the same words to its title but for years and "med".
// The copy names the event's year, "Shin Go Ryu Cup 2027" on 1 May 2028 as
// well as 2027, or falls on a weekday where the event is at a weekend, "Karate
// seminar med Sandra Sanchez" on Tuesday 20 March 2029 as well as Saturday 20
// March 2027. The event takes the copy's sign-up link if it has none
export const withoutMisdatedCopies = <
  T extends { title: string; start: string; end: string; linkEvent?: string },
>(
  events: T[],
) => {
  const words = (title: string) =>
    title
      .toLowerCase()
      .replace(/\b20\d\d\b|\bmed\b/g, " ")
      .split(/[^\p{L}\d]+/u)
      .filter(Boolean);
  const sameWords = (a: string, b: string) => {
    const [shorter, longer] = [words(a), words(b)].sort(
      (x, y) => x.length - y.length,
    );
    return shorter.length > 0 && shorter.every((w) => longer.includes(w));
  };
  // In Danish time: "2027-03-20T13:00"
  const weekend = (start: string) =>
    [0, 6].includes(new Date(start.slice(0, 10)).getUTCDay());
  const originalOf = (copy: T) =>
    events.find(
      (e) =>
        e.start.slice(0, 4) < copy.start.slice(0, 4) &&
        e.start.slice(5) === copy.start.slice(5) &&
        e.end.slice(5) === copy.end.slice(5) &&
        sameWords(e.title, copy.title) &&
        (copy.title.includes(e.start.slice(0, 4)) ||
          (weekend(e.start) && !weekend(copy.start))),
    );
  const copies = new Map(
    events
      .map((copy) => [copy, originalOf(copy)] as const)
      .filter((pair): pair is [T, T] => pair[1] !== undefined),
  );
  return events
    .filter((e) => !copies.has(e))
    .map((e) => {
      const copy = [...copies].find(([, original]) => original === e)?.[0];
      return copy?.linkEvent && !e.linkEvent
        ? { ...e, linkEvent: copy.linkEvent }
        : e;
    });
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
    withoutMisdatedCopies(withoutWeekly(events)).map((e) => ({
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

// A source's loader that failed, kept with what it loaded for the sources
// page to show: a calendar's events, or else its classes
export type LoadFailure = {
  sourceId: string;
  calendarUrl?: string;
  error: string;
};
const failureOf = (
  sourceId: string,
  err: unknown,
  calendarUrl?: string,
): LoadFailure => ({
  sourceId,
  calendarUrl,
  error: err instanceof Error ? err.message : String(err),
});

// The classes in the coming weeks, and the sources they couldn't be loaded
// from
export const getClasses = async () => {
  "use cache";

  const now = new Date(startOfToday({ in: tz("Europe/Copenhagen") }));

  const anySourceHasOnly = eventsSources.some(
    (source) => "only" in source && source.only,
  );

  const failures: LoadFailure[] = [];
  const classes = await Promise.all(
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
            .then((classes) => {
              // A page that no longer gives what the loader looks for, or
              // that gives a server something else: Tistrup's "#karate"
              if (!classes.length) throw new Error("Ingen hold fundet");
              return classes;
            })
            .then((classes) =>
              classes.map((c) => ({
                ...c,
                // Not a place in the club's own town, which needn't be said
                location:
                  c.location &&
                  !inTown(c.location, "zip" in source ? source.zip : undefined)
                    ? c.location
                    : undefined,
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
              failures.push(failureOf(source.sourceId, err));
              return [];
            }),
      ),
  ).then((classes) => classes.flat().filter(Boolean));
  // The clubs' breaks their calendars give, to keep classes out of them. A
  // break that gives only the day its holiday starts lasts the holiday in
  // its club's municipality
  const { events } = await fetchEvents({ cotemporality: "future" });
  const zips = new Map<string, string | undefined>(
    classes.map((c) => [c.sourceId, c.zip]),
  );
  const breaks = events
    .map(toListedEvent)
    .filter(
      (e): e is typeof e & { title: string; start: Date } =>
        !!e.title && !!e.start && isBreak(e.title),
    )
    .map((e) => throughHoliday(e, zips.get(e.sourceId)));
  // …and the public holidays, when every club is closed
  const year = now.getFullYear();
  const holidays = [year, year + 1].map(danishHolidays).flat();
  // Clubs that say when they're closed, on their calendars or class pages.
  // Other clubs' classes in the school holidays may well be cancelled. (Not
  // their past events too: a build's past events load these classes, and
  // waiting for them from here never ends)
  const breaksGiven = new Set([
    // Not the breaks long past many calendars still have
    ...breaks.filter((e) => (e.end ?? e.start) > now).map((e) => e.sourceId),
    ...classes.filter((c) => c.breaksGiven).map((c) => c.sourceId),
  ]);
  // The classes, each at its next start after the breaks
  const scheduled = afterSchoolHolidays(
    afterBreaks(classes, [...breaks, ...holidays]),
    now,
  ).map((c) => {
    const holiday =
      !breaksGiven.has(c.sourceId) && likelyBreak(c.nextStart, c.zip);
    return holiday ? { ...c, likelyBreak: holiday } : c;
  });
  // The trainings clubs' calendars have in their breaks, as their clubs'
  // one-off classes, unless a class is at that time already. (A class's
  // start before the breaks is no clash: the break cancels it)
  const oneOffs = trainingsInBreaks(
    events
      .map(toListedEvent)
      .filter(
        (e): e is typeof e & { title: string; start: Date } =>
          !!e.title && !!e.start,
      )
      .map((e) => ({ ...e, url: e.url ?? undefined, end: e.end ?? undefined })),
    breaks,
    now,
  )
    .map((training) => {
      const club = classes.find((c) => c.sourceId === training.sourceId);
      return (
        club &&
        !scheduled.some(
          (c) =>
            c.sourceId === club.sourceId &&
            +c.nextStart === +training.nextStart,
        ) && {
          ...training,
          sourceId: club.sourceId,
          source: club.source,
          zip: club.zip,
          classesUrl: training.url ?? club.classesUrl,
          federation: club.federation,
        }
      );
    })
    .filter((training) => !!training);
  return { classes: [...scheduled, ...oneOffs], failures };
};

// Past events hardly change, and fetching them all asks every source for
// years of them: every few hours is often enough. Future events keep the
// default, every 15 minutes
export const pastEventsLife = {
  stale: 5 * 60,
  revalidate: 3 * 60 * 60,
  expire: 365 * 24 * 60 * 60,
};

// Every calendar's events, and the calendars they couldn't be loaded from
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
  // what's fetched. So getClasses mustn't wait for past events: the build
  // would wait for itself, as /fortid did on the 29th of December 2026
  if (building() && cotemporality === "past") getClasses().catch(() => {});

  // For debugging
  const anySourceHasOnly = eventsSources.some(
    (source) => "only" in source && source.only,
  );

  const failures: LoadFailure[] = [];
  const events = await Promise.all(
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
              failures.push(
                failureOf(source.sourceId, err, calendar.calendarUrl),
              );
              return [];
            })
            .finally(() => {
              if (process.env.VERCEL) console.timeEnd(label);
            });
        }),
      ),
  ).then((events) => events.flat());
  return { events, failures };
};

type LoadedEvent = Awaited<ReturnType<typeof fetchEvents>>["events"][number];
// Any calendar's event in the same few fields: its title, start, end, place
// and link
const toListedEvent = (e: LoadedEvent) => {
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
};

export const getSortedEvents = async ({
  cotemporality,
  federationSlug,
}: {
  cotemporality: "past" | "future";
  // A federation's page, which also has what its own sources list for its
  // members: "Aspirantsamling"
  federationSlug?: string;
}) => {
  "use cache";
  if (cotemporality === "past") cacheLife(pastEventsLife);
  const now =
    cotemporality === "past"
      ? new Date(startOfTomorrow({ in: tz("Europe/Copenhagen") }))
      : new Date(startOfYesterday({ in: tz("Europe/Copenhagen") }));

  const { events: allEvents } = await fetchEvents({ cotemporality });

  const hours = ({ start, end }: { start: Date; end?: Date }) =>
    +(end ?? start) - +start;
  const listedEvents = allEvents
    .map(toListedEvent)
    .filter((e): e is typeof e & { title: string } => Boolean(e.title))
    .map((e) => ({
      ...e,
      location:
        (e.location &&
          withoutRepeatedPlaceParts(
            withoutPageTagline(
              e.location,
              eventsSources.find((s) => s.sourceId === e.sourceId)?.name ?? "",
            ),
          )) ||
        undefined,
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
    .filter((e) =>
      isForListing(e, {
        forMembers:
          federationSlug !== undefined &&
          "federation" in e &&
          Array.isArray(e.federation) &&
          e.federation.includes(federationSlug),
      }),
    )
    // By title, with the longest of one title first
    .sort(
      (a, b) =>
        a.title.localeCompare(b.title) ||
        hours(b) - hours(a) ||
        (cotemporality === "past" ? +b.start - +a.start : +a.start - +b.start),
    );

  return groupEvents(
    withDaysJoined(withoutClasses(listedEvents)),
    cotemporality,
  );
};
