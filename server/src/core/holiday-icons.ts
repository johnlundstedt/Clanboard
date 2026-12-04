// Keyword → Lucide icon name for holidays, used when the admin doesn't pick an
// icon manually. Mirrors the client-side suggestion map in
// client/src/components/HolidayIcons.jsx; keep the two lists in sync. Order
// matters: earlier rules win.
const RULES: Array<[RegExp, string]> = [
  [/\b(christmas|xmas|yule)\b/, "tree-pine"],
  [/\b(halloween|spooky|ghost)\b/, "ghost"],
  [/\b(easter)\b/, "egg"],
  [/\b(thanksgiving|harvest)\b/, "utensils"],
  [/\b(new year'?s? eve|lunar new year|chinese new year)\b/, "sparkles"],
  [/\b(new year'?s?|hogmanay)\b/, "party-popper"],
  [/\b(valentine'?s?|anniversary|wedding)\b/, "heart"],
  [/\b(birthday|bday)\b/, "cake"],
  [/\b(independence day|fourth of july|4th of july|flag day|memorial day|veterans day|labor day)\b/, "flag"],
  [/\b(saint patrick|st\.? patrick'?s? day)\b/, "clover"],
  [/\b(hanukkah|chanukah)\b/, "flame"],
  [/\b(diwali|festival of lights)\b/, "sparkles"],
  [/\b(eid|ramadan)\b/, "moon-star"],
  [/\b(winter)\b/, "snowflake"],
  [/\b(autumn|fall)\b/, "leaf"],
  [/\b(spring)\b/, "egg"],
  [/\b(summer)\b/, "sun"],
  [/\b(carnival|mardi gras|festival|fete|party|celebration)\b/, "party-popper"],
];

export const DEFAULT_HOLIDAY_ICON = "party-popper";

export function autoAssignHolidayIcon(name: string | null | undefined): string {
  if (!name) return DEFAULT_HOLIDAY_ICON;
  const lower = name.toLowerCase();
  for (const [regex, iconName] of RULES) {
    if (regex.test(lower)) return iconName;
  }
  return DEFAULT_HOLIDAY_ICON;
}
