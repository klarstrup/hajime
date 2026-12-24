import { tz } from "@date-fns/tz";
import { endOfDay } from "date-fns";
import {
  danishTime,
  parseFitplan,
  parsePiranyaEvents,
  renderClasses,
} from "../../utils.server";
import type { LoadParams } from "../sourceTypes";
import {
  facebookCalendar,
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
      fetchClasses("https://www.aarhus-karateklub.dk/praktisk/", now, {
        // Its children's classes: "Børn 7–10 år", "Børn 11+ år", "Børn 7–16 år"
        ages: {
          børn: { min: 7, max: 16 },
        },
      }),
  },
  {
    sourceId: "ronde-karateklub",
    name: "Rønde Karateklub",
    zip: "8410",
    type: "club",
    federation: ["iogkf", "dkarf"],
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
        {
          federation: "iogkf",
          // Its fees: "Børn (7-10år)", "Junior (11-14år)", "Junior (15-17år)";
          // the adults are older
          ages: {
            børn: { min: 7, max: 10 },
            junior: { min: 11, max: 17 },
            voksne: { min: 18, max: null },
          },
        },
      );
    },
    calendars: [
      {
        calendarUrl: "https://silkeborgkarateskole.dk/kalender",
        // "?from=" with no month lists all its months
        loadEvents: async () => {
          const page = await fetchText(
            "https://silkeborgkarateskole.dk/kalender?from=",
          );
          return parsePiranyaEvents(
            page.startsWith("{") ? JSON.parse(page).maincontent : page,
            "https://silkeborgkarateskole.dk/",
          );
        },
      },
    ],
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
    federation: ["iogkf", "dkarf"],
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
        // From its memberships: "Børn 7 - 14 år", "Voksen 15 - 99 år"
        ages: {
          børn: { min: 7, max: 14 },
          voksne: { min: 15, max: null },
        },
      }),
    calendars: [
      {
        calendarUrl: "https://karlslundekarate.dk/cms/Activity.aspx",
        loadEvents: (loadParams: LoadParams) =>
          fetchKlubModul("https://karlslundekarate.dk/cms/", loadParams),
      },
    ],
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
    calendars: [
      {
        calendarUrl: "https://saxkarate.dk/cms/Activity.aspx",
        loadEvents: (loadParams: LoadParams) =>
          fetchKlubModul("https://saxkarate.dk/cms/", loadParams),
      },
    ],
  },
  {
    sourceId: "hvidovre-karateskole",
    type: "club",
    name: "Hvidovre Karateskole",
    zip: "2650",
    federation: ["iogkf"],
    website: "https://jutsu.dk/",
    classesUrl: "https://jutsu.dk/tider",
    calendars: [
      {
        calendarUrl:
          "https://www.holdsport.net/klub/hvidovre-karateskole/sider/kalender",
        loadEvents: (loadParams: LoadParams) =>
          fetchHoldsportEvents(
            "https://www.holdsport.net/klub/hvidovre-karateskole/sider/kalender",
            loadParams,
          ).then((events) => events.filter((e) => e.event_type !== 2)),
      },
    ],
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
          {
            // "Børn 5-7 år", "Unge 8-12 år", "Unge 13-17 år", "Voksen (14-99
            // år)"
            ages: {
              børn: { min: 5, max: 7 },
              ungdom: { min: 8, max: 17 },
              voksne: { min: 14, max: null },
            },
          },
        ).filter(
          (c) =>
            !/lukket hold/i.test(c.className) && !/kobudo/i.test(c.className),
        ),
      ),
  },
  {
    sourceId: "international-okinawan-goju-ryu-karate-do-federation-danmark",
    name: "International Okinawan Goju Ryu Karate-do Federation – Danmark",
    type: "federation",
    federation: ["iogkf"],
    calendars: [
      {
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
              // Days in Denmark, the last one included: "22-05-2027 - 23-05-2027"
              const [start, end] = dateString.split(" - ").map((day) => {
                const [d, m, y] = day.split("-");
                return danishTime(`${y}-${m}-${d} 00:00`);
              }) as [Date, Date?];
              return {
                id: $(el).find(".wpem-event-action-url").attr("href")!.trim(),
                title: $(el).find(".wpem-event-title").text().trim(),
                start,
                end: end
                  ? new Date(+endOfDay(end, { in: tz("Europe/Copenhagen") }))
                  : undefined,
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
      facebookCalendar("https://www.facebook.com/IOGKF-Danmark-138998101367"),
    ],
  },
] as const;
