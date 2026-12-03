let profile: string | undefined;

export function withPreferenceProfile(url: string) {
  if (!profile) {
    const key = "drivee.preference-profile";
    profile = crypto.randomUUID();
    try {
      const saved = localStorage.getItem(key);
      if (saved && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(saved)) {
        profile = saved;
      } else {
        localStorage.setItem(key, profile);
      }
    } catch { /* The current page can use its in-memory profile. */ }
  }
  const endpoint = new URL(url, window.location.origin);
  endpoint.searchParams.set("preference_profile", profile);
  return endpoint.toString();
}
