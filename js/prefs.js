const PREFS_KEY = 'gtaAura.prefs.v1';
const LEGACY_MOBILE_KEY = 'gtaAura.mobileControls.v1';
const PREFS_VERSION = 1;

let _prefs = null;
let _saveTimer = null;
const _SAVE_DEBOUNCE_MS = 150;

function _defaultPrefs() {
  return {
    v: PREFS_VERSION,
    graphics: 'medium',
    sfx: true,
    renderDistance: 320,
    sensitivity: 1.0,
    mobileControls: null,
    thirdPerson: false,
    username: 'PLAYER'
  };
}

function _read() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.v !== PREFS_VERSION) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function _write(prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch (_) {
    // Private mode / quota exceeded: silently ignore.
  }
}

export function loadPrefs() {
  if (_prefs) return _prefs;
  const stored = _read();
  if (stored) {
    _prefs = stored;
  } else {
    // Migrate legacy mobile controls key.
    let mobileControls = null;
    try {
      const raw = localStorage.getItem(LEGACY_MOBILE_KEY);
      if (raw !== null) mobileControls = raw === '1';
    } catch (_) {}
    _prefs = _defaultPrefs();
    if (mobileControls !== null) _prefs.mobileControls = mobileControls;
  }
  return _prefs;
}

export function getPrefs() {
  return _prefs || loadPrefs();
}

export function savePrefs(prefs) {
  _prefs = { ...(_prefs || loadPrefs()), ...prefs };
  if (_saveTimer) clearTimeout(_saveTimer);
  _saveTimer = setTimeout(() => {
    _saveTimer = null;
    _write(_prefs);
  }, _SAVE_DEBOUNCE_MS);
}

export function savePrefsNow(prefs) {
  if (_saveTimer) {
    clearTimeout(_saveTimer);
    _saveTimer = null;
  }
  _prefs = { ...(_prefs || loadPrefs()), ...prefs };
  _write(_prefs);
}
