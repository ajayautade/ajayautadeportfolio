/** "Don't count my visits": kept in this browser's local storage, never sent anywhere. */
const KEY = "analytics-off";
/** Umami's own switch, read by its script when it is in use. */
const UMAMI_KEY = "umami.disabled";
const CHANGED = "analytics-choice";

export function isOptedOut(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    // Storage can be blocked. Without a saved choice, visits count as usual.
    return false;
  }
}

/** Returns false when the browser would not save the choice. */
export function setOptedOut(off: boolean): boolean {
  try {
    for (const key of [KEY, UMAMI_KEY]) {
      if (off) localStorage.setItem(key, "1");
      else localStorage.removeItem(key);
    }
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(CHANGED));
  return true;
}

export function onChoiceChange(callback: () => void) {
  window.addEventListener(CHANGED, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(CHANGED, callback);
    window.removeEventListener("storage", callback);
  };
}

/** False for people who opted out and for browsers driven by a script, such as the layout check. */
export const countsVisit = (): boolean => !navigator.webdriver && !isOptedOut();
