// The active character editor lives in uottawa-ui.js; this module keeps the guest's look and name in one place.
const DEFAULT_LOOK = "mh2a1f199a1a1f";
const LOOK_PATTERN = /^[mf][ht][0-9a-f]{12}$/;
const listeners = new Set<() => void>();

function stored(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}
function cleanName(value: string) {
  return value
    .replace(/[\p{C}<>&"]/gu, "")
    .trim()
    .slice(0, 24);
}

let look = stored("triton.look") ?? stored("uottawa.look") ?? DEFAULT_LOOK;
if (!LOOK_PATTERN.test(look)) look = DEFAULT_LOOK;
let name = cleanName(stored("triton.name") ?? stored("uottawa.name") ?? "");

export const character = {
  get look() {
    return look;
  },
  get name() {
    return name;
  },
  setLook(value: string) {
    if (!LOOK_PATTERN.test(value) || value === look) return;
    look = value;
    save("triton.look", value);
    for (const listener of listeners) listener();
  },
  setName(value: string) {
    name = cleanName(value);
    save("triton.name", name);
  },
  onChange(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
