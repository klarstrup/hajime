import { TZDate } from "@date-fns/tz";
import { renderClasses } from "../../utils";
import type { LoadParams } from "../sourceTypes";
import {
  fetch$,
  fetchClasses,
  fetchHoldsportEvents,
  fetchKlubModul,
} from "../sourceUtils";

export const iogkfSources = [
  {
    sourceId: "risskov-karate-skole",
    name: "Risskov Karate Skole",
    type: "club",
    federation: ["iogkf"],
    classesUrl: "https://risskovkarateskole.dk/",
    async *loadClasses({ now }: { now: Date }) {
      yield* await fetchClasses("https://risskovkarateskole.dk/", now);
    },
  },
  {
    sourceId: "sax-karatecenter",
    type: "club",
    name: "Sax-Karatecenter",
    federation: ["iogkf", "dif"],
    classesUrl: "https://saxkarate.dk/cms/TeamOverviewList.aspx",
    async *loadClasses({ now }: { now: Date }) {
      const classes = await fetchClasses(
        "https://saxkarate.dk/cms/teamoverviewplan.aspx",
        now,
      );
      // The center also runs boxing fitness, which isn't karate
      yield* classes.filter((c) => c.className !== "Boksefitness");
    },
    calendarUrl: "https://saxkarate.dk/cms/Activity.aspx",
    loadEvents: (loadParams: LoadParams) =>
      fetchKlubModul("https://saxkarate.dk/cms/", loadParams),
  },
  {
    sourceId: "hvidovre-karateskole",
    type: "club",
    name: "Hvidovre Karateskole",
    federation: ["iogkf"],
    website: "https://jutsu.dk/",
    classesUrl: "https://jutsu.dk/tider",
    async *loadClasses({ now }: { now: Date }) {
      const $ = await fetch$("https://jutsu.dk/tider");
      // The full schedule; the newcomers' summary above it repeats parts of
      // it under other names
      const schedule = $("p")
        .filter((_, el) => $(el).text().includes("ØVRIGE TRÆNINGSTIDER"))
        .nextAll();
      // Closed teams ("lukket hold") aren't open to join
      yield* renderClasses(schedule, now).filter(
        (c) => !/lukket hold/i.test(c.className) && !/kobudo/i.test(c.className),
      );
    },
    calendarUrl:
      "https://www.holdsport.net/klub/hvidovre-karateskole/sider/kalender",
    loadEvents: (loadParams: LoadParams) =>
      fetchHoldsportEvents(
        { clubId: 20708, contentId: 468935 },
        loadParams,
      ).then((events) => events.filter((e) => e.event_type !== 2)),
  },
  {
    sourceId: "international-okinawan-goju-ryu-karate-do-federation-danmark",
    name: "International Okinawan Goju Ryu Karate-do Federation – Danmark",
    type: "federation",
    federation: ["iogkf"],
    calendarUrl: "https://www.iogkf.dk/iogkf-events/",
    loadEvents: async () => {
      const $ = await fetch$("https://www.iogkf.dk/iogkf-events/");

      const events = $(".event_listing")
        .map((_, el) => {
          const dateString = $(el)
            .find(".wpem-event-date-time-text")
            .text()
            .replace(/\s+/g, " ")
            .trim();
          const [start, end] = dateString
            .split(" - ")
            .map((s) => s.split(/[-T:]/).map(Number))
            .map((parts) => new Date(parts[2], parts[1] - 1, parts[0])) as [
            TZDate,
            TZDate?,
          ];
          return {
            id: $(el).find(".wpem-event-action-url").attr("href")!.trim(),
            title: $(el).find(".wpem-event-title").text().trim(),
            start: new Date(start),
            end: end ? new Date(end) : undefined,
            location:
              $(el).find(".wpem-event-location-text").text().trim() ||
              undefined,
            url: $(el).find(".wpem-event-action-url").attr("href")!.trim(),
          };
        })
        .toArray();

      return events;
    },
  },
] as const;
