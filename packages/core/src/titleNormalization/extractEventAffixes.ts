import { filmProgrammes } from "./filmProgrammes";

const programmePatterns = filmProgrammes.map(({ label, suffix }) => {
  const literal = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    suffix ? `\\s+[-–—]\\s*(${literal})$` : `^(${literal})\\s*:\\s*(?=\\S)`,
    "i",
  );
});

export const extractEventAffixes = (
  title: string,
): { base: string; extracted: string[] } => {
  const extracted: string[] = [];
  let base = title;

  const prefixPatterns = [
    ...programmePatterns,
    /^(Sommerkino(?: (?:19|20)\d{2})?|Studio Ghibli|(?:[A-Z]{2,5}-)?Klassiker)\s*:\s*(?=\S)/i,
    /^\((Throwback Thursday|ani-mittwoch)\)\s+(?=\S)/i,
    /^\s*(CineMathek|CineClassic|CineSneak|Senioren Kino|Kino für Senioren|Seniorenkino|Premieren Abend|VHS-Filmclub|Leuchtturmveranstaltung|Strickkino|SHORTS|Doku|LN|Open Air|Open-Air|OpenAir)\b\s*[:-]?\s*/i,
    /^\s*(Frühstück)\s*[:-]\s*/i,
    /^\s*(CineSpecial|FILMKUNST|V&K)\s*:\s*/i,
    /^\s*(MET(?:\s+Opera)?(?:\s+\d{4}(?:[/-]\d{2})?|\s+\d{2}\/\d{2})?|RBO(?:\s+Live)?(?:\s+\d{4}(?:[/-]\d{2})?|\s+\d{2}\/\d{2})?|The Metropolitan Opera(?:\s+\d{4}(?:[/-]\d{2})?)?|Royal Ballet & Opera(?:\s+\d{4}(?:[/-]\d{2})?)?)\b\s*[:-]?\s*/i,
    /^\s*(Giuseppe Verdi|Giacomo Puccini|Camille Saint-Saëns|Wolfgang Amadeus Mozart|Richard Wagner|Verdi|Puccini|Mozart)\s*:\s*/i,
  ];

  const suffixPatterns = [
    /\s+\((FK|(?:FFF|PFF)\d{2})\)$/i,
    /\s+(Stummfilmkonzert mit [\p{L} &.'-]+|with live orchestra)$/iu,
    /\s+[-–—]\s*(English|Englisch)$/i,
    /\s+\((mit (?:Kurzfilm|Vorfilm) ["„“«][^"“”»()]+["“”»])\)$/i,
    /\s+[-–—:]\s*(Final Cut)$/i,
    /\s*[:–—-]?\s*(Das Kinoerlebnis|Early Fan Preview|Vorpremiere|\d+(?:st|nd|rd|th)\s+Anniversary|Jubiläum\s+\d+\s+Jahre)\s*$/i,
    /\s*,?\s*(D,\s*ab\s*\d+)\s*$/i,
    /\s*[:-]?\s*(CinePride\s*-\s*Dein PinkMonday|CinePride|PinkMonday|Kino Café|Montagsfilm|BoC|Best of Cinema|KoKi|CineSpecial|K\+K|CineMoments|Seniorenkino|Mein erster Kinobesuch|Mitmachkino|Mitmachparty|Happy Family|zum Kinofest|Kinofest)\s*$/i,
    /\s*[:-]?\s*(Open Air Kino|Open Air|Open-Air|OpenAir)\s*$/i,
    /\s*[:-]?\s*(Ein\s+Eberhofer[\s-]+Krimi|Eberhofer[\s-]+Krimi|Eberhofer)\s*$/i,
    /\s*[:-]?\s*(Everything Must Go(?:\s+(?:Edition|Version|Cut))?)\s*$/i,
    /\s*[:-]?\s*(70\s*-?\s*mm(?:\s+fassung)?|35\s*-?\s*mm(?:\s+fassung)?)\s*$/i,
    /\s*[:-]?\s*\b(ukr\.?|arab\.?|vietnam\.?|türk\.?|span\.?|engl\.?)\s*$/i,
    /\s*[:-]?\s*(CineStricken(?:\s+in\s+[a-zäöüß]+)?)\s*$/i,
  ];

  let changed = true;
  while (changed) {
    changed = false;
    for (const regex of prefixPatterns) {
      const match = base.match(regex);
      if (match?.[1]) {
        extracted.push(match[1]);
        base = base.replace(regex, "");
        changed = true;
      }
    }
    for (const regex of suffixPatterns) {
      const match = base.match(regex);
      if (match?.[1]) {
        extracted.push(match[1]);
        base = base.replace(regex, "");
        changed = true;
      }
    }
  }

  return { base, extracted };
};
