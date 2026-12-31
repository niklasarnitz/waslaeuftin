// Italian cinemas mark original versions as "V.O.", "V. O. SOTT. ITA", "(Vos)",
// "Lingua Originale" or "Original Language". "VO" and "VOS" without dots are
// also words, so they need brackets, a dash or a subtitle note around them.
const ORIGINAL_VERSION =
  /(?<![\p{L}\p{N}.])(?:V\.\s?O(?:\.\s?S)?(?![\p{L}'])\.?|(?<=\(\s*|[-–—|]\s*)VOS?(?=\s*(?:\)|$))|VO(?=\s+(?:sub|sott))|original (?:language|version)|(?:lingua|versione) originale)(?:\s*(?:sott(?:otitoli)?|sub)(?!\p{L})\.?(?:\s*(?:in\s+)?ita(?:liano)?(?!\p{L})\.?)?)?/giu;

export const unifyOriginalVersion = (title: string): string =>
  title
    .replace(ORIGINAL_VERSION, " Original Version ")
    .replace(/^(\s*Original Version)\s*[-–—:|]\s*/, "$1 ")
    .replace(/\s*[-–—|]\s*(?=Original Version)/g, " ");
