import { TaskIcon } from "./IconPicker.jsx";

// Client-side mirror of the server's holiday icon suggestion rules
// (server/src/core/holiday-icons.ts). Used to preview the auto-assigned icon in
// the admin form; the server is still the source of truth for what is stored.
const RULES = [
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

export function autoAssignHolidayIcon(name) {
  if (!name) return DEFAULT_HOLIDAY_ICON;
  const lower = name.toLowerCase();
  for (const [regex, iconName] of RULES) {
    if (regex.test(lower)) return iconName;
  }
  return DEFAULT_HOLIDAY_ICON;
}

// Renders the stored icon, or the suggested one when the holiday is on auto.
export function HolidayIcon({ name, icon, size = 18 }) {
  return <TaskIcon name={icon || autoAssignHolidayIcon(name)} size={size} />;
}
