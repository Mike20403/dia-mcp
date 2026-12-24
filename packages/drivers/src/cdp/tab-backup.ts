import type { TabHandle } from "../interface.js";

export interface TabBackupEntry {
  id: string;
  url: string;
  title: string;
  profile: string;
  isPinned: boolean;
  isFavorite: boolean;
}

/**
 * Per-profile tab snapshot & diff utility used around graceful relaunches so
 * lost non-pinned tabs are restored strictly inside their original profile.
 */
export class AppleScriptTabBackup {
  snapshot(tabs: readonly TabHandle[]): TabBackupEntry[] {
    return tabs.map((tab) => ({
      id: tab.id,
      url: tab.url,
      title: tab.title,
      profile: tab.profile,
      isPinned: tab.isPinned,
      isFavorite: tab.isFavorite,
    }));
  }

  computeMissingToRestore(
    snapshot: readonly TabBackupEntry[],
    currentTabs: readonly TabHandle[],
  ): TabBackupEntry[] {
    const seenIdsByProfile = new Map<string, Set<string>>();
    const seenUrlsByProfile = new Map<string, Set<string>>();

    const getProfileSets = (profile: string): { ids: Set<string>; urls: Set<string> } => {
      let ids = seenIdsByProfile.get(profile);
      if (!ids) {
        ids = new Set<string>();
        seenIdsByProfile.set(profile, ids);
      }
      let urls = seenUrlsByProfile.get(profile);
      if (!urls) {
        urls = new Set<string>();
        seenUrlsByProfile.set(profile, urls);
      }
      return { ids, urls };
    };

    for (const tab of currentTabs) {
      const sets = getProfileSets(tab.profile);
      sets.ids.add(tab.id);
      if (tab.url.length > 0) {
        sets.urls.add(tab.url);
      }
    }

    const missing: TabBackupEntry[] = [];
    for (const entry of snapshot) {
      if (entry.isPinned) {
        continue;
      }

      const sets = getProfileSets(entry.profile);
      if (sets.ids.has(entry.id)) {
        continue;
      }
      if (entry.url.length > 0 && sets.urls.has(entry.url)) {
        continue;
      }

      sets.ids.add(entry.id);
      if (entry.url.length > 0) {
        sets.urls.add(entry.url);
      }
      missing.push({ ...entry });
    }

    return missing;
  }
}
