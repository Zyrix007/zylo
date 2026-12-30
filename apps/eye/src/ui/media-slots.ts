/**
 * Local-only portrait & optional scene-background media store for `apps/eye/`.
 * Keeps all images strictly on-device (data URLs in memory + guarded localStorage).
 * Zero network uploads, zero bundled external photos.
 */

export interface EyeMediaState {
  playerPortrait: string | null;
  playerName: string;
  characterPortrait: string | null;
  characterName: string;
  sceneBackgroundByWorld: Record<string, string>;
}

const STORAGE_KEY = 'zylo.eye.media.v5';

const memState: EyeMediaState = {
  playerPortrait: null,
  playerName: 'Player',
  characterPortrait: null,
  characterName: 'Station Observer',
  sceneBackgroundByWorld: {},
};

let hydrated = false;

function hydrate(): void {
  if (hydrated) return;
  hydrated = true;
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<EyeMediaState>;
    if (typeof parsed.playerPortrait === 'string' || parsed.playerPortrait === null) {
      memState.playerPortrait = parsed.playerPortrait ?? null;
    }
    if (typeof parsed.playerName === 'string' && parsed.playerName.trim()) {
      memState.playerName = parsed.playerName.trim();
    }
    if (typeof parsed.characterPortrait === 'string' || parsed.characterPortrait === null) {
      memState.characterPortrait = parsed.characterPortrait ?? null;
    }
    if (typeof parsed.characterName === 'string' && parsed.characterName.trim()) {
      memState.characterName = parsed.characterName.trim();
    }
    if (parsed.sceneBackgroundByWorld && typeof parsed.sceneBackgroundByWorld === 'object') {
      memState.sceneBackgroundByWorld = { ...parsed.sceneBackgroundByWorld };
    }
  } catch {
    // Ignore storage quota or SSR/private-mode restrictions.
  }
}

function persist(): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(memState));
  } catch {
    // Keep in-memory state if quota is exceeded.
  }
}

export function getMediaState(): EyeMediaState {
  hydrate();
  return memState;
}

export function setPlayerPortrait(dataUrl: string | null): void {
  hydrate();
  memState.playerPortrait = dataUrl;
  persist();
}

export function setCharacterPortrait(dataUrl: string | null): void {
  hydrate();
  memState.characterPortrait = dataUrl;
  persist();
}

export function setMediaNames(playerName?: string, characterName?: string): void {
  hydrate();
  if (playerName?.trim()) memState.playerName = playerName.trim();
  if (characterName?.trim()) memState.characterName = characterName.trim();
  persist();
}

export function setSceneBackground(worldId: string, dataUrl: string | null): void {
  hydrate();
  if (!dataUrl) delete memState.sceneBackgroundByWorld[worldId];
  else memState.sceneBackgroundByWorld[worldId] = dataUrl;
  persist();
}

export function getSceneBackground(worldId: string): string | null {
  hydrate();
  return memState.sceneBackgroundByWorld[worldId] ?? null;
}

/**
 * Opens a local image file picker and returns a compact resized data URL (<= maxDim).
 */
export function pickLocalImageDataUrl(maxDim = 512, quality = 0.8): Promise<string | null> {
  return new Promise((resolve) => {
    if (typeof globalThis.document === 'undefined') {
      resolve(null);
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const rawUrl = typeof reader.result === 'string' ? reader.result : null;
        if (!rawUrl || typeof Image === 'undefined') {
          resolve(rawUrl);
          return;
        }
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const w = Math.max(1, Math.round((img.width || 1) * scale));
          const h = Math.max(1, Math.round((img.height || 1) * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(rawUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          try {
            resolve(canvas.toDataURL('image/jpeg', quality));
          } catch {
            resolve(rawUrl);
          }
        };
        img.onerror = () => resolve(rawUrl);
        img.src = rawUrl;
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
    input.click();
  });
}
