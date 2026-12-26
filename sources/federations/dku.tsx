import type { LoadParams, SquareSpace } from "../sourceTypes";
import {
  facebookCalendar,
  fetch$,
  fetchClasses,
  fetchKlubmodulClasses,
  fetchIcsEvents,
  fetchJson,
  fetchKlubModul,
  fetchTribeEvents,
} from "../sourceUtils";

export const dkuSources = [
  {
    sourceId: "dansk-karate-union",
    name: "Dansk Karate Union",
    type: "federation",
    federation: ["dku"],
    calendars: [
      {
        calendarUrl: "https://kyokushin.dk/kalender/",
        loadEvents: ({ cotemporality }: { cotemporality: "past" | "future" }) =>
          fetchIcsEvents(
            `https://kyokushin.dk/kalender/?ical=1${cotemporality === "past" ? "&eventDisplay=past" : ""}`,
          ),
      },
      facebookCalendar(
        "https://www.facebook.com/profile.php?id=100064868797020",
      ),
    ],
  },
  {
    sourceId: "sydsjaellands-kyokushin-klub",
    name: "Sydsjællands Kyokushin Klub",
    // Parkvænget 12
    zip: "4760",
    type: "club",
    federation: ["dku"],
    // Its name is from the CVR register; DKU's list of dojos, which gives its
    // address, still calls it Sydsjællands Kampsportsklub. Only a Facebook
    // page, without its times
    websiteUrl: "https://www.facebook.com/profile.php?id=100063728402652",
    calendars: [
      facebookCalendar(
        "https://www.facebook.com/profile.php?id=100063728402652",
      ),
    ],
  },
  {
    sourceId: "kakushin-dojo",
    name: "Kakushin Dojo",
    // Klitmøllervej 8, by DKU's list of dojos
    zip: "2720",
    type: "club",
    federation: ["dku"],
    classesUrl: "https://kakushin.dk/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://kakushin.dk/", now),
  },
  {
    sourceId: "ballerup-kyokushin-karate",
    name: "Ballerup Kyokushin Karate",
    zip: "2750",
    type: "club",
    federation: ["dku"],
    classesUrl: "https://www.ballerupkyokushin.dk/programmer",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.ballerupkyokushin.dk/programmer", now),
    calendars: [
      facebookCalendar("https://www.facebook.com/BallerupKyokushin/"),
    ],
  },
  {
    sourceId: "enso-people-karate",
    name: "Ensō People Karate",
    zip: "2200",
    type: "club",
    federation: ["dku"],
    classesUrl: "https://www.ensopeople.org/kopi-af-karate",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.ensopeople.org/kopi-af-karate", now),
  },
  {
    sourceId: "kyokushin-karate-billund",
    name: "Kyokushin Karate Billund",
    zip: "7190",
    type: "club",
    federation: ["dku"],
    classesUrl:
      "https://www.billund-if.dk/afdeling_karate/dk/schedule-location/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses(
        "https://www.billund-if.dk/afdeling_karate/dk/schedule-location/",
        now,
      ),
  },
  {
    sourceId: "graasten-karate-klub",
    name: "Gråsten Karate Klub",
    zip: "6300",
    type: "club",
    federation: ["dku"],
    classesUrl: "https://www.graastenkarateklub.dk/priser/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.graastenkarateklub.dk/priser/", now),
    calendars: [
      {
        calendarUrl: "https://www.graastenkarateklub.dk/kalender/",
      },
    ],
  },
  {
    sourceId: "aabenraa-karate-klub",
    name: "Aabenraa Karate Klub",
    zip: "6200",
    type: "club",
    federation: ["dku"],
    classesUrl: "https://www.aabenraakarateklub.dk/traeningstider/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.aabenraakarateklub.dk/traeningstider/", now, {
        // "Kids 6 – 10 år", "Junior (MON) 10 -13 år", "Senior fra 14 år"
        ages: {
          kids: { min: 6, max: 10 },
          junior: { min: 10, max: 13 },
          voksne: { min: 14, max: null },
        },
      }),
    calendars: [
      {
        calendarUrl: "https://www.aabenraakarateklub.dk/aktiviteter/",
        // All-in-One Event Calendar's export of all its events
        loadEvents: () =>
          fetchIcsEvents(
            "https://www.aabenraakarateklub.dk/?plugin=all-in-one-event-calendar&controller=ai1ec_exporter_controller&action=export_events&no_html=true",
          ),
      },
    ],
  },
  {
    sourceId: "aarhus-shinkyokushin-karate",
    name: "Aarhus Shinkyokushin Karate",
    zip: "8000",
    type: "club",
    federation: ["dku"],
    classesUrl: "https://aarhusshinkyokushinkarate.dk/?page_id=1361",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://aarhusshinkyokushinkarate.dk/?page_id=1361", now, {
        className: "Træning",
      }),
    calendars: [
      facebookCalendar(
        "https://www.facebook.com/profile.php?id=61558840562009",
      ),
    ],
  },
  {
    sourceId: "middelfart-karate-klub",
    name: "Middelfart Karate Klub",
    zip: "5500",
    type: "club",
    federation: ["dku"],
    classesUrl: "https://middelfartkarate.dk/traeningstider/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://middelfartkarate.dk/traeningstider/", now),
    calendars: [
      {
        calendarUrl: "https://middelfartkarate.dk/events/",
        loadEvents: () => fetchTribeEvents("https://middelfartkarate.dk"),
      },
    ],
  },
  {
    sourceId: "svendborg-karateskole-kyokushinkai",
    name: "Svendborg Karateskole Kyokushinkai",
    zip: "5700",
    type: "club",
    federation: ["dku"],
    classesUrl: "https://svendborg-karateskole.dk/#tider",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://svendborg-karateskole.dk/", now),
  },
  {
    sourceId: "karateklubben-kenzoku",
    name: "Karateklubben Kenzoku",
    zip: "2200",
    type: "club",
    federation: ["dku", "dgi"],
    calendars: [
      {
        calendarUrl: "https://kenzoku-karate.dk/kalender",
        loadEvents: () =>
          fetchIcsEvents(
            "https://calendar.google.com/calendar/ical/b418b06beb19586d457e0914c5faa192e5823a33120645206a58c61c8bac1565%40group.calendar.google.com/public/basic.ics",
          ),
      },
      facebookCalendar("https://www.facebook.com/KarateklubbenKenzoku"),
    ],
    classesUrl: "https://kenzoku-karate.dk/hold",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://kenzoku-karate.dk/hold", now),
  },
  {
    sourceId: "roskilde-karate-klub",
    name: "Roskilde Karate Klub",
    zip: "4000",
    type: "club",
    federation: ["dku", "dai", "dif"],
    calendars: [
      {
        calendarUrl: "https://roskildekarateklub.dk/events",
        loadEvents: () =>
          fetchIcsEvents(
            "https://calendar.google.com/calendar/ical/ph0n9gra71t3a81ksfjkhts7mc%40group.calendar.google.com/public/basic.ics",
          ),
      },
      facebookCalendar(
        "https://www.facebook.com/profile.php?id=100063654665814",
      ),
    ],
    classesUrl: "https://roskildekarateklub.dk/hold-priser",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://roskildekarateklub.dk/hold-priser", now),
  },
  {
    sourceId: "farum-kyokushin",
    name: "Farum Kyokushin",
    zip: "3520",
    type: "club",
    federation: ["dku", "dai", "dgi"],
    calendars: [
      {
        calendarUrl: "https://farumkyokushin.dk/kalenderliste/",
        loadEvents: async () => {
          const farumKyokushin$ = await fetch$(
            "https://farumkyokushin.dk/kalenderliste/",
          );
          return farumKyokushin$("[data-event_id]")
            .map((_, el) => {
              const timeString = farumKyokushin$(el).attr("data-time")!;
              const [start, end] = timeString
                .split("-")
                .map(Number)
                .map((n) => new Date(n * 1000));

              return {
                id: farumKyokushin$(el).attr("data-event_id"),
                start,
                end,
                title: farumKyokushin$(el).find(".evcal_event_title").text(),
                location: farumKyokushin$(el)
                  .find(".event_location_name")
                  .text(),
                url: farumKyokushin$(el).find("[itemprop='url']").attr("href"),
              };
            })
            .toArray();
        },
      },
      facebookCalendar("https://www.facebook.com/FarumKyokushinKarate"),
    ],
    classesUrl: "https://farumkyokushin.dk/traeningstider/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://farumkyokushin.dk/traeningstider/", now),
  },
  {
    sourceId: "karateklubben-kyokushinkai-kobenhavn",
    name: "Karateklubben Kyokushinkai København",
    zip: "2400",
    type: "club",
    federation: ["dku", "dgi"],
    calendars: [
      {
        calendarUrl: "https://karateklub.com/cms/Activity.aspx",
        loadEvents: (loadParams: LoadParams) =>
          fetchKlubModul("https://karateklub.com/cms/", loadParams),
      },
      facebookCalendar(
        "https://www.facebook.com/profile.php?id=100057520776571",
      ),
    ],
    classesUrl: "https://karateklub.com/traening-og-hold",
    // The public page shows the kids' times as an image; Klubmodul's team
    // plan has them all as text
    // Tuesday is one Kamphold for everyone; the junior and adult teams are
    // listed that day only to show they can train too
    loadClasses: ({ now }: { now: Date }) =>
      fetchKlubmodulClasses("https://karateklub.com/cms/", now).then(
        (classes) =>
          classes.filter(
            (c) => c.weekday !== "TU" || c.className.startsWith("Kamphold"),
          ),
      ),
  },
  {
    sourceId: "shinryokudan-nansensgade-karate",
    name: "Shinryokudan - Nansensgade Karate",
    zip: "1366",
    type: "club",
    federation: ["dku"],
    calendars: [
      {
        calendarUrl: "https://www.nansensgadekarate.dk/klubkalender",
        loadEvents: async ({ cotemporality, now }: LoadParams) => {
          const shinryokudanSquarespaceCalendarStartDate = new Date(2022, 5);
          // iterate over every month from shinryokudanSquarespaceCalendarStartDate until three empty months are encountered
          let emptyMonths = 0;
          const currentMonth =
            cotemporality === "past"
              ? new Date(shinryokudanSquarespaceCalendarStartDate)
              : new Date(now);
          const shinryokudanEvents: SquareSpace.GetItemsByMonthEvent[] = [];
          while (emptyMonths < 3) {
            // fetch events for the current month
            const month = currentMonth.getMonth() + 1;
            const year = currentMonth.getFullYear();
            const url = `https://www.nansensgadekarate.dk/api/open/GetItemsByMonth?month=${month}-${year}&collectionId=628f69cd8b60603dfc865e80`;
            const events =
              await fetchJson<SquareSpace.GetItemsByMonthEvent[]>(url);
            if (events.length === 0) {
              emptyMonths++;
            } else {
              emptyMonths = 0;
              shinryokudanEvents.push(
                ...events.map((e) => ({
                  ...e,
                  location: null,
                  fullUrl: new URL(
                    e.fullUrl,
                    "https://www.nansensgadekarate.dk",
                  ).toString(),
                  structuredContent: {
                    ...e.structuredContent,
                    startDate: new Date(e.structuredContent.startDate),
                    endDate: new Date(e.structuredContent.endDate),
                  },
                })),
              );
            }
            currentMonth.setMonth(currentMonth.getMonth() + 1);

            if (cotemporality === "past" && currentMonth < now) break;
          }
          return shinryokudanEvents;
        },
      },
    ],
    classesUrl: "https://www.nansensgadekarate.dk/traeningstider",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.nansensgadekarate.dk/traeningstider", now, {
        // "BØRNEHOLD (8-13 år)", "JUNIORHOLD (13-18 år)"
        ages: {
          børn: { min: 8, max: 13 },
          junior: { min: 13, max: 18 },
        },
      }),
  },
  {
    sourceId: "frederiksberg-karateskole",
    name: "Frederiksberg Karateskole",
    zip: "2000",
    type: "club",
    federation: ["dku"],
    classesUrl: "https://www.frederiksbergkarateskole.dk/tr%C3%A6ningstider-0",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses(
        "https://www.frederiksbergkarateskole.dk/tr%C3%A6ningstider",
        now,
        {
          // "Barnet skal være min. 9 år for at starte på børneholdet og max 14
          // år"
          ages: {
            børn: { min: 9, max: 14 },
          },
        },
      ),
  },
] as const;
