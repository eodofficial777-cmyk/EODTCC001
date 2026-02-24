// lib/client-cache.ts

const GAME_DATA_KEY = 'unified_game_data';
const GAME_DATA_TIME_KEY = 'unified_game_data_time';
const DEFAULT_TTL = 1000 * 60 * 60; // 1 hour

export interface CachedGameData {
  items: any[];
  titles: any[];
  taskTypes: any[];
  craftRecipes: any[];
  skills: any[];
}

/**
 * 從 localStorage 讀取統一的遊戲資料快取
 * @returns 快取的資料，如果過期或不存在則回傳 null
 */
export function getCachedGameData(ttl: number = DEFAULT_TTL): CachedGameData | null {
  try {
    const time = localStorage.getItem(GAME_DATA_TIME_KEY);
    const data = localStorage.getItem(GAME_DATA_KEY);
    if (data && time && (Date.now() - parseInt(time)) < ttl) {
      return JSON.parse(data);
    }
  } catch (e) {
    console.warn('Failed to read game data cache', e);
  }
  return null;
}

/**
 * 將遊戲資料寫入統一的 localStorage 快取
 */
export function setCachedGameData(data: CachedGameData): void {
  try {
    localStorage.setItem(GAME_DATA_KEY, JSON.stringify(data));
    localStorage.setItem(GAME_DATA_TIME_KEY, Date.now().toString());
  } catch (e) {
    console.warn('Failed to write game data cache', e);
  }
}

/**
 * 清除遊戲資料快取（可在管理員更新後呼叫）
 */
export function clearGameDataCache(): void {
  try {
    localStorage.removeItem(GAME_DATA_KEY);
    localStorage.removeItem(GAME_DATA_TIME_KEY);
  } catch (e) {
    // ignore
  }
}

export function migrateOldCacheKeys(): void {
  try {
    // 清除舊的分散快取
    const oldKeys = [
      'game_metadata_cache', 'game_metadata_time',
      'game_data_cache', 'game_data_time', 
      'crafting_data_cache', 'crafting_data_time',
      'dashboard_game_data', 'dashboard_game_data_time',
    ];
    oldKeys.forEach(key => localStorage.removeItem(key));
  } catch (e) { /* ignore */ }
}
