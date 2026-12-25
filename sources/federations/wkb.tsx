import type { LoadParams } from "../sourceTypes";
import {
  facebookCalendar,
  fetchClasses,
  fetchIcsEvents,
  fetchKlubModul,
  fetchKlubmodulClasses,
  fetchYearListEvents,
} from "../sourceUtils";

export const wkbSources = [
  {
    sourceId: "bs-karate",
    name: "BS Karate",
    zip: "2400",
    federation: ["wkb"],
    type: "club",
    calendars: [
      {
        calendarUrl: "https://bskarate.dk/events/",
        loadEvents: ({ cotemporality }: LoadParams) =>
          fetchIcsEvents(
            `https://www.bskarate.dk/events/liste/?ical=1${cotemporality === "past" ? "&eventDisplay=past" : ""}`,
          ).then((events) =>
            events.map((e) => ({
              ...e,
              summary: e.summary.replace("Stævne i Helsingør", "Bushido Cup"),
            })),
          ),
      },
    ],
    classesUrl: "https://www.bskarate.dk/tider-og-priser/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://www.bskarate.dk/tider-og-priser/", now),
  },
  {
    sourceId: "world-kyokushin-budokai-denmark",
    name: "World Kyokushin Budokai Denmark",
    type: "federation",
    federation: ["wkb"],
    calendars: [
      {
        calendarUrl: "https://kyokushin.org/begivenheder/",
        loadEvents: () =>
          fetchYearListEvents("https://kyokushin.org/begivenheder/"),
      },
    ],
  },
  {
    sourceId: "odense-kyokushin-karate",
    name: "Odense Kyokushin Karate",
    zip: "5200",
    type: "club",
    federation: ["wkb"],
    classesUrl: "https://odensekarate.dk/traeningstider/",
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://odensekarate.dk/traeningstider/", now),
  },
  {
    sourceId: "roskilde-karate-og-selvforsvar",
    name: "Roskilde Karate og Selvforsvar",
    zip: "4000",
    type: "club",
    federation: ["wkb"],
    classesUrl: "https://rkos2020.wixsite.com/website/hold",
    // Friday's extra training is only in odd weeks, which a weekly class
    // can't express
    // TODO: handle odd classes generally
    loadClasses: ({ now }: { now: Date }) =>
      fetchClasses("https://rkos2020.wixsite.com/website/hold", now).then(
        (classes) => classes.filter((c) => c.weekday !== "FR"),
      ),
  },
  {
    sourceId: "niva-budoklub",
    name: "Nivå Budoklub",
    zip: "2990",
    type: "club",
    federation: ["wkb", "dgi"],
    calendars: [
      {
        calendarUrl: "https://nbudo.klub-modul.dk/cms/Activity.aspx",
        loadEvents: (loadParams: LoadParams) =>
          fetchKlubModul("https://nbudo.klub-modul.dk/cms/", loadParams),
      },
    ],
    classesUrl: "https://nbudo.klub-modul.dk/cms/teamoverviewplan.aspx",
    // A budo club: the other teams are jiu-jitsu and fitness
    loadClasses: ({ now }: { now: Date }) =>
      fetchKlubmodulClasses("https://nbudo.klub-modul.dk/cms/", now).then(
        (classes) => classes.filter((c) => /karate/i.test(c.className)),
      ),
  },
  {
    sourceId: "aalborg-kyokushin-karate",
    name: "Aalborg Kyokushin Karate",
    zip: "9000",
    type: "club",
    federation: ["wkb"],
    websiteUrl: "https://www.facebook.com/AalborgmixedKarate/",
    classesUrl:
      "https://www.facebook.com/AalborgmixedKarate/posts/pfbid02Twh2ARbcxFWPFm4jjAXvExk6ae51gcaJ1zu6G9KVUTXXWwiirVHDtAPdvvsU3JKvl",
    calendars: [
      facebookCalendar("https://www.facebook.com/AalborgmixedKarate"),
    ],
  },
] as const;
