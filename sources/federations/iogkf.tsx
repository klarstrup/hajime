import { TZDate } from "@date-fns/tz";
import { parseFitplan, renderClasses } from "../../utils";
import type { LoadParams } from "../sourceTypes";
import {
  fetch$,
  fetchClasses,
  fetchKlubmodulClasses,
  fetchHoldsportEvents,
  fetchKlubModul,
  fetchKlubmodulCalendarClasses,
  fetchText,
} from "../sourceUtils";

export const iogkfSources = [
  {
    sourceId: "aarhus-karateklub",
    name: "Aarhus Karateklub",
    zip: "8000",
    type: "club",
    federation: ["iogkf"],
    websiteUrl: "https://www.aarhus-karateklub.dk/",
    // The times are on the practical info page, not the training page
    classesUrl: "https://www.aarhus-karateklub.dk/praktisk/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.aarhus-karateklub.dk/praktisk/", now),
  },
  {
    sourceId: "ronde-karateklub",
    name: "Rønde Karateklub",
    zip: "8410",
    type: "club",
    federation: ["iogkf"],
    websiteUrl: "https://roendekarate.dk/",
    // Its weekly times; the upcoming sessions listed above them are dated
    classesUrl:
      "https://roendekarate.dk/ronde-karateklub/hold-og-traeningstider",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses(
        "https://roendekarate.dk/ronde-karateklub/hold-og-traeningstider",
        now,
      ),
  },
  {
    sourceId: "silkeborg-karate-skole",
    name: "Silkeborg Karate Skole",
    zip: "8600",
    type: "club",
    federation: ["iogkf"],
    websiteUrl: "https://silkeborgkarateskole.dk/",
    // A card per class, of labelled rows: "Tid", "Grad", "Instruktør". Some
    // are named by belt colours: "Voksne - Hvid/Gul/Grøn/Blå". Its platform
    // (Piranya) answers a request that accepts JSON with the page in JSON:
    // {"maincontent": "<div …"}
    classesUrl: "https://silkeborgkarateskole.dk/traeningstider",
    loadClasses: async ({ now }: { now: Date }) => {
      const page = await fetchText(
        "https://silkeborgkarateskole.dk/traeningstider",
      );
      return renderClasses(
        page.startsWith("{") ? JSON.parse(page).maincontent : page,
        now,
        { federation: "iogkf" },
      );
    },
  },
  {
    sourceId: "odense-karate-og-selvforsvarsklub",
    name: "Odense Karate og Selvforsvarsklub",
    zip: "5000",
    type: "club",
    federation: ["iogkf"],
    websiteUrl: "https://odensekarateskole.dk/",
    // A Fitplan timetable
    classesUrl: "https://odensekarateskole.dk/odense/traeningstider/",
    loadClasses: async ({ now }: { now: Date }) =>
      parseFitplan(
        await fetchText("https://odensekarateskole.dk/odense/traeningstider/"),
        now,
        { federation: "iogkf" },
      ),
  },
  {
    sourceId: "kobenhavn-karateklub",
    name: "København Karateklub",
    zip: "2000",
    type: "club",
    federation: ["iogkf"],
    websiteUrl: "https://kbhkarateklub.dk/",
    classesUrl:
      "https://kbhkarateklub.klub-modul.dk/cms/TeamOverviewplan.aspx#schematic",
    loadClasses: ({ now }: { now: Date }) =>
      fetchKlubmodulClasses("https://kbhkarateklub.klub-modul.dk/cms/", now, {
        federation: "iogkf",
      }),
  },
  {
    sourceId: "karlslunde-karate-skole",
    name: "Karlslunde Karate Skole",
    zip: "2690",
    type: "club",
    federation: ["iogkf"],
    websiteUrl: "https://karlslundekarate.dk/",
    // Its trainings are in its Klubmodul calendar; its team plan only lists
    // memberships
    classesUrl: "https://karlslundekarate.dk/cms/Activity.aspx",
    loadClasses: ({ now }: { now: Date }) =>
      fetchKlubmodulCalendarClasses("https://karlslundekarate.dk/cms/", now, {
        federation: "iogkf",
      }),
  },
  {
    sourceId: "risskov-karate-skole",
    name: "Risskov Karate Skole",
    zip: "8240",
    type: "club",
    federation: ["iogkf"],
    classesUrl: "https://risskovkarateskole.dk/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://risskovkarateskole.dk/", now),
  },
  {
    sourceId: "sax-karatecenter",
    type: "club",
    name: "Sax-Karatecenter",
    zip: "4990",
    federation: ["iogkf", "dif"],
    classesUrl: "https://saxkarate.dk/cms/TeamOverviewList.aspx",
    // The center also runs boxing fitness, which isn't karate
    loadClasses: ({ now }: { now: Date }) =>
      fetchKlubmodulClasses("https://saxkarate.dk/cms/", now).then((classes) =>
        classes.filter((c) => c.className !== "Boksefitness"),
      ),
    calendarUrl: "https://saxkarate.dk/cms/Activity.aspx",
    loadEvents: (loadParams: LoadParams) =>
      fetchKlubModul("https://saxkarate.dk/cms/", loadParams),
  },
  {
    sourceId: "hvidovre-karateskole",
    type: "club",
    name: "Hvidovre Karateskole",
    zip: "2650",
    federation: ["iogkf"],
    website: "https://jutsu.dk/",
    classesUrl: "https://jutsu.dk/tider",
    calendarUrl:
      "https://www.holdsport.net/klub/hvidovre-karateskole/sider/kalender",
    // Only the full schedule after "ØVRIGE TRÆNINGSTIDER"; the newcomers'
    // summary above it repeats parts of it under other names. Closed teams
    // ("lukket hold") aren't open to join
    loadClasses: ({ now }: { now: Date }) =>
      fetch$("https://jutsu.dk/tider").then(($) =>
        renderClasses(
          $("p")
            .filter((_, el) => $(el).text().includes("ØVRIGE TRÆNINGSTIDER"))
            .nextAll(),
          now,
        ).filter(
          (c) =>
            !/lukket hold/i.test(c.className) && !/kobudo/i.test(c.className),
        ),
      ),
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
