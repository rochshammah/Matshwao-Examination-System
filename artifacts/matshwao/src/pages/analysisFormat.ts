/** Formatting helpers shared by the analysis pages. Blank/pending values are shown as a dash, never as 0. */
export const dash = "—";

export function pct(value: number | null | undefined, digits = 1): string {
  return value === null || value === undefined ? dash : `${value.toFixed(digits)}%`;
}

export function num(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined) return dash;
  return Number.isInteger(value) ? String(value) : value.toFixed(digits);
}

/** A percentage with the number of students it is based on, e.g. "42.9% (3/7)". */
export function band(stat: { count: number; percent: number | null }, assessed: number): string {
  return stat.percent === null ? dash : `${stat.percent.toFixed(1)}% (${stat.count}/${assessed})`;
}

export function signed(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined) return dash;
  const rounded = value.toFixed(digits);
  return value > 0 ? `+${rounded}` : rounded;
}

export const LEVEL_LABEL: Record<string, string> = {
  school: "Whole school", department: "Department", standard: "Standard", class: "Class",
};

export const scopeKey = (scope: { level: string; id: string | null }) => `${scope.level}:${scope.id ?? ""}`;
export function parseScopeKey(key: string): { level: "class" | "standard" | "department" | "school"; id: string | null } {
  const [level, id] = key.split(":");
  return { level: level as "class" | "standard" | "department" | "school", id: id ? id : null };
}
