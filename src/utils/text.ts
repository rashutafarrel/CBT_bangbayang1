const ARABIC_CHARACTERS = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/u;

export function containsArabic(text: string): boolean {
  return ARABIC_CHARACTERS.test(text);
}

// Keep legacy records readable when UTF-8 text was previously saved with the
// wrong character encoding.
export function repairMojibake(text: string): string {
  const bullet = String.fromCodePoint(0x2022);
  const emDash = String.fromCodePoint(0x2014);
  const enDash = String.fromCodePoint(0x2013);
  return text
    .replace(/(?:Ã|Â|â)[^A-Za-z0-9\s-]*(?=\s+\d{4}[-/])/g, bullet)
    .replace(/â€”/g, emDash)
    .replace(/â€“/g, enDash)
    .replace(/Â·/g, String.fromCodePoint(0x00b7))
    .replace(/Ã—/g, 'x');
}
