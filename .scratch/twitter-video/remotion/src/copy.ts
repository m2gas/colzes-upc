export type Lang = "en" | "ca";

export interface Copy {
  hook: { count: number; sep: string; countLabel: string; line2: string; question: string };
  reveal: { head: string; sub: string };
  prompt: {
    head: string;
    sub: string;
    agent: string;
    text: string;
    rows: { tool: string; detail: string }[];
    done: string;
  };
  exam: { head4: string; sub4: string; head5: string; sub5: string };
  privacy: { head: string; sub: string; cols: { title: string; body: string }[] };
  end: { head: string; openSource: string; disclaimer: string };
}

export const COPY: Record<Lang, Copy> = {
  en: {
    hook: {
      count: 40904,
      sep: ",",
      countLabel: "past UPC Exams.",
      line2: "22 Schools. 3,459 Subjects.",
      question: "Still digging through PDFs by hand?",
    },
    reveal: { head: "Meet Colzes.", sub: "A local MCP server for UPCommons past Exams." },
    prompt: {
      head: "Ask in plain language.",
      sub: "Your agent finds real Finals and reads them locally.",
      agent: "Your agent",
      text: "Build me a Final Practice Exam for Termotècnia (ETSEIB) from the last 5 years.",
      rows: [
        { tool: "prepare_practice_exam", detail: "TERMOTÈCNIA · 240171 · ETSEIB" },
        { tool: "Filters real Final Exams", detail: "2022–2026 · 5 Finals" },
        { tool: "Reads & cleans locally", detail: "Opens Practice Exam…" },
      ],
      done: "done",
    },
    exam: {
      head4: "Opens straight in your browser.",
      sub4: "KaTeX math, live timer, UPCommons citations, A4 print-ready.",
      head5: "Worked solutions stream in live",
      sub5: "while you study. Saved permanently for offline review.",
    },
    privacy: {
      head: "Private by design.",
      sub: "Everything stays on your machine.",
      cols: [
        { title: "100% Local", body: "Exams stay on your computer. No remote server." },
        { title: "Zero Passwords", body: "Sign in on UPC's own page. 30-min token only." },
        { title: "No API Key", body: "Runs on Node 22 + SQLite with your own agent." },
      ],
    },
    end: {
      head: "Study smarter. Hit the books.",
      openSource: "Open Source",
      disclaimer: "Unofficial student project · Not affiliated with UPC · MIT License",
    },
  },
  ca: {
    hook: {
      count: 40904,
      sep: ".",
      countLabel: "exàmens reals de la UPC.",
      line2: "22 escoles. 3.459 assignatures.",
      question: "Encara buscant PDFs un per un?",
    },
    reveal: { head: "Et presento Colzes.", sub: "Un servidor MCP local per als exàmens d'UPCommons." },
    prompt: {
      head: "Demana-ho en llenguatge natural.",
      sub: "El teu agent troba els finals i els llegeix en local.",
      agent: "El teu agent",
      text: "Fes-me un examen de pràctica final de Termotècnia (ETSEIB) amb els últims 5 anys.",
      rows: [
        { tool: "prepare_practice_exam", detail: "TERMOTÈCNIA · 240171 · ETSEIB" },
        { tool: "Filtra exàmens Final reals", detail: "2022–2026 · 5 finals" },
        { tool: "Els llegeix en local", detail: "Crea l'examen de pràctica…" },
      ],
      done: "fet",
    },
    exam: {
      head4: "S'obre directe al navegador.",
      sub4: "Fórmules KaTeX, temporitzador, cites d'UPCommons i llest per imprimir en A4.",
      head5: "Les solucions arriben en directe",
      sub5: "mentre practiques. Es guarden al fitxer per repassar offline.",
    },
    privacy: {
      head: "Privat de sèrie.",
      sub: "Tot corre al teu ordinador.",
      cols: [
        { title: "100% local", body: "Els exàmens no surten mai del teu ordinador." },
        { title: "Sense contrasenyes", body: "Entres a la pàgina oficial de la UPC; només guarda un token de 30 min." },
        { title: "Sense API key", body: "Node 22 + SQLite. Funciona amb el teu propi agent." },
      ],
    },
    end: {
      head: "Toca fer colzes.",
      openSource: "Codi obert",
      disclaimer: "Projecte d'estudiants no oficial · Sense vinculació amb la UPC · Llicència MIT",
    },
  },
};
