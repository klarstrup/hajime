import { tz } from "@date-fns/tz";
import * as cheerio from "cheerio";
import { endOfDay } from "date-fns";
import type { LoadParams } from "../../sources/sourceTypes";
import {
  facebookCalendar,
  fetch$,
  fetch1,
  fetchClasses,
  fetchDatedListEvents,
  fetchHoldsportClasses,
  fetchHoldsportEvents,
  fetchIcsEvents,
  fetchKlubModul,
  fetchKlubmodulClasses,
  fetchMentoclub,
  fetchMentoclubClasses,
  fetchNemtilmeldEvents,
  fetchText,
  fetchTribeEvents,
  fetchYearListEvents,
  ownUserAgent,
} from "../../sources/sourceUtils";
import { danishTime, renderClasses } from "../../utils.server";

export const dkarfSources = [
  {
    sourceId: "tokon-hjorring-karate",
    name: "TOKON Hjørring Karate",
    zip: "9760", // Vrå
    type: "club",
    federation: ["dkarf"],
    classesUrl: "https://tokon.mento.club/traening/traeningstider", // http://tokon.dk/
    // From the teams' trainings in its calendar
    loadClasses: ({ now }: { now: Date }) =>
      fetchMentoclubClasses("https://tokon.mento.club", now, {
        // "Der er ingen træning på helligdage og når skolerne holder ferie"
        keepsSchoolHolidays: true,
        // "TOKON Kids 4-6år", "Børn 7-9år", "Unge 10-13år", "Voksne (14-99år)"
        ages: {
          kids: { min: 4, max: 6 },
          børn: { min: 7, max: 9 },
          ungdom: { min: 10, max: 13 },
          voksne: { min: 14, max: null },
        },
      }),
  },
  {
    sourceId: "ishoj-karate-klub",
    name: "Ishøj Karate Klub",
    zip: "2635",
    type: "club",
    federation: ["dkarf"],
    classesUrl: "https://www.ishojkarateklub.dk/side.asp?ID=29822",
    // Each team has a page of its own, linked from the list: "Børn Grp. 1 >"
    loadClasses: ({ now }: { now: Date }) =>
      fetch$("https://www.ishojkarateklub.dk/side.asp?ID=29822").then(($) => {
        const teams = new Map(
          $("a")
            .toArray()
            .map((a) => [$(a).attr("href"), $(a).text().trim()] as const)
            .filter(
              (link): link is [string, string] =>
                !!link[0] && link[1].endsWith(">") && !/aflyst/i.test(link[1]),
            ),
        );
        return Promise.all(
          [...teams].map(([href, team]) =>
            fetchClasses(
              new URL(href, "https://www.ishojkarateklub.dk/"),
              now,
              {
                className: team.replace(/\s*>$/, ""),
                // "Minikarate fra 4 år til 6 år", "børn 7 år og opefter",
                // "Voksne +15 år"
                ages: {
                  mini: { min: 4, max: 6 },
                  børn: { min: 7, max: 14 },
                  voksne: { min: 15, max: null },
                },
              },
            ),
          ),
        ).then((classes) => classes.flat());
      }),
    calendars: [
      {
        calendarUrl: "https://www.ishojkarateklub.dk/calendar.asp", // klubnet
      },
    ],
  },
  {
    sourceId: "ikast-karate-klub-kaigan",
    name: "Ikast Karate Klub Kaigan",
    zip: "7430",
    type: "club",
    federation: ["dkarf", "dif"],
    classesUrl: "https://kaigankarate.net/index.php?id=default",
    // With its members' page, which gives its breaks: "Første træning efter
    // ferie: MANDAG d. 11 JANUAR 2027"
    loadClasses: ({ now }: { now: Date }) =>
      Promise.all(
        [
          "https://kaigankarate.net/index.php?id=default",
          "https://kaigankarate.net/info.php",
        ].map((url) => fetchText(url)),
      ).then((pages) => renderClasses(pages.join(""), now)),
    calendars: [
      {
        calendarUrl: "https://kaigankarate.net/info.php",
        loadEvents: () =>
          fetchYearListEvents("https://kaigankarate.net/info.php"),
      },
    ],
  },
  {
    sourceId: "horsholm-karateklub",
    name: "Hørsholm Karateklub",
    zip: "2970",
    type: "club",
    federation: ["jks", "dkarf", "dif"],
    calendars: [
      {
        calendarUrl: "https://horsholmkarate.dk/kalender.html",
        loadEvents: () =>
          fetchYearListEvents("https://horsholmkarate.dk/kalender.html"),
      },
      facebookCalendar("https://www.facebook.com/horsholmkarateklub"),
    ],
    classesUrl: "https://horsholmkarate.dk/klubben/tr%25c3%25a6ningstider.html",
    // Without a grade of its own, a class can name belts: "Øvede – sortbælter"
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses(
        "https://horsholmkarate.dk/klubben/tr%25c3%25a6ningstider.html",
        now,
        { federation: "jks" },
      ),
  },
  {
    sourceId: "juelsminde-shotokan-karate-do-kai",
    name: "Juelsminde Shotokan Karate Do-Kai",
    zip: "7150",
    type: "club",
    federation: ["skif", "dkarf", "dif"],
    classesUrl: "https://www.juelsmindekarate.dk/traeningstider/",
    // The times have been "gældende fra 2/9-2019" for years
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.juelsmindekarate.dk/traeningstider/", now),
  },
  {
    sourceId: "itosu-kai-karate-dragor",
    name: "Itosu-Kai Karate Dragør",
    zip: "2791",
    type: "club",
    federation: ["dkarf", "dif"],
    classesUrl: "https://itosukaidragoer.dk/hold-traenerplan-og-kontingent",
    loadClasses: ({ now }: { now: Date }) =>
      fetchKlubmodulClasses("https://itosukaidragoer.dk/cms/", now),
    calendars: [
      {
        calendarUrl: "https://itosukaidragoer.dk/cms/activity.aspx",
        loadEvents: (loadParams: LoadParams) =>
          fetchKlubModul("https://itosukaidragoer.dk/cms/", loadParams),
      },
    ],
  },
  {
    sourceId: "struer-karate-klub",
    name: "Struer Karate Klub",
    zip: "7600",
    type: "club",
    federation: ["jks", "dkarf", "dif"],
    // Its "Træningstider" are the hall's opening hours, not its teams' times
    classesUrl:
      "https://www.struerkarate.dk/index.php/klub-info/traeningstider",
    calendars: [
      {
        calendarUrl: "https://www.struerkarate.dk/index.php/kalender",
        loadEvents: () =>
          fetchYearListEvents(
            "https://www.struerkarate.dk/index.php/kalender",
            ownUserAgent,
          ),
      },
    ],
  },
  {
    sourceId: "bushi-karate",
    name: "Bushi Karate",
    zip: "3200",
    type: "club",
    federation: ["jks", "dkarf"],
    calendars: [
      {
        calendarUrl: "https://www.bushi.dk/kalender--events/kalender",
        loadEvents: () =>
          fetchIcsEvents(
            "https://calendar.google.com/calendar/ical/890f871f68c1185a2c3eb0c2f7ce3c52fd4724be39afae0c1f2f5f598e051548%40group.calendar.google.com/public/basic.ics",
          ).then((events) =>
            events.filter((e) => !e.summary.includes("X-Mas Cup")),
          ),
      },
      {
        calendarUrl: "https://www.bushi.dk/kalender--events/events",
        loadEvents: async ({ cotemporality }: LoadParams) => {
          if (!process.env.VERCEL) return [];

          if (cotemporality === "past") return [];

          // Bushi's site is one of mento.club's, so it waits its turn in
          // mento.club's queue: asked too often, mento.club blocks us
          const bushi$ = await fetch$(
            "https://www.bushi.dk/kalender--events/events",
            "mento.club",
          );

          const events = bushi$("[data-event-card]")
            .map((_, el) => {
              const $el = bushi$(el);

              const startDateString =
                $el.find("time[datetime]").attr("datetime") || "";
              const startTimeString =
                $el.find(".time .from").text().trim() ||
                $el.find(".time").text().trim() ||
                "";

              const isAllDay =
                startTimeString === "All day" ||
                startTimeString === "Hele dagen";

              // In Danish time: "2027-01-23", "10:00"
              const startDate = danishTime(
                `${startDateString} ${isAllDay ? "00:00" : startTimeString}`,
              );

              const endTimeString = $el.find(".time .to").text().trim() || "";

              const endDateDay = $el.find("time .to .day").text().trim() || "";
              const endDateMonthText = $el
                .find("time .to .month")
                .text()
                .trim();
              // map text month to number
              const months = [
                "Jan",
                "Feb",
                "Mar",
                "Apr",
                "May",
                "Jun",
                "Jul",
                "Aug",
                "Sep",
                "Oct",
                "Nov",
                "Dec",
              ];
              const endDateMonth =
                (endDateMonthText &&
                  (months.indexOf(endDateMonthText) + 1)
                    .toString()
                    .padStart(2, "0")) ||
                startDateString.split("-")[1];

              const endDateTimeString = `${startDateString
                .split("-")
                .map((part, index) =>
                  index === 0
                    ? part
                    : index === 1 && endDateMonth
                      ? endDateMonth.padStart(2, "0")
                      : index === 2 && endDateDay
                        ? endDateDay.padStart(2, "0")
                        : part,
                )
                .join("-")}T${endTimeString}`;

              const endDate = isAllDay
                ? endOfDay(startDate, { in: tz("Europe/Copenhagen") })
                : danishTime(endDateTimeString);

              return {
                title: $el.find("h2").text().trim(),
                // "/event/dragecup"
                url: $el.find("a").attr("href")
                  ? new URL(
                      $el.find("a").attr("href")!,
                      "https://www.bushi.dk/",
                    ).toString()
                  : undefined,
                start: startDate,
                end: endDate,
                location: $el.find(".location").text().trim() || undefined,
              };
            })
            .toArray()
            .filter((e) => !e.title.includes("X-Mas Cup"));

          return events;
        },
      },
    ],
    classesUrl: "https://www.bushi.dk/om-bushi/traeningstider",
    // Times not in use are listed too: "Pause", "Karabata - … - Ikke aktivt",
    // "Familiehold … - Start januar 2027". A budo club: the jiu-jitsu classes
    // aren't karate
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.bushi.dk/om-bushi/traeningstider", now, {
        federation: "jks",
      }).then((classes) =>
        classes.filter(
          (c) =>
            !/^pause$|ikke aktivt|\bstart \p{L}+ \d{4}\b|jiu-jitsu/iu.test(
              c.className,
            ),
        ),
      ),
  },
  {
    sourceId: "shobu-ippon-denmark",
    name: "Shobu Ippon Denmark",
    type: "federation",
    federation: ["dkarf"],
    calendars: [
      {
        calendarUrl: "https://shobuippondanmark.dk/?post_type=tribe_events",
        loadEvents: ({ cotemporality }: LoadParams) =>
          fetchIcsEvents(
            `https://shobuippondanmark.dk/?post_type=tribe_events&eventDisplay=list${cotemporality === "past" ? "&tribe_event_display=past" : ""}&ical=1`,
          ),
      },
      facebookCalendar("https://www.facebook.com/shobuippondanmark"),
    ],
  },
  {
    sourceId: "budokan-solrod",
    type: "club",
    name: "Budokan Karate Solrød",
    zip: "2680",
    federation: ["jka", "dkc", "dkarf"],
    classesUrl: "https://www.budokan-solrod.dk/traening/",
    // From the teams' trainings in its calendar. Without grades of its own, a
    // class can name belts: "for alle farvede bælter"
    loadClasses: ({ now }: { now: Date }) =>
      fetchMentoclubClasses("https://budokankaratesolroed.mento.club", now, {
        federation: "jka",
      }),
    calendars: [
      {
        calendarUrl: "https://www.budokan-solrod.dk/events/",
        loadEvents: ({ cotemporality }: LoadParams) =>
          fetchIcsEvents(
            `https://www.budokan-solrod.dk/events/?post_type=tribe_events&eventDisplay=list${cotemporality === "past" ? "&tribe_event_display=past" : ""}&ical=1`,
          ),
      },
      {
        calendarUrl: "https://budokankaratesolroed.mento.club/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://budokankaratesolroed.mento.club", loadParams),
      },
    ],
  },
  {
    sourceId: "sportskarate-dk",
    name: "Sportskarate.dk",
    zip: "9000",
    type: "club",
    federation: ["dkarf"],
    classesUrl: "https://sportskarate.dk/cms/TeamOverviewplan.aspx#schematic",
    // Trial bookings ("Prøvetræning") run alongside the regular classes
    loadClasses: ({ now }: { now: Date }) =>
      fetchKlubmodulClasses("https://sportskarate.dk/cms/", now).then(
        (classes) => classes.filter((c) => c.className !== "Prøvetræning"),
      ),
    calendars: [
      {
        calendarUrl: "https://sportskarate.dk/cms/Activity.aspx",
        loadEvents: (loadParams: LoadParams) =>
          fetchKlubModul("https://sportskarate.dk/cms/", loadParams).then(
            (events) => events.filter((e) => !e?.title.includes("Bestilling")),
          ),
      },
      facebookCalendar("https://www.facebook.com/Sportskarate.dk"),
    ],
  },
  {
    sourceId: "karate-do-gentofte",
    name: "Karate-Do Gentofte",
    zip: "2900",
    type: "club",
    federation: ["dkarf", "ijka"],
    classesUrl: "https://karate-do-gentofte.dk/traeningstider",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://karate-do-gentofte.dk/traeningstider", now),
    calendars: [
      {
        calendarUrl: "https://karate-do-gentofte.dk/cms/Activity.aspx",
        loadEvents: (loadParams: LoadParams) =>
          fetchKlubModul("https://karate-do-gentofte.dk/cms/", loadParams),
      },
    ],
  },
  {
    sourceId: "herlev-karateklub",
    name: "Herlev Karateklub",
    zip: "2730",
    type: "club",
    federation: ["ijka", "jks"],
    websiteUrl: "https://hkk.dk/da/",
    classesUrl: "https://hkk.dk/da/?page_id=53",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://hkk.dk/da/?page_id=53", now, {
        monGrades: false,
        federation: "jks",
        // "Miniput ... alder 5-7 år", "175 kr for børn 8-15 år", 225 kr "pr
        // voksen"
        ages: {
          mini: { min: 5, max: 7 },
          børn: { min: 8, max: 15 },
          voksne: { min: 16, max: null },
        },
      }),
  },
  {
    sourceId: "gentofte-shotokan-karate-do-kai",
    name: "Gentofte Shotokan Karate-Do Kai",
    zip: "2920",
    type: "club",
    federation: ["hdki", "dkarf"],
    classesUrl: "https://gentoftekarate.dk/cms/TeamOverviewplan.aspx",
    loadClasses: ({ now }: { now: Date }) =>
      fetchKlubmodulClasses("https://gentoftekarate.dk/cms/", now),
    calendars: [
      {
        calendarUrl: "https://gentoftekarate.dk/cms/Activity.aspx",
      },
      facebookCalendar("https://www.facebook.com/GentofteKarate"),
    ],
    /* // They don't do public events, no reason to fetch them
    loadEvents: (loadParams: LoadParams) =>
      fetchKlubModul("https://gentoftekarate.dk/cms/", loadParams),
    */
  },
  {
    sourceId: "osterbro-shotokan-karate",
    name: "Østerbro Shotokan Karate",
    zip: "2100",
    type: "club",
    federation: ["dkarf", "skif"],
    calendars: [
      {
        calendarUrl: "https://www.2100-shotokan.dk/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://www.2100-shotokan.dk", loadParams),
      },
    ],
    classesUrl: "https://www.2100-shotokan.dk/information/traeningstider",
    // From the teams' trainings in its calendar
    loadClasses: ({ now }: { now: Date }) =>
      fetchMentoclubClasses("https://www.2100-shotokan.dk", now, {
        federation: "skif",
        // "Mini-karate (6 - 7 år)", "Børnehold (8-9 år)", "Juniorhold (10-15
        // år)", "Voksne (16 år+)"
        ages: {
          mini: { min: 6, max: 7 },
          børn: { min: 8, max: 9 },
          junior: { min: 10, max: 15 },
          voksne: { min: 16, max: null },
        },
      }),
  },
  {
    sourceId: "alleroed-karate-dojo",
    name: "Allerød Karate Dojo",
    zip: "3450",
    type: "club",
    federation: ["skif", "dkarf", "dif"],
    calendars: [
      {
        calendarUrl: "https://www.akd.dk/traening/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://www.akd.dk", loadParams),
      },
    ],
    classesUrl: "https://www.akd.dk/traening/traeningstider-og-holdoversigt",
    // From the teams' trainings in its calendar, which also has the halls'
    // bookings by others: "FOF (ikke AKD)"
    loadClasses: ({ now }: { now: Date }) =>
      fetchMentoclubClasses("https://www.akd.dk", now, {
        federation: "skif",
        // "Unge 1. kyu og dan ... 14+-30 år", "Sort + 1. kyu 16 år+"
        ages: {
          ungdom: { min: 14, max: 30 },
          voksne: { min: 16, max: null },
        },
      }).then((classes) =>
        classes.filter((c) => !/\(ikke AKD\)/i.test(c.className)),
      ),
  },
  {
    sourceId: "itosu-kai-karate-do-slagelse",
    name: "Itosu-Kai Karate-do Slagelse",
    zip: "4200",
    type: "club",
    federation: ["dkarf"],
    calendars: [
      {
        calendarUrl: "https://slagelsekarate.dk/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://slagelsekarate.dk", loadParams),
      },
    ],
    // The teams' trainings are in its calendar
    classesUrl: "https://slagelsekarate.dk/calendar",
    loadClasses: ({ now }: { now: Date }) =>
      fetchMentoclubClasses("https://slagelsekarate.dk", now),
  },
  {
    sourceId: "bosatsu-itosu-kai-karatedo",
    name: "Bosatsu Itosu-kai Karatedo",
    zip: "2500",
    type: "club",
    federation: ["dkarf"],
    calendars: [
      {
        calendarUrl: "https://www.bosatsu.dk/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://www.bosatsu.dk", loadParams),
      },
    ],
    classesUrl: "https://www.bosatsu.dk/hold/loerdagstraening",
    // From the teams' trainings in its calendar
    loadClasses: ({ now }: { now: Date }) =>
      fetchMentoclubClasses("https://www.bosatsu.dk", now, {
        // "Alle børn er velkomne, men skal være 6 år", "Når man fylder 9 år
        // rykker man op på Børneholdet 9-10-11 år", "Juniorholdet er for børn
        // og unge i alderen 12-17 år"; the adults are older
        ages: {
          mini: { min: 6, max: 8 },
          børn: { min: 9, max: 11 },
          junior: { min: 12, max: 17 },
          voksne: { min: 18, max: null },
        },
      }),
  },
  {
    sourceId: "vejle-shotokan-karate-do",
    name: "Vejle Shotokan Karate-Do",
    zip: "7100",
    type: "club",
    federation: ["skif", "dkarf", "dif"],
    calendars: [
      {
        calendarUrl: "https://www.shotokan.dk/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://www.shotokan.dk", loadParams),
      },
    ],
    classesUrl: "https://www.shotokan.dk/hold/traeningstider",
    // From the teams' trainings in its calendar
    loadClasses: ({ now }: { now: Date }) =>
      fetchMentoclubClasses("https://www.shotokan.dk", now, {
        federation: "skif",
        // "Mini holdet (6-9 år)", "Junior (10-14 år)", "Senior (15 år +)"
        ages: {
          mini: { min: 6, max: 9 },
          junior: { min: 10, max: 14 },
          voksne: { min: 15, max: null },
        },
      }),
  },
  {
    sourceId: "vordingborg-karateklub",
    name: "Vordingborg Karateklub",
    zip: "4760",
    type: "club",
    federation: ["iogkf", "dkarf", "dif"],
    calendars: [
      {
        calendarUrl: "https://www.vordingborg-karate.dk/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://www.vordingborg-karate.dk", loadParams),
      },
    ],
    classesUrl: "https://www.vordingborg-karate.dk/traeningen/traeningstider",
    // From the teams' trainings in its calendar
    loadClasses: ({ now }: { now: Date }) =>
      fetchMentoclubClasses("https://www.vordingborg-karate.dk", now, {
        // "Ferieperioden i træningen følger folkeskolens feriekalender"
        keepsSchoolHolidays: true,
        // "Børn/Ungdom (7-14år)", "VOKSNE (14+år)"
        ages: {
          børn: { min: 7, max: 14 },
          ungdom: { min: 7, max: 14 },
          voksne: { min: 14, max: null },
        },
      }),
  },
  {
    sourceId: "braedstrup-shotokan-karate-klub",
    name: "Brædstrup Shotokan Karate Klub",
    zip: "8740",
    type: "club",
    federation: ["skif", "dkarf", "dif"],
    calendars: [
      {
        calendarUrl: "https://www.braedstrup-shotokan.dk/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://www.braedstrup-shotokan.dk", loadParams),
      },
    ],
    classesUrl: "https://www.braedstrup-shotokan.dk/information",
    // From the teams' trainings in its calendar
    loadClasses: ({ now }: { now: Date }) =>
      fetchMentoclubClasses("https://www.braedstrup-shotokan.dk", now, {
        federation: "skif",
        // "Minikarate for børn, fra 5 år", "Begynderhold for børn ..., fra 8
        // år"
        ages: {
          mini: { min: 5, max: 7 },
          børn: { min: 8, max: null },
        },
      }),
  },
  {
    sourceId: "kalundborg-karateklub-dokan",
    name: "Kalundborg Karateklub Dokan",
    zip: "4400",
    type: "club",
    federation: ["skif", "dkarf", "dif"],
    calendars: [
      {
        calendarUrl: "https://kalundborgkarate.mento.club/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://kalundborgkarate.mento.club/", loadParams),
      },
    ],
    classesUrl: "https://kalundborgkarate.mento.club/hold-tidersted",
    // From the teams' trainings in its calendar. Grades given as belt
    // colours: "Brun/Sort bælter gradueringsforberedelse"
    loadClasses: ({ now }: { now: Date }) =>
      fetchMentoclubClasses("https://kalundborgkarate.mento.club", now, {
        federation: "skif",
      }),
  },
  {
    sourceId: "charlottenlund-shotokan-karate-klub",
    name: "Charlottenlund Shotokan Karate Klub",
    zip: "2820", // Kildeskovshallen
    type: "club",
    // JKS Shotokan, at the official Danish championships
    federation: ["jks", "dkarf"],
    websiteUrl: "https://cskk.dk/",
    calendars: [
      {
        calendarUrl: "https://cskk.mento.club/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://cskk.mento.club", loadParams),
      },
    ],
    classesUrl: "https://cskk.mento.club/traening/dojo-tider",
    // From the teams' trainings in its calendar
    loadClasses: ({ now }: { now: Date }) =>
      fetchMentoclubClasses("https://cskk.mento.club", now, {
        federation: "jks",
      }),
  },
  {
    sourceId: "halsnaes-karate-do",
    name: "Halsnæs Karate Do",
    zip: "3300",
    type: "club",
    federation: ["skif", "dkarf", "dif", "dgi"],
    calendars: [
      {
        calendarUrl: "https://halsnaeskaratedo.mento.club/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://halsnaeskaratedo.mento.club", loadParams),
      },
    ],
    classesUrl: "https://halsnaeskaratedo.mento.club/traeningstider-2023",
    // From the teams' trainings in its calendar. Frederiksværk CrossGym &
    // Kampsport: its fitness classes aren't karate
    loadClasses: ({ now }: { now: Date }) =>
      fetchMentoclubClasses("https://halsnaeskaratedo.mento.club", now, {
        federation: "skif",
      }).then((classes) =>
        classes.filter((c) => !/crossgym|funktionel/i.test(c.className)),
      ),
  },
  {
    sourceId: "holbaek-karate-do",
    name: "Holbæk Karate-Do",
    zip: "4300",
    type: "club",
    federation: ["skif", "dkarf", "dif"],
    calendars: [
      {
        calendarUrl: "https://www.holbaek-karate.dk/kalender/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://www.holbaek-karate.dk/kalender", loadParams),
      },
    ],
    classesUrl: "https://www.holbaek-karate.dk/traening-54/traeningstider-hkd",
    // From the teams' trainings in its calendar
    loadClasses: ({ now }: { now: Date }) =>
      fetchMentoclubClasses("https://www.holbaek-karate.dk", now, {
        federation: "skif",
      }),
  },
  {
    sourceId: "hoeng-karate-klub",
    name: "Høng Karate Klub",
    zip: "4270",
    type: "club",
    federation: ["gkif", "dkarf", "dif", "dgi", "dai"],
    classesUrl: "https://www.hongkarate.dk/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.hongkarate.dk/", now, { monGrades: false }),
  },
  {
    sourceId: "sedokan-karate-do-kai",
    name: "Sedokan Karate Do-Kai",
    zip: "7500",
    type: "club",
    federation: ["skif", "dkarf", "dif"],
    websiteUrl: "https://sedokan-karate.dk/",
    // Kids grade in kyu, by the adults' belts
    classesUrl: "https://sedokan-karate.dk/cms/teamoverviewplan.aspx",
    loadClasses: ({ now }: { now: Date }) =>
      fetchKlubmodulClasses("https://sedokan-karate.dk/cms/", now, {
        federation: "skif",
        monGrades: false,
      }),
    calendars: [
      {
        calendarUrl: "https://sedokan-karate.dk/cms/Activity.aspx",
        loadEvents: (loadParams: LoadParams) =>
          fetchKlubModul("https://sedokan-karate.dk/cms/", loadParams),
      },
    ],
  },
  {
    sourceId: "lystrup-shotokan-karate-do",
    name: "Lystrup Shotokan Karate-Do",
    zip: "8520",
    type: "club",
    federation: ["skif", "dkarf"],
    websiteUrl: "https://www.lystrup-shotokan.dk/",
    // A card per team: its name, ages and belts, then its days and times.
    // Kids grade in kyu, by the adults' belts
    classesUrl: "https://www.lystrup-shotokan.dk/hold/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.lystrup-shotokan.dk/hold/", now, {
        federation: "skif",
        monGrades: false,
        // "Minikarate 6-8 år", "Børnehold ... 9-14 år", "Voksenhold fra 15 år"
        ages: {
          mini: { min: 6, max: 8 },
          børn: { min: 9, max: 14 },
          voksne: { min: 15, max: null },
        },
      }),
    calendars: [facebookCalendar("https://www.facebook.com/lystrupkarate")],
  },
  {
    sourceId: "vejen-shotokan-karate-do-kai",
    name: "Vejen Shotokan Karate-Do Kai",
    zip: "6600",
    type: "club",
    federation: ["skif", "dkarf"],
    websiteUrl: "https://vejen-karate.dk/",
    // A table of its teams by weekday, named by their grades: "10-9 Kyu
    // (begyndere/gul)". Kids grade in kyu, by the adults' belts
    classesUrl: "https://vejen-karate.dk/klubben-2/klubben/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://vejen-karate.dk/klubben-2/klubben/", now, {
        federation: "skif",
        monGrades: false,
      }),
  },
  {
    sourceId: "aarhus-shotokan",
    name: "Aarhus Shotokan",
    zip: "8000",
    type: "club",
    federation: ["skif", "dkarf"],
    websiteUrl: "https://aarhus-shotokan.dk/",
    // Kids grade in kyu, by the adults' belts
    // Its Klubmodul moved to a subdomain of its own
    classesUrl: "https://medlem.aarhus-shotokan.dk/cms/teamoverviewplan.aspx",
    loadClasses: ({ now }: { now: Date }) =>
      fetchKlubmodulClasses("https://medlem.aarhus-shotokan.dk/cms/", now, {
        federation: "skif",
        monGrades: false,
      }),
    calendars: [
      facebookCalendar("https://www.facebook.com/aarhusshotokankarate"),
    ],
  },
  {
    sourceId: "taastrup-karate",
    name: "Taastrup Karate",
    zip: "2630",
    type: "club",
    federation: ["skif", "dkarf"],
    websiteUrl: "https://taastrup-karate.tik.dk/",
    // Teams named by their belts: "nybegyndere-gul", "orange-violet"
    classesUrl: "https://taastrup-karate.tik.dk/traeningstider/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://taastrup-karate.tik.dk/traeningstider/", now, {
        federation: "skif",
        // "Børn 5-8/10 år"
        ages: {
          børn: { min: 5, max: 10 },
        },
      }),
    calendars: [facebookCalendar("https://www.facebook.com/taastrupkarate")],
  },
  {
    sourceId: "glostrup-karate-klub-yujo-kai",
    name: "Glostrup Karate Klub, Yujo-Kai",
    zip: "2600",
    type: "club",
    federation: ["skif", "dkarf", "dif"],
    classesUrl:
      "https://www.glostrupkarateklub.dk/info-om-klubben/traeningstider",
    // From the teams' trainings in its calendar. Teams are named by their
    // belts: "Hvid og Orange", "Brun og sortbælter"
    loadClasses: ({ now }: { now: Date }) =>
      fetchMentoclubClasses("https://www.glostrupkarateklub.dk", now, {
        federation: "skif",
      }),
    calendars: [
      {
        calendarUrl: "https://www.glostrupkarateklub.dk/medlemsinfo/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://www.glostrupkarateklub.dk", loadParams),
      },
    ],
  },
  {
    sourceId: "saiko",
    name: "Saiko",
    zip: "5230",
    type: "club",
    skip: !process.env.VERCEL, // This shit too slow for development
    federation: ["skif", "dkarf"],
    calendars: [
      {
        calendarUrl: "https://saikoodense.dk/kalender/",
        loadEvents: () => fetchTribeEvents("https://saikoodense.dk"),
      },
      facebookCalendar("https://www.facebook.com/Saikoodense"),
    ],
    // calendarUrl: https://saikoodense.dk/staevnekalender/
    classesUrl: "https://saikoodense.dk/",
    // Each team has its own page, linked from a card on the front page that
    // gives its days, which Kampteknik's page leaves out. Classes a page
    // names are its team's: "Orangebælter (B3)" on Børnehold 8-14 år. Kids
    // grade in kyu, by the adults' belts
    loadClasses: async ({ now }: { now: Date }) => {
      const $ = await fetch$("https://saikoodense.dk/");
      const days = new Map<string, string>();
      for (const card of $(".elementor-cta").toArray()) {
        const href = $(card).find("a").attr("href");
        if (href && !days.has(href)) {
          days.set(href, $(card).find(".elementor-cta__description").text());
        }
      }
      // The team pages are fetched one at a time, because the site answers
      // "500 Internal Server Error" when it's asked for all of them at once
      const classes = [];
      for (const [href, day] of days) {
        const page$ = await fetch$(href);
        const team = page$("title")
          .text()
          .replace(/ - Saiko Odense$/, "");
        page$("body").prepend(page$("<p>").text(day));
        classes.push(
          ...renderClasses(page$("body"), now, {
            monGrades: false,
            federation: "skif",
            team,
          }),
        );
      }
      return classes;
    },
  },
  {
    sourceId: "gribskov-karate",
    name: "Gribskov Karate",
    zip: "3200",
    type: "club",
    federation: ["skif", "dkarf", "dif"],
    calendars: [
      {
        calendarUrl: "https://medlem.gribskovkarate.dk/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://medlem.gribskovkarate.dk", loadParams),
      },
    ],
    classesUrl: "https://www.gribskovkarate.dk/tr%C3%A6ning",
    // Some classes are named by belt colour: "Voksen (brun/sort bælter)"
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.gribskovkarate.dk/tr%C3%A6ning", now, {
        federation: "skif",
      }),
  },
  {
    sourceId: "musashi-shotokan-karate-do",
    name: "Musashi Shotokan Karate-do",
    zip: "2500",
    type: "club",
    federation: ["skif", "dkarf", "dif"],
    calendars: [
      {
        calendarUrl: "https://www.musashi.dk/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://www.musashi.dk", loadParams),
      },
    ],
    classesUrl: "https://www.musashi.dk/bliv-medlem/hold-beskrivelser",
    // The site's timetable is an image; its calendar has the teams' trainings
    loadClasses: ({ now }: { now: Date }) =>
      fetchMentoclubClasses("https://www.musashi.dk", now, {
        federation: "skif",
        // "Mini-karate (4–6 år)", "børn 7+, voksne og familier"
        ages: {
          mini: { min: 4, max: 6 },
          børn: { min: 7, max: null },
        },
      }),
  },
  {
    sourceId: "amager-karate-klub",
    name: "Amager Karate Klub",
    zip: "2770",
    type: "club",
    federation: ["gkif", "dkarf"],
    classesUrl: "https://www.amagerkarate.dk/memberportal/frontpage/page/10439",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses(
        "https://www.amagerkarate.dk/memberportal/frontpage/page/10439",
        now,
        {
          monGrades: false,
          // Its members are "Typisk 6 år og opefter"; the youth class is
          // "Unge, +14år"
          ages: {
            børn: { min: 6, max: 13 },
          },
        },
      ),
    // ForeningLet website without a calendar
  },
  {
    sourceId: "gladsaxe-karate-klub",
    name: "Gladsaxe Karate Klub",
    zip: "2860",
    type: "club",
    federation: ["dkarf", "dif"],
    classesUrl:
      "https://gladsaxekarateklub.dk/cms/TeamOverviewpreview.aspx#schematic",
    loadClasses: ({ now }: { now: Date }) =>
      fetchKlubmodulClasses("https://gladsaxekarateklub.dk/cms/", now),
    calendars: [
      {
        calendarUrl: "https://gladsaxekarateklub.dk/cms/Activity.aspx",
        loadEvents: (loadParams: LoadParams) =>
          fetchKlubModul("https://gladsaxekarateklub.dk/cms/", loadParams).then(
            (events) =>
              events
                .map((e) => ({
                  ...e,
                  title: e.title.replace("GKC", "Gladsaxe Karate Cup"),
                  location:
                    e.location ||
                    (e.title.includes("Kalundborg")
                      ? "Kalundborg Gymnasium og HF, J. Hagemann-Petersens Allé 4, 4400 Kalundborg"
                      : "") ||
                    null,
                }))
                .filter(
                  (e) =>
                    !e.title.includes("Weekendlejr") &&
                    !e.title.includes("Team GKK"),
                ),
          ),
      },
      facebookCalendar("https://www.facebook.com/gladsaxekarateklub"),
    ],
  },
  {
    sourceId: "taifu-karate-dojo",
    name: "Taifu Karate Dojo",
    zip: "3300",
    type: "club",
    calendars: [
      {
        calendarUrl:
          "https://www.taifu.dk/klub/taifu-karate-dojo/sider/kalender-overblik",
        loadEvents: (loadParams: LoadParams) =>
          fetchHoldsportEvents(
            "https://www.taifu.dk/klub/taifu-karate-dojo/sider/kalender-overblik",
            loadParams,
          ).then((events) => events.filter((e) => e.event_type !== 2)),
      },
    ],
    federation: ["dkarf"],
    classesUrl: "https://www.taifu.dk/klub/taifu-karate-dojo/sider/aktiviteter",
    loadClasses: ({ now }: { now: Date }) =>
      fetchHoldsportClasses(
        "https://www.taifu.dk/klub/taifu-karate-dojo/sider/kalender-overblik",
        now,
        {
          // Its teams: "Minikarate" for 4-6 år, children "fra 6 år" paying "for
          // børn under 15 år", adults "fra 15 år"
          ages: {
            mini: { min: 4, max: 6 },
            børn: { min: 6, max: 14 },
            voksne: { min: 15, max: null },
          },
        },
      ),
  },
  {
    sourceId: "set-online-karate",
    name: "SET Online Karate",
    type: "platform",
    federation: ["dkarf"], // wkf really
    calendars: [
      {
        calendarUrl:
          "https://www.sportdata.org/karate/set-online/calendar_main.php",
        loadEvents: () =>
          fetchIcsEvents(
            "https://www.google.com/calendar/ical/office@sportdata.org/public/basic.ics",
          ).then((events) =>
            events
              .filter((event) => event.location?.includes("DENMARK"))
              .map((e) => ({
                ...e,
                summary: e.summary?.replace(/, DENMARK$/, ""),
                url: e.description?.match(/https?:\/\/\S+/)?.[0] ?? undefined,
              })),
          ),
      },
    ],
  },
  {
    sourceId: "greve-karate",
    name: "Greve Karate",
    // Håndværkerbyen 45
    zip: "2670",
    type: "club",
    // On DKarF's list of member clubs for 2026
    federation: ["dkarf"],
    websiteUrl: "https://www.grevekarate.dk/",
    classesUrl: "https://www.grevekarate.dk/side.asp?ID=87160",
    // The site shows its splash page, of karate and fitness, until a visit to
    // its karate part (/?outro) gives a session. That page links the season's
    // programme: "Program 2027"
    loadClasses: async ({ now }: { now: Date }) => {
      const home = await fetch1("https://www.grevekarate.dk/?outro");
      const Cookie = home.headers
        .getSetCookie()
        .map((cookie) => cookie.split(";")[0])
        .join("; ");
      const $ = cheerio.load(await home.text());
      const programme =
        $("a")
          .toArray()
          .find((a) => /^program\s+\d{4}$/i.test($(a).text().trim()))?.attribs
          .href ?? "/side.asp?ID=87160";
      return renderClasses(
        await fetchText(
          new URL(programme, "https://www.grevekarate.dk/"),
          undefined,
          { headers: { Cookie } },
          (text) => /Træning:/.test(text),
        ),
        now,
        {
          // "Kids-holdene er for børn der går i børnehave (Fra Ca. 4 år) og
          // ca. frem til og med 0. klasse", "Aldersgruppen på børneholdene er
          // Ca. 7-11 år", "Åbent for nye unge fra Ca. 11 år", the youth
          // "Ca. 4-8. Klasse", "Voksenholdet" from 14
          ages: {
            kids: { min: 4, max: 6 },
            børn: { min: 7, max: 11 },
            ungdom: { min: 11, max: 14 },
            voksne: { min: 14, max: null },
          },
        },
      );
    },
    calendars: [facebookCalendar("https://www.facebook.com/grevekarate")],
  },
  {
    sourceId: "egedal-karate",
    name: "Egedal Karate",
    zip: "3660",
    type: "club",
    federation: ["gkif", "dkarf"],
    calendars: [
      {
        calendarUrl: "https://www.egedalkarate.dk/calendar.asp",
      },
    ],
    classesUrl: "https://www.egedalkarate.dk/side.asp?ID=34201",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.egedalkarate.dk/side.asp?ID=34201", now, {
        monGrades: false,
        // Its children's teams: "Børn 1 - 5+6år (minikarate)" to "Børn 4 -
        // 11-15år"
        ages: {
          børn: { min: 5, max: 15 },
        },
      }),
    // TODO: loadEvents: build KlubNet support  https://www.intra-kom.dk/klubnet/klubnetinfo.asp
  },
  {
    sourceId: "odder-shotokan-karate-do-kai",
    name: "Odder Shotokan Karate Do-kai",
    zip: "8300",
    type: "club",
    federation: ["hdki", "dkarf"],
    websiteUrl: "https://odder-karate.dk/",
    classesUrl: "https://odder-karate.dk/traening/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://odder-karate.dk/traening/", now),
  },
  {
    sourceId: "herning-karate-klub",
    name: "Herning Karate Klub",
    zip: "7400",
    type: "club",
    federation: ["dkarf"],
    websiteUrl: "https://www.herningkarateklub.dk/",
    calendars: [
      {
        calendarUrl: "https://www.herningkarateklub.dk/info/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://www.herningkarateklub.dk", loadParams),
      },
    ],
    // The teams and times in the front page's facts about the club
    classesUrl: "https://www.herningkarateklub.dk/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.herningkarateklub.dk/", now),
  },
  {
    sourceId: "esbjerg-karate-klub",
    name: "Esbjerg Karate Klub",
    zip: "6700",
    type: "club",
    federation: ["dkarf"],
    websiteUrl: "https://esbjergkarateklub.dk/",
    // The timetable is a picture
    classesUrl: "https://esbjergkarateklub.dk/timeplan/",
    calendars: [
      {
        // Its seminars' sign-ups; the site's other categories are fees and
        // the Kyusho and Systema groups it hosts
        calendarUrl:
          "https://esbjergkarateklub.nemtilmeld.dk/category/seminar/",
        loadEvents: () =>
          fetchNemtilmeldEvents(
            "https://esbjergkarateklub.nemtilmeld.dk/category/seminar/",
          ),
      },
    ],
  },
  {
    sourceId: "horsens-shotokan-karate",
    name: "Horsens Shotokan Karate",
    zip: "8700",
    type: "club",
    federation: ["skif", "dkarf"],
    websiteUrl: "https://horsens-shotokan.dk/",
    // The front page links the half-year's timetable, a PDF of a grid under
    // a new name each time: "Traeningsplan-1-2027-18.12.26.pdf"
    classesUrl: "https://horsens-shotokan.dk/",
  },
  {
    sourceId: "karatecenter-horsens",
    name: "KarateCenter Horsens",
    zip: "8700",
    type: "club",
    federation: ["skif", "dkarf"],
    websiteUrl: "https://karatecenterhorsens.dk/",
    // The timetable is a picture
    classesUrl: "https://karatecenterhorsens.dk/Holdplan",
  },
  {
    sourceId: "budo-sportskarate-holstebro",
    name: "Budo Sportskarate Holstebro",
    zip: "7500",
    type: "club",
    federation: ["dkarf"],
    websiteUrl: "https://budosportskarate.dk/",
    classesUrl: "https://budosportskarate.dk/cms/TeamOverviewplan.aspx",
    loadClasses: ({ now }: { now: Date }) =>
      fetchKlubmodulClasses("https://budosportskarate.dk/cms/", now),
    calendars: [
      {
        calendarUrl: "https://budosportskarate.dk/cms/Activity.aspx",
        loadEvents: (loadParams: LoadParams) =>
          fetchKlubModul("https://budosportskarate.dk/cms/", loadParams),
      },
    ],
  },
  {
    sourceId: "ronin-karate",
    name: "Ronin Karate",
    zip: "8230",
    type: "club",
    // Also on SKIF's list of clubs in Jylland
    federation: ["skif", "dkarf"],
    websiteUrl: "https://roninkarate.dk/",
    classesUrl: "https://roninkarate.dk/",
    // The times under "Hvornår træner vi?", and not the teams described
    // again under "Tilmeldning": "Karate 1.-3. klasse", "Karate 4 kl.+"
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://roninkarate.dk/", now).then((classes) =>
        classes.filter((c) => !/^karate\b/i.test(c.className)),
      ),
    calendars: [
      {
        calendarUrl:
          "https://calendar.google.com/calendar/embed?src=11f033baf093d4d64028e64a71db92d04bc400be63b8f925a9316e25029d28ac%40group.calendar.google.com",
        loadEvents: () =>
          fetchIcsEvents(
            "https://calendar.google.com/calendar/ical/11f033baf093d4d64028e64a71db92d04bc400be63b8f925a9316e25029d28ac%40group.calendar.google.com/public/basic.ics",
          ),
      },
    ],
  },
  {
    sourceId: "shuri-ryu-danmark",
    name: "Okinawan Shuri-ryu Danmark",
    type: "federation",
    federation: ["shuri-ryu"],
    websiteUrl: "https://www.shuri-ryu.dk/",
    calendars: [
      {
        calendarUrl: "https://www.shuri-ryu.dk/kalender/",
        loadEvents: () => fetchTribeEvents("https://www.shuri-ryu.dk"),
      },
    ],
  },
  {
    sourceId: "mons-karate-klub",
    name: "Møns Karate Klub",
    zip: "4780",
    type: "club",
    federation: ["shuri-ryu", "dkarf"],
    websiteUrl: "https://www.moenkarate.dk/",
    // Its teams, without their times
    classesUrl: "https://www.moenkarate.dk/holdoversigt/",
    calendars: [
      facebookCalendar(
        "https://www.facebook.com/profile.php?id=61565948291731",
      ),
    ],
  },
  {
    sourceId: "aarhus-shuri-ryu-karate",
    name: "Århus Shuri-ryu Karate",
    zip: "8000",
    type: "club",
    federation: ["shuri-ryu", "dkarf"],
    websiteUrl: "https://www.shurite.dk/",
    classesUrl: "https://www.shurite.dk/Traeningstider",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.shurite.dk/Traeningstider", now),
    calendars: [
      facebookCalendar("https://www.facebook.com/aarhusshuriryukarate"),
    ],
  },
  {
    sourceId: "esbjerg-shuri-ryu-karate",
    name: "Esbjerg Shuri-Ryu Karate",
    zip: "6700",
    type: "club",
    federation: ["shuri-ryu", "dkarf"],
    websiteUrl: "https://esbjerg-karate.dk/",
    classesUrl: "https://esbjerg-karate.dk/traeningstider/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://esbjerg-karate.dk/traeningstider/", now, {
        // "Børnehold – fra 6 år", until "typisk i 10-12 års alderen"
        ages: { børn: { min: 6, max: 12 } },
      }),
  },
  {
    sourceId: "goju-ryu-bujutsukan-danmark",
    name: "Goju-Ryu Bujutsukan Danmark",
    type: "federation",
    federation: ["bujutsukan"],
    websiteUrl: "https://bujutsukan.dk/",
  },
  {
    sourceId: "vestjydsk-karate-klub",
    name: "Vestjydsk Karate-klub",
    zip: "7500",
    type: "club",
    federation: ["bujutsukan", "dkarf"],
    websiteUrl: "https://bujutsukan.dk/holstebro/",
    classesUrl: "https://bujutsukan.dk/holstebro/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://bujutsukan.dk/holstebro/", now, {
        // "På voksenholdet skal man være fyldt 16 år"
        ages: { voksne: { min: 16, max: null } },
      }),
  },
  {
    sourceId: "vg-karate-vinderup",
    name: "VG Karate – Bujutsukan, Vinderup",
    zip: "7830",
    type: "club",
    federation: ["bujutsukan", "dkarf", "dgi"],
    websiteUrl: "https://bujutsukan.dk/vinderup/",
    classesUrl: "https://bujutsukan.dk/vinderup/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://bujutsukan.dk/vinderup/", now, {
        // "Dette hold henvender sig til unge fra 15 år samt voksne"
        ages: {
          junior: { min: 15, max: null },
          voksne: { min: 15, max: null },
        },
      }),
  },
  {
    sourceId: "kerteminde-karate-klub",
    name: "Kerteminde Karate-klub",
    zip: "5300",
    type: "club",
    federation: ["bujutsukan", "dgi", "dif"],
    websiteUrl: "https://bujutsukan.dk/kerteminde/",
    classesUrl: "https://bujutsukan.dk/kerteminde/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://bujutsukan.dk/kerteminde/", now),
  },
  {
    sourceId: "holstebro-karate-klub-shotokan",
    name: "Holstebro Karate Klub Shotokan",
    zip: "7500",
    type: "club",
    federation: ["skif", "dkarf"],
    websiteUrl: "https://www.hkks.dk/",
    calendars: [
      {
        calendarUrl: "https://www.hkks.dk/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://www.hkks.dk", loadParams),
      },
    ],
    // The teams and times in the front page's facts about the club
    classesUrl: "https://www.hkks.dk/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.hkks.dk/", now, {
        federation: "skif",
        // "Begynder børnehold (8-14 år)", "Voksenhold (fra 15 år)"
        ages: { børn: { min: 8, max: 14 }, voksne: { min: 15, max: null } },
      }),
  },
  {
    sourceId: "tokugawa-karate-aarhus",
    name: "Tokugawa Karate Aarhus",
    zip: "8240",
    type: "club",
    federation: ["skif", "dkarf"],
    websiteUrl: "https://www.tokugawa-karate.dk/",
    calendars: [
      {
        calendarUrl: "https://www.tokugawa-karate.dk/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://www.tokugawa-karate.dk", loadParams),
      },
    ],
    // The teams and times in the front page's facts about the club
    classesUrl: "https://www.tokugawa-karate.dk/klub-info/tid-og-sted",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.tokugawa-karate.dk/", now, {
        federation: "skif",
      }),
  },
  {
    sourceId: "shin-to-shotokan-karate-do",
    name: "Shin-to Shotokan Karate-do",
    zip: "2300",
    type: "club",
    federation: ["skif", "dkarf"],
    websiteUrl: "https://shinto.dk/",
    classesUrl: "https://shinto.dk/teams",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://shinto.dk/teams", now, { federation: "skif" }),
  },
  {
    sourceId: "nyborg-shotokan",
    name: "Nyborg Shotokan",
    // It trains in Ørbæk Midtpunkt
    zip: "5853",
    type: "club",
    federation: ["skif", "dkarf"],
    websiteUrl: "https://nyborgshotokan.dk/",
    classesUrl: "https://nyborgshotokan.dk/133223293/133223295",
    // One team, its times given with the hall
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://nyborgshotokan.dk/133223293/133223295", now, {
        federation: "skif",
        unnamed: "Karate",
      }),
  },
  {
    sourceId: "frederikshavn-budo-klub",
    name: "Frederikshavn Budo Klub",
    zip: "9900",
    type: "club",
    federation: ["skif"],
    websiteUrl: "https://frederikshavnbudoklub.dk/",
    classesUrl: "https://frederikshavnbudoklub.dk/karate.html",
    // The adults' times on the karate page, and the children's, "Nye" and
    // "Øvede", on a page of their own: "Børnehold, fra 7 til 13 år"
    loadClasses: ({ now }: { now: Date }) =>
      Promise.all([
        fetchClasses("https://frederikshavnbudoklub.dk/karate.html", now, {
          federation: "skif",
        }),
        fetchClasses(
          "https://frederikshavnbudoklub.dk/b%25c3%25b8rnehold.html",
          now,
          {
            federation: "skif",
            team: "Børnehold",
            ages: { børn: { min: 7, max: 13 } },
          },
        ),
      ]).then((pages) => pages.flat()),
  },
  {
    sourceId: "rodding-shotokan-karate-do-kai",
    name: "Rødding Shotokan Karate-do Kai",
    zip: "6630",
    type: "club",
    federation: ["skif", "dkarf"],
    websiteUrl: "https://roedding-karate.dk/",
    // Its "Træning" page, with a class for each grade; "Information nye"
    // gives only the first
    classesUrl: "https://roedding-karate.dk/kontakt/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://roedding-karate.dk/kontakt/", now, {
        federation: "skif",
      }),
    calendars: [
      facebookCalendar("https://www.facebook.com/RoddingShotokanKarateDoKai"),
    ],
  },
  {
    sourceId: "tistrup-karate-klub",
    name: "Tistrup Karate Klub",
    zip: "6862",
    type: "club",
    federation: ["skif"],
    websiteUrl: "https://thgu.dk/",
    classesUrl: "https://thgu.dk/sport-og-fritid/#karate",
    // The sports association's page has every sport; karate is its own
    // section
    loadClasses: ({ now }: { now: Date }) =>
      fetch$("https://thgu.dk/sport-og-fritid/").then(($) =>
        renderClasses($("#karate"), now),
      ),
  },
  {
    sourceId: "zanshin-karate-do",
    name: "Zanshin Karate Do",
    zip: "2300",
    type: "club",
    federation: ["skif"],
    websiteUrl: "https://zanshin-amager.dk/",
    classesUrl: "https://motivu.dk/klubber/19854",
  },
  {
    sourceId: "shin-go-ryu",
    name: "Shin Go Ryu Karate",
    type: "federation",
    federation: ["shingoryu"],
    websiteUrl: "https://shingoryu.dk/",
    calendars: [
      {
        calendarUrl: "https://shingoryu.dk/kalender.htm",
        loadEvents: () =>
          fetchDatedListEvents("https://shingoryu.dk/kalender.htm"),
      },
    ],
  },
  {
    sourceId: "naestved-karate-klub",
    name: "Næstved Karateklub Shingoryu",
    zip: "4700",
    type: "club",
    federation: ["shingoryu", "dkarf"],
    websiteUrl: "https://shingoryu.dk/Naestved/Naestved.htm",
    classesUrl: "https://shingoryu.dk/Naestved/Naestved.htm",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://shingoryu.dk/Naestved/Naestved.htm", now),
  },
  {
    sourceId: "nakskov-karate-skole",
    name: "Nakskov Karate Skole - Shingoryu",
    zip: "4900",
    type: "club",
    federation: ["shingoryu", "dkarf"],
    websiteUrl: "https://shingoryu.dk/Nakskov/Nakskov.htm",
    classesUrl: "https://shingoryu.dk/Nakskov/Traeningstider.htm",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://shingoryu.dk/Nakskov/Traeningstider.htm", now),
  },
  {
    sourceId: "shin-go-ryu-karate-helsingor",
    name: "Shin Go Ryu Karate Helsingør",
    zip: "3000",
    type: "club",
    federation: ["shingoryu"],
    websiteUrl: "https://karatehelsingor.dk/",
    classesUrl: "https://karatehelsingor.dk/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://karatehelsingor.dk/", now),
  },
  {
    sourceId: "shin-go-ryu-karate-horsholm",
    name: "Shin-Go-Ryu Karate Hørsholm",
    zip: "2960",
    type: "club",
    federation: ["shingoryu"],
    websiteUrl: "https://www.sgrkarate.dk/",
    // The front page's list pairs each time with the next team's name
    classesUrl: "https://www.sgrkarate.dk/traeningstider",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.sgrkarate.dk/traeningstider", now),
  },
  {
    sourceId: "ekikin-karate-do",
    name: "Ekikin Karate Do",
    zip: "2650",
    type: "club",
    federation: ["dkarf"],
    websiteUrl: "https://ekikin.dk/",
    calendars: [
      {
        calendarUrl: "https://ekikinkarate.mento.club/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://ekikinkarate.mento.club", loadParams),
      },
    ],
    // The teams and times in the front page's facts about the club
    classesUrl: "https://ekikinkarate.mento.club/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://ekikinkarate.mento.club/", now),
  },
  {
    sourceId: "kaizen-karate-do",
    name: "Kaizen Karate Do",
    zip: "6051",
    type: "club",
    federation: ["dkarf"],
    websiteUrl: "https://www.kaizenkarate.dk/",
    calendars: [
      {
        calendarUrl: "https://www.kaizenkarate.dk/calendar",
        loadEvents: (loadParams: LoadParams) =>
          fetchMentoclub("https://www.kaizenkarate.dk", loadParams),
      },
    ],
    // The teams and times in the front page's facts about the club
    classesUrl: "https://www.kaizenkarate.dk/hold/traeningsplan",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.kaizenkarate.dk/", now),
  },
  {
    sourceId: "asia-sport-center",
    name: "Asia Sport Center",
    zip: "6000",
    type: "club",
    federation: ["dkarf"],
    websiteUrl: "https://asiasportcenter.dk/",
    classesUrl: "https://asiasportcenter.dk/karate/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://asiasportcenter.dk/karate/", now),
  },
  {
    sourceId: "brondby-karate-klub",
    name: "Brøndby Karate Klub",
    zip: "2660",
    type: "club",
    federation: ["dkarf"],
    websiteUrl: "https://brondbykarate.dk/",
    classesUrl: "https://brondbykarate.dk/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://brondbykarate.dk/", now),
  },
  {
    sourceId: "taarnby-karate-klub",
    name: "Tårnby Karate Klub",
    zip: "2770",
    type: "club",
    federation: ["dkarf"],
    websiteUrl: "https://www.taarnbykarateklub.dk/",
    classesUrl: "https://www.taarnbykarateklub.dk/tr%C3%A6ningstider",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.taarnbykarateklub.dk/tr%C3%A6ningstider", now),
  },
  {
    sourceId: "kami-karate-academy",
    name: "Kami Karate Academy",
    zip: "2400",
    type: "club",
    federation: ["dkarf"],
    websiteUrl: "https://kamikarateacademy.dk/",
    // Its table gives days and times, not teams
    classesUrl: "https://www.kamikarateacademy.dk/traeningstider/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.kamikarateacademy.dk/traeningstider/", now, {
        className: "Træning",
      }),
    calendars: [
      {
        // My Calendar's feed of the calendar
        calendarUrl: "https://www.kamikarateacademy.dk/kalender/",
        loadEvents: () =>
          fetchIcsEvents(
            "https://www.kamikarateacademy.dk/feed/my-calendar-ics/",
          ),
      },
    ],
  },
  {
    sourceId: "kofukan-karate-ballerup",
    name: "Kofukan Karate Ballerup",
    zip: "2750",
    type: "club",
    federation: ["dkarf"],
    websiteUrl: "https://kofukan.dk/",
    classesUrl: "https://kofukan.dk/hold_tider/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://kofukan.dk/hold_tider/", now),
    calendars: [
      {
        calendarUrl: "https://kofukan.dk/events/",
        loadEvents: () => fetchIcsEvents("https://kofukan.dk/?mec-ical-feed=1"),
      },
    ],
  },
  {
    sourceId: "ringsted-karate-klub",
    name: "Ringsted Karate Klub",
    zip: "4100",
    type: "club",
    // On DKarF's list of member clubs for 2026
    federation: ["skif", "dkarf"],
    // Its site answered with a server error in December 2026
    websiteUrl: "https://ringsted-karate.dk/",
  },
  {
    sourceId: "haslev-karate-skole",
    name: "Haslev Karate Skole",
    zip: "4690",
    type: "club",
    federation: ["dkarf"],
    websiteUrl: "https://haslevkarateskole.dk/",
    classesUrl: "https://haslevkarateskole.dk/cms/TeamOverviewAlt.aspx",
    loadClasses: ({ now }: { now: Date }) =>
      fetchKlubmodulClasses("https://haslevkarateskole.dk/cms/", now),
    calendars: [
      {
        calendarUrl: "https://haslevkarateskole.dk/cms/Activity.aspx",
        loadEvents: (loadParams: LoadParams) =>
          fetchKlubModul("https://haslevkarateskole.dk/cms/", loadParams),
      },
    ],
  },
  {
    sourceId: "sydkystens-karate-klub",
    name: "Sydkystens Karate Klub",
    zip: "2670",
    type: "club",
    federation: ["dkarf"],
    websiteUrl: "https://sydkystenskarateklub.dk/",
    classesUrl: "https://sydkystenskarateklub.dk/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://sydkystenskarateklub.dk/", now),
  },
  {
    sourceId: "seiki-karate-do-kai",
    name: "Seiki Karate Do-Kai",
    zip: "4295",
    type: "club",
    federation: ["dkarf"],
    websiteUrl: "https://seiki-karate.dk/",
    classesUrl: "https://seiki-karate.dk/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://seiki-karate.dk/", now),
  },
  {
    sourceId: "nippon-kenpo-karate-aarhus",
    name: "Nippon Kenpo Karate Aarhus",
    zip: "8210",
    type: "club",
    federation: ["dkarf"],
    websiteUrl: "https://nipponkenpokarate.dk/",
    classesUrl: "https://nipponkenpokarate.dk/#schedule",
    // Its times are only in its site's script: each day's sessions, with a
    // time and a key into the texts of each language. The Danish texts are
    // the ones whose "monday" is "Mandag". Written out as a page, a heading
    // for each day and a line for each session, for the parser to read
    loadClasses: async ({ now }: { now: Date }) => {
      const page = await fetchText("https://nipponkenpokarate.dk/");
      const scriptPath = /src="(\/assets\/index-[\w-]+\.js)"/.exec(page)?.[1];
      if (!scriptPath) throw new Error("Nippon Kenpo Karate: no script");
      const script = await fetchText(
        new URL(scriptPath, "https://nipponkenpokarate.dk/"),
      );
      const texts = new Map(
        Array.from(
          (
            /schedule:\{([^{}]*monday:"Mandag"[^{}]*)\}/.exec(script)?.[1] ?? ""
          ).matchAll(/(\w+):"([^"]*)"/g),
          ([, key, text]) => [key, text],
        ),
      );
      const days = Array.from(
        script.matchAll(/day:\w+\.(\w+),sessions:\[([^\]]*)\]/g),
        ([, day, sessions]) =>
          [
            `<h3>${texts.get(day)}</h3>`,
            ...Array.from(
              sessions.matchAll(/time:"([^"]+)",label:\w+\.(\w+)/g),
              ([, time, label]) => `<p>${time} ${texts.get(label)}</p>`,
            ),
          ].join(""),
      );
      return renderClasses(days.join(""), now);
    },
  },
  {
    sourceId: "hinnerup-karate",
    name: "Hinnerup Karate",
    zip: "8382",
    type: "club",
    federation: ["dkarf"],
    websiteUrl: "https://hinnerup-karate.dk/",
    // The site frames this Wix page
    classesUrl: "https://hvt380.wixsite.com/my-site-1/tr%C3%A6ningstider",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses(
        "https://hvt380.wixsite.com/my-site-1/tr%C3%A6ningstider",
        now,
      ),
  },
  {
    sourceId: "aalborg-karate-skole",
    name: "Aalborg Karate Skole",
    zip: "9000",
    type: "club",
    federation: ["dkarf"],
    websiteUrl: "https://www.aalborgkarateskole.com/",
    classesUrl: "https://www.aalborgkarateskole.com/traeningstider",
  },
  {
    sourceId: "herfolge-karate-klub",
    name: "Herfølge Karate Klub",
    zip: "4681", // Holmebækskolen
    type: "club",
    // Okinawa Goju-ryu, on DKarF's list of member clubs for 2026. Its own
    // domain, herfoelge-karate.dk, is gone, so Køge Kommune's page of it
    federation: ["dkarf"],
    websiteUrl:
      "https://fritidsliv.koege.dk/side.asp?debtorinfoid=106&mergeid=1&side=3&wkid=koege",
  },
  {
    sourceId: "lillebaelt-kampsport",
    name: "Lillebælt Kampsport",
    zip: "7000", // Bøgeskovhallen, Bøgeskovvej 37 C
    type: "club",
    // Karate beside aikido, jiu-jitsu and judo. Its teams and calendar are on
    // Conventus, which we keep off, so linked only
    federation: ["dkarf"],
    websiteUrl: "https://lksport.dk/om/karate.html",
    classesUrl: "https://lksport.dk/hold.html",
  },
  {
    sourceId: "nordsjaellands-karate-akademi",
    name: "Nordsjællands Karate Akademi",
    zip: "3480", // Endrupvej 32, Fredensborg
    type: "club",
    // Shotokan, as Karate Nord with Helsingborg's club
    federation: ["dkarf"],
    websiteUrl: "https://www.karatenord.dk/",
    classesUrl: "https://www.karatenord.dk/549/karate-traeningen",
    // The week's days are headed columns in one section of the page, each
    // time with its team under it: "Mandag" > "18:30 til 19:30" > "Voksne"
    loadClasses: async ({ now }: { now: Date }) => {
      const $ = await fetch$("https://www.karatenord.dk/549/karate-traeningen");
      return renderClasses(
        $(".is-container").filter((_, container) =>
          $(container)
            .find("h4")
            .toArray()
            .some((heading) => /^mandag$/i.test($(heading).text().trim())),
        ),
        now,
      );
    },
  },
  {
    sourceId: "tenshinkan-karate-do-osted",
    // Bushido Karate Shotokan Osted until April 2025, by CVR. Its site,
    // ostedkarate.dk, no longer answers
    name: "Tenshinkan Karate-Do Osted",
    zip: "4320", // Osted Skole's hall
    type: "club",
    federation: ["dkarf"],
  },
] as const;
