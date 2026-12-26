(function (global) {
  'use strict';

  const THEME_KEYS = ['leyeco_theme', 'theme'];
  const CURRENT_USER_KEY = 'leyeco_current_user';
  const CHANGE_REQUESTS_KEY = 'leyeco_sig_change_requests_v1';
  const USERS_SIG_KEY = 'leyeco_users_signatures';
  const AVATARS_STORAGE_KEY = 'leyeco_avatars_v1';
  const BUTTON_SOUND_KEY = 'leyeco_button_sound_v1';
  const BGM_PREFS_KEY = 'leyeco_bgm_prefs_v1';
  const SESSION_SIG_VERIFIED_KEY = 'leyeco_sig_verified_session';
  const SESSION_SIG_GATE_PENDING_KEY = 'leyeco_sig_gate_pending';
  const SESSION_LOGIN_ID_KEY = 'leyeco_login_session_id';

  let sharedAudioCtx = null;
  let sigGateActiveThisLoad = false;
  let sessionUserCache = null;
  let inMemoryAvatarMap = {};

  function isButtonSoundEnabled() {
    try {
      return localStorage.getItem(BUTTON_SOUND_KEY) !== 'off';
    } catch (e) {
      return true;
    }
  }

  function setButtonSoundEnabled(enabled) {
    try {
      localStorage.setItem(BUTTON_SOUND_KEY, enabled ? 'on' : 'off');
    } catch (e) {
      // ignore storage errors
    }
  }

  let audioCtxPrimed = false;

  function primeAudioContextSilentBuffer(ctx) {
    if (!ctx || audioCtxPrimed) return;
    try {
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
      audioCtxPrimed = true;
    } catch (e) {
      // ignore iOS WebKit silent buffer errors
    }
  }

  function getSharedAudioContext() {
    const AudioCtx = global.AudioContext || global.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended' || sharedAudioCtx.state === 'interrupted') {
      sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  }

  function playButtonClickSound() {
    if (!isButtonSoundEnabled()) return;
    try {
      const ctx = getSharedAudioContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(640, now);
      osc.frequency.exponentialRampToValueAtTime(320, now + 0.045);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.055);
    } catch (e) {
      // ignore audio errors
    }
  }

  function playNotifBellRingSound(mode = 'tap') {
    if (!isButtonSoundEnabled()) return;
    try {
      const ctx = getSharedAudioContext();
      if (!ctx) return;
      const now = ctx.currentTime;

      const strikeBell = (startTime, baseFreq, decaySec, levelScale = 1) => {
        const partials = [
          { ratio: 1, amp: 0.11 * levelScale, decay: decaySec },
          { ratio: 2.0, amp: 0.048 * levelScale, decay: decaySec * 0.72 },
          { ratio: 2.756, amp: 0.026 * levelScale, decay: decaySec * 0.48 },
        ];

        partials.forEach((p) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(baseFreq * p.ratio, startTime);

          gain.gain.setValueAtTime(0.0001, startTime);
          gain.gain.linearRampToValueAtTime(p.amp, startTime + 0.005);
          gain.gain.exponentialRampToValueAtTime(0.0001, startTime + p.decay);

          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(startTime);
          osc.stop(startTime + p.decay + 0.02);
        });
      };

      if (mode === 'alert') {
        // Classic bright double bell ring for newly arriving notifications
        strikeBell(now, 1318.5, 0.42, 1.0);
        strikeBell(now + 0.16, 1567.98, 0.56, 1.05);
      } else {
        // Crisp single metallic bell chime when clicking/tapping the bell icon
        strikeBell(now, 1396.91, 0.44, 0.92);
      }
    } catch (e) {
      // ignore audio errors
    }
  }

  let notifBellRingTimer = null;
  let lastAutoBellAlertAt = 0;

  function triggerNotifBellEffect(mode = 'tap') {
    const now = Date.now();
    if (mode === 'alert') {
      if (now - lastAutoBellAlertAt < 4000) return;
      lastAutoBellAlertAt = now;
    }
    const bellBtn = document.getElementById('notifBellBtn');
    if (bellBtn) {
      bellBtn.classList.remove('ringing', 'ringing-alert');
      void bellBtn.offsetWidth;
      bellBtn.classList.add('ringing');
      if (mode === 'alert') {
        bellBtn.classList.add('ringing-alert');
      }
      if (notifBellRingTimer) clearTimeout(notifBellRingTimer);
      notifBellRingTimer = setTimeout(() => {
        bellBtn.classList.remove('ringing', 'ringing-alert');
        notifBellRingTimer = null;
      }, mode === 'alert' ? 950 : 720);
    }
    playNotifBellRingSound(mode);
  }

  if (!global.__leyecoButtonSoundBound) {
    global.__leyecoButtonSoundBound = true;
    // Unlock shared AudioContext smoothly on first user gesture for iOS Safari & Android autoplay rules
    const unlockAudio = () => {
      try {
        const ctx = getSharedAudioContext();
        if (ctx) {
          if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
            ctx.resume().catch(() => {});
          }
          primeAudioContextSilentBuffer(ctx);
        }
        if (bgmState?.audioEl && bgmState.prefs?.enabled && !bgmState.isPlaying) {
          bgmState.audioEl.play().catch(() => {});
        }
      } catch (e) {
        // ignore
      }
    };
    ['touchstart', 'touchend', 'pointerdown', 'keydown'].forEach((evtName) => {
      document.addEventListener(evtName, unlockAudio, { once: true, passive: true });
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && sharedAudioCtx && (sharedAudioCtx.state === 'suspended' || sharedAudioCtx.state === 'interrupted')) {
        sharedAudioCtx.resume().catch(() => {});
      }
    });
    document.addEventListener(
      'click',
      (e) => {
        const btn = e.target.closest(
          'button, [role="button"], .menu-option-card, .icon-btn, .primary-3d-btn, .ghost-3d-btn, .danger-3d-btn, .notif-bell-btn, .popover-action-btn, .settings-icon-btn'
        );
        if (!btn || btn.disabled) return;
        if (btn.id === 'toggleButtonSoundBtn') return;
        if (btn.id === 'notifBellBtn' || btn.classList.contains('notif-bell-btn')) return;
        playButtonClickSound();
      },
      true
    );
  }

  /* --------------------------------------------------------------------------
   * Background Music Engine (Upbeat Built-in Grooves + Custom Music Files)
   * Supports IndexedDB-persisted user audio uploads (.mp3/.wav/.m4a/.ogg)
   * plus lively drum/bass/melody Web Audio synth for Normal Day & Christmas
   * ----------------------------------------------------------------------- */
  const BGM_IDB_NAME = 'leyeco_bgm_library_v1';
  const BGM_IDB_STORE = 'tracks';

  const BGM_NOTE_FREQ = {
    C2: 65.41,
    D2: 73.42,
    Eb2: 77.78,
    E2: 82.41,
    F2: 87.31,
    Fs2: 92.5,
    G2: 98.0,
    Gs2: 103.83,
    A2: 110.0,
    Bb2: 116.54,
    B2: 123.47,
    C3: 130.81,
    Cs3: 138.59,
    D3: 146.83,
    Eb3: 155.56,
    E3: 164.81,
    F3: 174.61,
    Fs3: 185.0,
    G3: 196.0,
    Gs3: 207.65,
    A3: 220.0,
    Bb3: 233.08,
    B3: 246.94,
    C4: 261.63,
    Cs4: 277.18,
    D4: 293.66,
    Eb4: 311.13,
    E4: 329.63,
    F4: 349.23,
    Fs4: 369.99,
    G4: 392.0,
    Gs4: 415.3,
    A4: 440.0,
    Bb4: 466.16,
    B4: 493.88,
    C5: 523.25,
    Cs5: 554.37,
    D5: 587.33,
    Eb5: 622.25,
    E5: 659.25,
    F5: 698.46,
    Fs5: 739.99,
    G5: 783.99,
    Gs5: 830.61,
    A5: 880.0,
    Bb5: 932.33,
    B5: 987.77,
    C6: 1046.5,
    D6: 1174.66,
  };

  function makeStepSet(arr) {
    return new Set(arr);
  }

  function makeEvery(length, step, offset = 0) {
    const out = [];
    for (let i = offset; i < length; i += step) out.push(i);
    return new Set(out);
  }

  // 5 Distinct Normal Day Built-in Tracks + 5 Distinct Christmas / Holiday Built-in Tracks
  const BGM_BUILTIN_CATALOG = {
    normal: [
      { id: 'builtin_normal', category: 'normal', name: 'Upbeat Pop Groove', isBuiltin: true },
      { id: 'builtin_normal_2', category: 'normal', name: 'Sunny Morning Funk', isBuiltin: true },
      { id: 'builtin_normal_3', category: 'normal', name: 'Office Lo-Fi Chill', isBuiltin: true },
      { id: 'builtin_normal_4', category: 'normal', name: 'Tropical Workday Vibe', isBuiltin: true },
      { id: 'builtin_normal_5', category: 'normal', name: 'Energetic Synth Drive', isBuiltin: true },
    ],
    christmas: [
      { id: 'builtin_christmas', category: 'christmas', name: 'Jingle Bells Pop', isBuiltin: true },
      { id: 'builtin_christmas_2', category: 'christmas', name: 'We Wish You a Merry Christmas', isBuiltin: true },
      { id: 'builtin_christmas_3', category: 'christmas', name: 'Deck the Halls Groove', isBuiltin: true },
      { id: 'builtin_christmas_4', category: 'christmas', name: 'Joy to the World Festive', isBuiltin: true },
      { id: 'builtin_christmas_5', category: 'christmas', name: 'Winter Wonderland Bells', isBuiltin: true },
    ],
  };

  const BGM_BUILTIN_PATTERNS = {
    // --- NORMAL DAY 1: Upbeat Pop Groove (118 BPM, C Major) ---
    builtin_normal: {
      stepSec: 60 / 118 / 4,
      length: 64,
      cyclesPerSong: 3,
      timbre: 'pop',
      useSleigh: false,
      kicks: makeStepSet([0, 6, 8, 14, 16, 22, 24, 30, 32, 38, 40, 46, 48, 54, 56, 60]),
      snares: makeStepSet([4, 12, 20, 28, 36, 44, 52, 60]),
      hats: makeEvery(64, 2),
      bass: {
        0: 'C2', 3: 'C3', 6: 'C2', 8: 'G2', 11: 'C3', 14: 'G2',
        16: 'A2', 19: 'A2', 22: 'E2', 24: 'A2', 27: 'E3', 30: 'G2',
        32: 'F2', 35: 'F3', 38: 'F2', 40: 'C3', 43: 'F3', 46: 'C3',
        48: 'G2', 51: 'G3', 54: 'G2', 56: 'D3', 59: 'G3', 62: 'B2',
      },
      chords: {
        0: ['C4', 'E4', 'G4', 'B4'], 6: ['C4', 'E4', 'G4'], 10: ['C4', 'E4', 'G4', 'D5'],
        16: ['A3', 'C4', 'E4', 'G4'], 22: ['A3', 'C4', 'E4'], 26: ['A3', 'C4', 'E4', 'B4'],
        32: ['F3', 'A3', 'C4', 'E4'], 38: ['F3', 'A3', 'C4'], 42: ['F3', 'A3', 'C4', 'G4'],
        48: ['G3', 'B3', 'D4', 'F4'], 54: ['G3', 'B3', 'D4'], 58: ['G3', 'B3', 'D4', 'A4'],
      },
      melody: {
        0: { n: 'E5', d: 2 }, 2: { n: 'G5', d: 2 }, 4: { n: 'A5', d: 3 },
        8: { n: 'G5', d: 2 }, 10: { n: 'E5', d: 2 }, 12: { n: 'D5', d: 3 },
        16: { n: 'C5', d: 2 }, 18: { n: 'E5', d: 2 }, 20: { n: 'G5', d: 3 },
        24: { n: 'E5', d: 2 }, 26: { n: 'D5', d: 2 }, 28: { n: 'C5', d: 3 },
        32: { n: 'A5', d: 2 }, 34: { n: 'G5', d: 2 }, 36: { n: 'E5', d: 3 },
        40: { n: 'F5', d: 2 }, 42: { n: 'G5', d: 2 }, 44: { n: 'A5', d: 3 },
        48: { n: 'B5', d: 2 }, 50: { n: 'A5', d: 2 }, 52: { n: 'G5', d: 2 },
        54: { n: 'E5', d: 2 }, 56: { n: 'D5', d: 2 }, 58: { n: 'E5', d: 2 }, 60: { n: 'G5', d: 3 },
      },
    },

    // --- NORMAL DAY 2: Sunny Morning Funk (114 BPM, F Major) ---
    builtin_normal_2: {
      stepSec: 60 / 114 / 4,
      length: 64,
      cyclesPerSong: 3,
      timbre: 'funk',
      useSleigh: false,
      kicks: makeStepSet([0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60]),
      snares: makeStepSet([4, 12, 20, 28, 36, 44, 52, 58, 60]),
      hats: makeEvery(64, 2, 1),
      bass: {
        0: 'F2', 2: 'F3', 6: 'A2', 8: 'C3', 10: 'D3', 14: 'C3',
        16: 'D2', 18: 'D3', 22: 'F2', 24: 'A2', 26: 'C3', 30: 'A2',
        32: 'Bb2', 34: 'Bb2', 38: 'D3', 40: 'F3', 42: 'D3', 46: 'C3',
        48: 'C2', 50: 'C3', 54: 'E2', 56: 'G2', 58: 'Bb2', 62: 'C3',
      },
      chords: {
        2: ['F3', 'A3', 'C4', 'E4'], 6: ['F3', 'A3', 'C4'], 12: ['F3', 'A3', 'C4'],
        18: ['D3', 'F3', 'A3', 'C4'], 22: ['D3', 'F3', 'A3'], 28: ['D3', 'F3', 'A3'],
        34: ['Bb3', 'D4', 'F4'], 38: ['Bb3', 'D4', 'F4'], 44: ['Bb3', 'D4', 'F4'],
        50: ['C4', 'E4', 'G4', 'Bb4'], 54: ['C4', 'E4', 'G4'], 60: ['C4', 'E4', 'G4'],
      },
      melody: {
        0: { n: 'A5', d: 2 }, 2: { n: 'G5', d: 2 }, 4: { n: 'F5', d: 2 }, 6: { n: 'A5', d: 2 },
        10: { n: 'C6', d: 3 }, 14: { n: 'A5', d: 2 },
        16: { n: 'F5', d: 2 }, 18: { n: 'G5', d: 2 }, 20: { n: 'A5', d: 3 }, 24: { n: 'F5', d: 2 },
        28: { n: 'D5', d: 3 },
        32: { n: 'Bb5', d: 2 }, 34: { n: 'A5', d: 2 }, 36: { n: 'G5', d: 2 }, 38: { n: 'F5', d: 2 },
        40: { n: 'D5', d: 2 }, 42: { n: 'F5', d: 2 }, 44: { n: 'G5', d: 3 },
        48: { n: 'A5', d: 2 }, 50: { n: 'G5', d: 2 }, 52: { n: 'E5', d: 2 }, 54: { n: 'G5', d: 2 },
        56: { n: 'C6', d: 3 }, 60: { n: 'A5', d: 3 },
      },
    },

    // --- NORMAL DAY 3: Office Lo-Fi Chill (92 BPM, G Major) ---
    builtin_normal_3: {
      stepSec: 60 / 92 / 4,
      length: 64,
      cyclesPerSong: 2,
      timbre: 'lofi',
      useSleigh: false,
      kicks: makeStepSet([0, 7, 10, 16, 23, 26, 32, 39, 42, 48, 55, 58]),
      snares: makeStepSet([4, 12, 20, 28, 36, 44, 52, 60]),
      hats: makeEvery(64, 4, 2),
      bass: {
        0: 'G2', 8: 'B2', 16: 'E2', 24: 'G2',
        32: 'C2', 40: 'E2', 48: 'D2', 56: 'Fs2',
      },
      chords: {
        0: ['G3', 'B3', 'D4', 'Fs4'], 10: ['G3', 'B3', 'D4', 'Fs4'],
        16: ['E3', 'G3', 'B3', 'D4'], 26: ['E3', 'G3', 'B3', 'D4'],
        32: ['C3', 'E3', 'G3', 'B3'], 42: ['C3', 'E3', 'G3', 'B3'],
        48: ['D3', 'Fs3', 'A3', 'C4'], 58: ['D3', 'Fs3', 'A3', 'C4'],
      },
      melody: {
        0: { n: 'B4', d: 3 }, 4: { n: 'D5', d: 3 }, 8: { n: 'Fs5', d: 4 }, 12: { n: 'E5', d: 3 },
        16: { n: 'D5', d: 4 }, 22: { n: 'B4', d: 3 }, 26: { n: 'A4', d: 4 },
        32: { n: 'E5', d: 3 }, 36: { n: 'G5', d: 3 }, 40: { n: 'Fs5', d: 4 }, 44: { n: 'E5', d: 3 },
        48: { n: 'D5', d: 4 }, 54: { n: 'A4', d: 3 }, 58: { n: 'B4', d: 4 },
      },
    },

    // --- NORMAL DAY 4: Tropical Workday Vibe (108 BPM, D Major) ---
    builtin_normal_4: {
      stepSec: 60 / 108 / 4,
      length: 64,
      cyclesPerSong: 3,
      timbre: 'tropical',
      useSleigh: false,
      kicks: makeStepSet([0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60]),
      snares: makeStepSet([4, 12, 20, 28, 36, 44, 52, 60]),
      hats: makeStepSet([2, 6, 10, 14, 18, 22, 26, 30, 34, 38, 42, 46, 50, 54, 58, 62]),
      bass: {
        0: 'D2', 6: 'D3', 10: 'A2', 16: 'B2', 22: 'B2', 26: 'Fs2',
        32: 'G2', 38: 'G3', 42: 'D3', 48: 'A2', 54: 'A2', 58: 'E2',
      },
      chords: {
        0: ['D4', 'Fs4', 'A4'], 6: ['D4', 'Fs4', 'A4'], 12: ['D4', 'Fs4', 'A4'],
        16: ['B3', 'D4', 'Fs4'], 22: ['B3', 'D4', 'Fs4'], 28: ['B3', 'D4', 'Fs4'],
        32: ['G3', 'B3', 'D4'], 38: ['G3', 'B3', 'D4'], 44: ['G3', 'B3', 'D4'],
        48: ['A3', 'Cs4', 'E4'], 54: ['A3', 'Cs4', 'E4'], 60: ['A3', 'Cs4', 'E4'],
      },
      melody: {
        0: { n: 'Fs5', d: 2 }, 3: { n: 'A5', d: 2 }, 6: { n: 'D6', d: 2 }, 10: { n: 'A5', d: 2 }, 13: { n: 'Fs5', d: 2 },
        16: { n: 'D5', d: 2 }, 19: { n: 'Fs5', d: 2 }, 22: { n: 'B5', d: 3 }, 26: { n: 'A5', d: 2 }, 29: { n: 'Fs5', d: 2 },
        32: { n: 'G5', d: 2 }, 35: { n: 'B5', d: 2 }, 38: { n: 'D6', d: 2 }, 42: { n: 'B5', d: 2 }, 45: { n: 'G5', d: 2 },
        48: { n: 'A5', d: 2 }, 51: { n: 'Cs5', d: 2 }, 54: { n: 'E5', d: 2 }, 57: { n: 'G5', d: 2 }, 60: { n: 'A5', d: 3 },
      },
    },

    // --- NORMAL DAY 5: Energetic Synth Drive (124 BPM, A Minor -> C Major) ---
    builtin_normal_5: {
      stepSec: 60 / 124 / 4,
      length: 64,
      cyclesPerSong: 3,
      timbre: 'synth',
      useSleigh: false,
      kicks: makeStepSet([0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60]),
      snares: makeStepSet([4, 12, 20, 28, 36, 44, 52, 60]),
      hats: makeEvery(64, 2),
      bass: {
        0: 'A2', 2: 'A2', 4: 'A2', 6: 'A2', 8: 'A2', 10: 'A2', 12: 'G2', 14: 'E2',
        16: 'F2', 18: 'F2', 20: 'F2', 22: 'F2', 24: 'F2', 26: 'F2', 28: 'G2', 30: 'A2',
        32: 'C2', 34: 'C3', 36: 'C2', 38: 'C3', 40: 'C2', 42: 'C3', 44: 'B2', 46: 'A2',
        48: 'G2', 50: 'G3', 52: 'G2', 54: 'G3', 56: 'G2', 58: 'A2', 60: 'B2', 62: 'G2',
      },
      chords: {
        0: ['A3', 'C4', 'E4'], 8: ['A3', 'C4', 'E4'],
        16: ['F3', 'A3', 'C4'], 24: ['F3', 'A3', 'C4'],
        32: ['C4', 'E4', 'G4'], 40: ['C4', 'E4', 'G4'],
        48: ['G3', 'B3', 'D4'], 56: ['G3', 'B3', 'D4'],
      },
      melody: {
        0: { n: 'A5', d: 2 }, 2: { n: 'E5', d: 2 }, 4: { n: 'C5', d: 2 }, 6: { n: 'E5', d: 2 },
        8: { n: 'A5', d: 2 }, 10: { n: 'B5', d: 2 }, 12: { n: 'C6', d: 3 },
        16: { n: 'A5', d: 2 }, 18: { n: 'F5', d: 2 }, 20: { n: 'C5', d: 2 }, 22: { n: 'F5', d: 2 },
        24: { n: 'A5', d: 2 }, 26: { n: 'G5', d: 2 }, 28: { n: 'F5', d: 3 },
        32: { n: 'G5', d: 2 }, 34: { n: 'E5', d: 2 }, 36: { n: 'C5', d: 2 }, 38: { n: 'E5', d: 2 },
        40: { n: 'G5', d: 2 }, 42: { n: 'A5', d: 2 }, 44: { n: 'C6', d: 3 },
        48: { n: 'B5', d: 2 }, 50: { n: 'G5', d: 2 }, 52: { n: 'D5', d: 2 }, 54: { n: 'G5', d: 2 },
        56: { n: 'B5', d: 2 }, 58: { n: 'A5', d: 2 }, 60: { n: 'G5', d: 3 },
      },
    },

    // --- CHRISTMAS 1: Jingle Bells Pop (126 BPM, C Major) ---
    builtin_christmas: {
      stepSec: 60 / 126 / 2,
      length: 64,
      cyclesPerSong: 2,
      timbre: 'bell',
      useSleigh: true,
      kicks: makeEvery(64, 4),
      snares: makeEvery(64, 4, 2),
      sleighs: makeEvery(64, 1),
      bass: {
        0: 'C3', 4: 'G2', 8: 'C3', 12: 'G2',
        16: 'C3', 20: 'E2', 24: 'G2', 28: 'C3',
        32: 'F2', 36: 'C3', 40: 'C3', 44: 'G2',
        48: 'G2', 52: 'D3', 56: 'C3', 60: 'G2',
      },
      chords: {
        0: ['C4', 'E4', 'G4'], 4: ['C4', 'E4', 'G4'], 8: ['C4', 'E4', 'G4'], 12: ['C4', 'E4', 'G4'],
        16: ['C4', 'E4', 'G4'], 20: ['C4', 'E4', 'G4'], 24: ['C4', 'E4', 'G4'], 28: ['G3', 'B3', 'D4'],
        32: ['F3', 'A3', 'C4'], 36: ['F3', 'A3', 'C4'], 40: ['C4', 'E4', 'G4'], 44: ['C4', 'E4', 'G4'],
        48: ['G3', 'B3', 'D4', 'F4'], 52: ['G3', 'B3', 'D4'], 56: ['C4', 'E4', 'G4'], 60: ['G3', 'B3', 'D4'],
      },
      melody: {
        0: { n: 'E5', h: 'C5', d: 1.4 }, 2: { n: 'E5', h: 'C5', d: 1.4 }, 4: { n: 'E5', h: 'C5', d: 2.8 },
        8: { n: 'E5', h: 'C5', d: 1.4 }, 10: { n: 'E5', h: 'C5', d: 1.4 }, 12: { n: 'E5', h: 'C5', d: 2.8 },
        16: { n: 'E5', h: 'C5', d: 1.4 }, 18: { n: 'G5', h: 'E5', d: 1.4 }, 20: { n: 'C5', h: 'G4', d: 2.2 },
        23: { n: 'D5', h: 'B4', d: 0.9 }, 24: { n: 'E5', h: 'C5', d: 4.5 },
        32: { n: 'F5', h: 'A4', d: 1.4 }, 34: { n: 'F5', h: 'A4', d: 1.4 }, 36: { n: 'F5', h: 'A4', d: 2.2 },
        39: { n: 'F5', h: 'A4', d: 0.9 }, 40: { n: 'F5', h: 'A4', d: 1.4 }, 42: { n: 'E5', h: 'C5', d: 1.4 },
        44: { n: 'E5', h: 'C5', d: 1.4 }, 46: { n: 'E5', h: 'C5', d: 0.8 }, 47: { n: 'E5', h: 'C5', d: 0.8 },
        48: { n: 'G5', h: 'B4', d: 1.4 }, 50: { n: 'G5', h: 'B4', d: 1.4 }, 52: { n: 'F5', h: 'D5', d: 1.4 },
        54: { n: 'D5', h: 'B4', d: 1.4 }, 56: { n: 'C5', h: 'E4', d: 5.5 },
      },
    },

    // --- CHRISTMAS 2: We Wish You a Merry Christmas (116 BPM, G Major, 48 eighth-steps = 8 bars of 3/4) ---
    builtin_christmas_2: {
      stepSec: 60 / 116 / 2,
      length: 48,
      cyclesPerSong: 2,
      timbre: 'bell',
      useSleigh: true,
      kicks: makeStepSet([0, 6, 12, 18, 24, 30, 36, 42]),
      snares: makeStepSet([2, 4, 8, 10, 14, 16, 20, 22, 26, 28, 32, 34, 38, 40, 44, 46]),
      sleighs: makeEvery(48, 2),
      bass: {
        0: 'G2', 6: 'C3', 12: 'A2', 18: 'D3',
        24: 'B2', 30: 'E2', 36: 'C3', 42: 'G2',
      },
      chords: {
        0: ['G3', 'B3', 'D4'], 6: ['C4', 'E4', 'G4'], 12: ['A3', 'C4', 'E4'], 18: ['D3', 'Fs3', 'A3'],
        24: ['B3', 'D4', 'Fs4'], 30: ['E3', 'G3', 'B3'], 36: ['C4', 'E4', 'G4'], 40: ['D3', 'Fs3', 'A3'], 42: ['G3', 'B3', 'D4'],
      },
      melody: {
        0: { n: 'D5', h: 'B4', d: 1.8 },
        2: { n: 'G5', h: 'D5', d: 1.8 }, 4: { n: 'G5', h: 'D5', d: 0.9 }, 5: { n: 'A5', h: 'E5', d: 0.9 },
        6: { n: 'G5', h: 'E5', d: 0.9 }, 7: { n: 'Fs5', h: 'D5', d: 0.9 },
        8: { n: 'E5', h: 'C5', d: 1.8 }, 10: { n: 'E5', h: 'C5', d: 1.8 }, 12: { n: 'E5', h: 'C5', d: 1.8 },
        14: { n: 'A5', h: 'E5', d: 1.8 }, 16: { n: 'A5', h: 'E5', d: 0.9 }, 17: { n: 'B5', h: 'G5', d: 0.9 },
        18: { n: 'A5', h: 'Fs5', d: 0.9 }, 19: { n: 'G5', h: 'E5', d: 0.9 },
        20: { n: 'Fs5', h: 'D5', d: 1.8 }, 22: { n: 'D5', h: 'A4', d: 1.8 }, 24: { n: 'D5', h: 'B4', d: 1.8 },
        26: { n: 'B5', h: 'G5', d: 1.8 }, 28: { n: 'B5', h: 'G5', d: 0.9 }, 29: { n: 'C6', h: 'A5', d: 0.9 },
        30: { n: 'B5', h: 'G5', d: 0.9 }, 31: { n: 'A5', h: 'Fs5', d: 0.9 },
        32: { n: 'G5', h: 'E5', d: 1.8 }, 34: { n: 'E5', h: 'B4', d: 1.8 },
        36: { n: 'D5', h: 'B4', d: 0.9 }, 37: { n: 'D5', h: 'B4', d: 0.9 },
        38: { n: 'E5', h: 'C5', d: 1.8 }, 40: { n: 'A5', h: 'Fs5', d: 1.8 }, 42: { n: 'Fs5', h: 'D5', d: 1.8 },
        44: { n: 'G5', h: 'D5', d: 3.6 },
      },
    },

    // --- CHRISTMAS 3: Deck the Halls Groove (122 BPM, F Major) ---
    builtin_christmas_3: {
      stepSec: 60 / 122 / 2,
      length: 64,
      cyclesPerSong: 2,
      timbre: 'warmbell',
      useSleigh: true,
      kicks: makeEvery(64, 4),
      snares: makeEvery(64, 4, 2),
      sleighs: makeEvery(64, 1),
      bass: {
        0: 'F2', 4: 'C3', 8: 'F2', 12: 'C3', 16: 'Bb2', 20: 'F2', 24: 'C3', 28: 'F2',
        32: 'F2', 36: 'C3', 40: 'F2', 44: 'C3', 48: 'Bb2', 52: 'C3', 56: 'F2', 60: 'C3',
      },
      chords: {
        0: ['F3', 'A3', 'C4'], 4: ['F3', 'A3', 'C4'], 8: ['F3', 'A3', 'C4'], 12: ['C4', 'E4', 'G4'],
        16: ['Bb3', 'D4', 'F4'], 20: ['F3', 'A3', 'C4'], 24: ['C4', 'E4', 'G4'], 28: ['F3', 'A3', 'C4'],
        32: ['F3', 'A3', 'C4'], 36: ['F3', 'A3', 'C4'], 40: ['Bb3', 'D4', 'F4'], 44: ['F3', 'A3', 'C4'],
        48: ['Bb3', 'D4', 'F4'], 52: ['C4', 'E4', 'G4'], 56: ['F3', 'A3', 'C4'], 60: ['C4', 'E4', 'G4'],
      },
      melody: {
        0: { n: 'C6', h: 'A5', d: 2.6 }, 3: { n: 'Bb5', h: 'G5', d: 0.9 },
        4: { n: 'A5', h: 'F5', d: 1.8 }, 6: { n: 'G5', h: 'E5', d: 1.8 },
        8: { n: 'F5', h: 'C5', d: 1.8 }, 10: { n: 'G5', h: 'E5', d: 1.8 },
        12: { n: 'A5', h: 'F5', d: 1.8 }, 14: { n: 'F5', h: 'C5', d: 1.8 },
        16: { n: 'G5', h: 'D5', d: 0.9 }, 17: { n: 'A5', h: 'F5', d: 0.9 },
        18: { n: 'Bb5', h: 'G5', d: 0.9 }, 19: { n: 'G5', h: 'E5', d: 0.9 },
        20: { n: 'A5', h: 'F5', d: 2.6 }, 23: { n: 'G5', h: 'E5', d: 0.9 },
        24: { n: 'F5', h: 'C5', d: 1.8 }, 26: { n: 'E5', h: 'C5', d: 1.8 },
        28: { n: 'F5', h: 'A4', d: 3.6 },
        32: { n: 'G5', h: 'E5', d: 2.6 }, 35: { n: 'A5', h: 'F5', d: 0.9 },
        36: { n: 'Bb5', h: 'G5', d: 1.8 }, 38: { n: 'G5', h: 'E5', d: 1.8 },
        40: { n: 'A5', h: 'F5', d: 2.6 }, 43: { n: 'Bb5', h: 'G5', d: 0.9 },
        44: { n: 'C6', h: 'A5', d: 1.8 }, 46: { n: 'G5', h: 'E5', d: 1.8 },
        48: { n: 'A5', h: 'F5', d: 0.9 }, 49: { n: 'Bb5', h: 'G5', d: 0.9 },
        50: { n: 'C6', h: 'A5', d: 1.8 }, 52: { n: 'D6', h: 'Bb5', d: 0.9 },
        53: { n: 'C6', h: 'A5', d: 0.9 }, 54: { n: 'Bb5', h: 'G5', d: 1.8 },
        56: { n: 'A5', h: 'F5', d: 1.8 }, 58: { n: 'G5', h: 'E5', d: 1.8 },
        60: { n: 'F5', h: 'C5', d: 3.8 },
      },
    },

    // --- CHRISTMAS 4: Joy to the World Festive (118 BPM, C Major) ---
    builtin_christmas_4: {
      stepSec: 60 / 118 / 2,
      length: 64,
      cyclesPerSong: 2,
      timbre: 'bell',
      useSleigh: true,
      kicks: makeStepSet([0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60]),
      snares: makeStepSet([2, 6, 10, 14, 18, 22, 26, 30, 34, 38, 42, 46, 50, 54, 58, 62]),
      sleighs: makeEvery(64, 2),
      bass: {
        0: 'C3', 4: 'G2', 8: 'F2', 12: 'G2', 16: 'C3', 20: 'F2', 24: 'G2', 28: 'C3',
        32: 'C3', 36: 'G2', 40: 'A2', 44: 'F2', 48: 'C3', 52: 'G2', 56: 'C3', 60: 'G2',
      },
      chords: {
        0: ['C4', 'E4', 'G4'], 4: ['G3', 'B3', 'D4'], 8: ['F3', 'A3', 'C4'], 12: ['G3', 'B3', 'D4'],
        16: ['C4', 'E4', 'G4'], 20: ['F3', 'A3', 'C4'], 24: ['G3', 'B3', 'D4'], 28: ['C4', 'E4', 'G4'],
        32: ['C4', 'E4', 'G4'], 36: ['G3', 'B3', 'D4'], 40: ['A3', 'C4', 'E4'], 44: ['F3', 'A3', 'C4'],
        48: ['C4', 'E4', 'G4'], 52: ['G3', 'B3', 'D4'], 56: ['C4', 'E4', 'G4'], 60: ['G3', 'B3', 'D4'],
      },
      melody: {
        0: { n: 'C6', h: 'E5', d: 1.9 }, 2: { n: 'B5', h: 'D5', d: 1.0 }, 3: { n: 'A5', h: 'C5', d: 0.9 },
        4: { n: 'G5', h: 'B4', d: 2.6 }, 7: { n: 'F5', h: 'A4', d: 0.9 },
        8: { n: 'E5', h: 'C5', d: 1.8 }, 10: { n: 'D5', h: 'B4', d: 1.8 },
        12: { n: 'C5', h: 'E4', d: 2.8 }, 15: { n: 'G5', h: 'C5', d: 0.9 },
        16: { n: 'A5', h: 'F5', d: 2.8 }, 19: { n: 'A5', h: 'F5', d: 0.9 },
        20: { n: 'B5', h: 'G5', d: 2.8 }, 23: { n: 'B5', h: 'G5', d: 0.9 },
        24: { n: 'C6', h: 'E5', d: 4.2 },
        32: { n: 'C6', h: 'E5', d: 0.9 }, 33: { n: 'C6', h: 'E5', d: 0.9 },
        34: { n: 'B5', h: 'D5', d: 0.9 }, 35: { n: 'A5', h: 'C5', d: 0.9 },
        36: { n: 'G5', h: 'B4', d: 1.8 }, 38: { n: 'G5', h: 'B4', d: 0.9 }, 39: { n: 'F5', h: 'A4', d: 0.9 },
        40: { n: 'E5', h: 'C5', d: 1.8 }, 42: { n: 'C6', h: 'E5', d: 0.9 }, 43: { n: 'C6', h: 'E5', d: 0.9 },
        44: { n: 'B5', h: 'D5', d: 0.9 }, 45: { n: 'A5', h: 'C5', d: 0.9 },
        46: { n: 'G5', h: 'B4', d: 1.8 }, 48: { n: 'E5', h: 'C5', d: 1.4 },
        50: { n: 'E5', h: 'C5', d: 1.4 }, 52: { n: 'E5', h: 'C5', d: 1.4 },
        54: { n: 'F5', h: 'A4', d: 1.4 }, 56: { n: 'G5', h: 'B4', d: 2.2 },
        58: { n: 'F5', h: 'D5', d: 1.2 }, 59: { n: 'E5', h: 'C5', d: 1.2 },
        60: { n: 'D5', h: 'B4', d: 1.8 }, 62: { n: 'C5', h: 'E4', d: 2.4 },
      },
    },

    // --- CHRISTMAS 5: Winter Wonderland Bells (110 BPM, G Major) ---
    builtin_christmas_5: {
      stepSec: 60 / 110 / 2,
      length: 64,
      cyclesPerSong: 2,
      timbre: 'warmbell',
      useSleigh: true,
      kicks: makeStepSet([0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60]),
      snares: makeStepSet([2, 6, 10, 14, 18, 22, 26, 30, 34, 38, 42, 46, 50, 54, 58, 62]),
      sleighs: makeEvery(64, 1),
      bass: {
        0: 'G2', 4: 'D3', 8: 'G2', 12: 'B2', 16: 'C3', 20: 'G2', 24: 'D3', 28: 'A2',
        32: 'E2', 36: 'B2', 40: 'C3', 44: 'G2', 48: 'A2', 52: 'D3', 56: 'G2', 60: 'D3',
      },
      chords: {
        0: ['G3', 'B3', 'D4'], 8: ['G3', 'B3', 'D4', 'Fs4'],
        16: ['C4', 'E4', 'G4'], 24: ['D3', 'Fs3', 'A3', 'C4'],
        32: ['E3', 'G3', 'B3'], 40: ['C4', 'E4', 'G4'],
        48: ['A3', 'C4', 'E4'], 52: ['D3', 'Fs3', 'A3', 'C4'], 56: ['G3', 'B3', 'D4'],
      },
      melody: {
        0: { n: 'D5', h: 'B4', d: 1.5 }, 2: { n: 'D5', h: 'B4', d: 2.2 },
        5: { n: 'B4', h: 'G4', d: 1.2 }, 6: { n: 'D5', h: 'B4', d: 1.8 },
        8: { n: 'G5', h: 'D5', d: 2.4 }, 11: { n: 'Fs5', h: 'D5', d: 1.2 }, 12: { n: 'E5', h: 'C5', d: 2.4 },
        16: { n: 'E5', h: 'C5', d: 1.5 }, 18: { n: 'G5', h: 'E5', d: 2.2 },
        21: { n: 'E5', h: 'C5', d: 1.2 }, 22: { n: 'D5', h: 'B4', d: 1.8 },
        24: { n: 'Fs5', h: 'A4', d: 2.6 }, 28: { n: 'A5', h: 'D5', d: 2.6 },
        32: { n: 'B5', h: 'G5', d: 1.8 }, 34: { n: 'A5', h: 'Fs5', d: 1.8 },
        36: { n: 'G5', h: 'E5', d: 1.8 }, 38: { n: 'Fs5', h: 'D5', d: 1.8 },
        40: { n: 'E5', h: 'C5', d: 2.2 }, 43: { n: 'G5', h: 'E5', d: 1.2 }, 44: { n: 'C6', h: 'G5', d: 2.6 },
        48: { n: 'B5', h: 'E5', d: 1.8 }, 50: { n: 'A5', h: 'E5', d: 1.8 },
        52: { n: 'Fs5', h: 'D5', d: 1.8 }, 54: { n: 'A5', h: 'D5', d: 1.8 },
        56: { n: 'G5', h: 'B4', d: 5.5 },
      },
    },
  };

  function getDefaultBgmPrefs() {
    return {
      enabled: false,
      mode: 'normal',
      volume: 0.45,
      loopMode: 'all', // 'all' (sunod-sunod) | 'one' (isa lang paulit-ulit)
      shuffle: false,  // true = rumble / random order
      selectedTrackIds: {
        normal: 'builtin_normal',
        christmas: 'builtin_christmas',
        music: '',
        video: '',
      },
    };
  }

  function loadBgmPrefs() {
    try {
      const raw = localStorage.getItem(BGM_PREFS_KEY);
      if (!raw) return getDefaultBgmPrefs();
      const parsed = JSON.parse(raw);
      const validModes = ['normal', 'christmas', 'music', 'video'];
      const mode = validModes.includes(parsed?.mode) ? parsed.mode : 'normal';
      const vol = Number(parsed?.volume);
      const loopMode = parsed?.loopMode === 'one' ? 'one' : 'all';
      const shuffle = loopMode === 'one' ? false : Boolean(parsed?.shuffle);
      return {
        enabled: Boolean(parsed?.enabled),
        mode,
        volume: Number.isFinite(vol) ? Math.min(1, Math.max(0, vol)) : 0.45,
        loopMode,
        shuffle,
        selectedTrackIds: {
          normal: parsed?.selectedTrackIds?.normal || 'builtin_normal',
          christmas: parsed?.selectedTrackIds?.christmas || 'builtin_christmas',
          music: parsed?.selectedTrackIds?.music || '',
          video: parsed?.selectedTrackIds?.video || '',
        },
      };
    } catch (e) {
      return getDefaultBgmPrefs();
    }
  }

  function getActiveBgmOwnerUid() {
    try {
      const sdk = global.LeyecoFirebaseSDK;
      if (!sdk || typeof sdk.isSignedIn !== 'function' || !sdk.isSignedIn()) return '';
      return String(sdk.getAuthUser?.()?.uid || '').trim();
    } catch (_e) {
      return '';
    }
  }

  function serializeBgmPrefsForCloud(prefs) {
    const validModes = ['normal', 'christmas', 'music', 'video'];
    const mode = validModes.includes(prefs?.mode) ? prefs.mode : 'normal';
    const vol = Number(prefs?.volume);
    const loopMode = prefs?.loopMode === 'one' ? 'one' : 'all';
    const shuffle = loopMode === 'one' ? false : Boolean(prefs?.shuffle);
    const sel = prefs?.selectedTrackIds && typeof prefs.selectedTrackIds === 'object' ? prefs.selectedTrackIds : {};
    return JSON.stringify({
      enabled: Boolean(prefs?.enabled),
      mode,
      volume: Number.isFinite(vol) ? Math.min(1, Math.max(0, vol)) : 0.45,
      loopMode,
      shuffle,
      selectedTrackIds: {
        normal: String(sel.normal || 'builtin_normal').slice(0, 128),
        christmas: String(sel.christmas || 'builtin_christmas').slice(0, 128),
        music: String(sel.music || '').slice(0, 128),
        video: String(sel.video || '').slice(0, 128),
      },
    });
  }

  function scheduleBgmPrefsCloudSync(prefs) {
    const sdk = global.LeyecoFirebaseSDK;
    if (!sdk || typeof sdk.saveUserBgmPrefs !== 'function' || !getActiveBgmOwnerUid()) return;
    const serialized = serializeBgmPrefsForCloud(prefs);
    if (serialized === bgmState.lastCloudPrefsJson) return;
    if (bgmState.prefsSyncTimer) {
      clearTimeout(bgmState.prefsSyncTimer);
    }
    bgmState.prefsSyncTimer = setTimeout(() => {
      bgmState.prefsSyncTimer = null;
      const activeSdk = global.LeyecoFirebaseSDK;
      if (!activeSdk || typeof activeSdk.saveUserBgmPrefs !== 'function' || !getActiveBgmOwnerUid()) return;
      const latestSerialized = serializeBgmPrefsForCloud(bgmState.prefs);
      if (latestSerialized === bgmState.lastCloudPrefsJson) return;
      activeSdk.saveUserBgmPrefs(bgmState.prefs).then((ok) => {
        if (ok) {
          bgmState.lastCloudPrefsJson = latestSerialized;
        }
      }).catch(() => {});
    }, 1400);
  }

  function saveBgmPrefs(prefs, opts = {}) {
    try {
      localStorage.setItem(BGM_PREFS_KEY, JSON.stringify(prefs));
    } catch (e) {
      // ignore storage errors
    }
    if (!opts?.skipCloud) {
      scheduleBgmPrefsCloudSync(prefs);
    }
  }

  function resolveEffectiveBgmTrack(mode) {
    if (mode === 'christmas' || mode === 'music' || mode === 'video') return mode;
    return 'normal';
  }

  const bgmState = {
    prefs: loadBgmPrefs(),
    lastNonZeroVolume: 0.45,
    isPlaying: false,
    waitingForGesture: false,
    activeCategory: 'normal',
    activePatternId: 'builtin_normal',
    loopCount: 0,
    timerId: null,
    nextStepTime: 0,
    stepIndex: 0,
    masterGain: null,
    filterNode: null,
    noiseBuffer: null,
    gestureBound: false,
    customTracks: [], // [{ id, category, name, sourceKind, sourceType, blob, url, externalUrl, ytVideoId, ytPlaylistId, addedAt, ownerUid, syncedToCloud }]
    audioEl: null,
    ytPlayer: null,
    ytReady: false,
    ytApiPromise: null,
    ytPendingTrack: null,
    ytActiveTrackId: null,
    loadedCustomId: null,
    idbLoaded: false,
    shuffleHistory: [],
    cloudSyncedUid: '',
    cloudSyncInFlight: false,
    prefsSyncTimer: null,
    lastCloudPrefsJson: '',
  };
  if (bgmState.prefs.volume > 0.02) {
    bgmState.lastNonZeroVolume = bgmState.prefs.volume;
  }

  function openBgmLibraryDb() {
    return new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = global.indexedDB.open(BGM_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(BGM_IDB_STORE)) {
          db.createObjectStore(BGM_IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open music DB'));
    });
  }

  function loadBgmCustomTracksFromDb() {
    return openBgmLibraryDb()
      .then(
        (db) =>
          new Promise((resolve, reject) => {
            const tx = db.transaction(BGM_IDB_STORE, 'readonly');
            const store = tx.objectStore(BGM_IDB_STORE);
            const req = store.getAll();
            req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
            req.onerror = () => reject(req.error);
          })
      )
      .then((records) => {
        const activeUid = getActiveBgmOwnerUid();
        bgmState.customTracks.forEach((t) => {
          if (t.blob && t.url) URL.revokeObjectURL(t.url);
        });
        bgmState.customTracks = records
          .filter((r) => {
            if (!r || !r.id || !(r.blob || r.externalUrl || r.ytVideoId || r.ytPlaylistId)) return false;
            const recSourceType =
              r.sourceType ||
              (r.ytVideoId || r.ytPlaylistId ? 'youtube' : r.externalUrl ? 'stream' : 'file');
            if (recSourceType !== 'file' && activeUid && r.ownerUid && r.ownerUid !== activeUid) {
              return false;
            }
            return true;
          })
          .sort((a, b) => Number(a.addedAt || 0) - Number(b.addedAt || 0))
          .map((r) => {
            const sourceKind = r.sourceKind === 'video' ? 'video' : 'audio';
            const sourceType =
              r.sourceType ||
              (r.ytVideoId || r.ytPlaylistId ? 'youtube' : r.externalUrl ? 'stream' : 'file');
            return {
              id: String(r.id),
              category: r.category === 'video' || sourceKind === 'video' ? 'video' : 'music',
              name: String(r.name || 'Custom Music'),
              sourceKind,
              sourceType,
              blob: r.blob || null,
              url: r.blob ? URL.createObjectURL(r.blob) : String(r.externalUrl || ''),
              externalUrl: String(r.externalUrl || ''),
              ytVideoId: String(r.ytVideoId || ''),
              ytPlaylistId: String(r.ytPlaylistId || ''),
              addedAt: Number(r.addedAt || Date.now()),
              ownerUid: String(r.ownerUid || ''),
              syncedToCloud: Boolean(r.syncedToCloud),
            };
          });
        bgmState.idbLoaded = true;
        renderBgmTrackList();
        syncBgmPopoverUI();
        return bgmState.customTracks;
      })
      .catch(() => {
        bgmState.idbLoaded = true;
        return [];
      });
  }

  async function syncBgmFromCloud(force = false) {
    const sdk = global.LeyecoFirebaseSDK;
    if (!sdk || typeof sdk.fetchUserBgmTracks !== 'function') return;
    try {
      await sdk.ready;
    } catch (_e) {
      return;
    }
    const uid = getActiveBgmOwnerUid();
    if (!uid) return;
    if (bgmState.cloudSyncInFlight) return;
    if (!force && bgmState.cloudSyncedUid === uid) return;

    bgmState.cloudSyncInFlight = true;
    try {
      if (!bgmState.idbLoaded) {
        await loadBgmCustomTracksFromDb();
      }
      const [cloudTracks, cloudPrefs] = await Promise.all([
        sdk.fetchUserBgmTracks(uid),
        typeof sdk.fetchUserBgmPrefs === 'function' ? sdk.fetchUserBgmPrefs(uid) : Promise.resolve(null),
      ]);

      // 1. Merge cloud-synced link tracks with local tracks
      if (Array.isArray(cloudTracks)) {
        const cloudById = new Map(cloudTracks.map((t) => [t.id, t]));
        const mergedTracks = [];
        const seenIds = new Set();

        for (const localTrack of bgmState.customTracks) {
          const isLinkTrack =
            !localTrack.blob &&
            (localTrack.sourceType === 'youtube' || localTrack.sourceType === 'stream');

          if (!isLinkTrack) {
            // Keep uploaded device file blobs locally as-is
            mergedTracks.push(localTrack);
            seenIds.add(localTrack.id);
            continue;
          }

          if (localTrack.ownerUid && localTrack.ownerUid !== uid) {
            // Cached link belonging to a different account on this browser — skip from active view
            continue;
          }

          if (cloudById.has(localTrack.id)) {
            const cTrack = cloudById.get(localTrack.id);
            const merged = {
              id: cTrack.id,
              category: cTrack.category,
              name: cTrack.name,
              sourceKind: cTrack.sourceKind,
              sourceType: cTrack.sourceType,
              blob: null,
              url: cTrack.externalUrl,
              externalUrl: cTrack.externalUrl,
              ytVideoId: cTrack.ytVideoId,
              ytPlaylistId: cTrack.ytPlaylistId,
              addedAt: cTrack.addedAt,
              ownerUid: uid,
              syncedToCloud: true,
            };
            mergedTracks.push(merged);
            seenIds.add(merged.id);
            if (!localTrack.syncedToCloud || localTrack.ownerUid !== uid) {
              saveBgmTrackToDb({ ...merged, blob: undefined }).catch(() => {});
            }
          } else if (localTrack.syncedToCloud && localTrack.ownerUid === uid) {
            // Previously synced for this user, but deleted on another device — remove local cache
            deleteBgmTrackFromDb(localTrack.id).catch(() => {});
          } else {
            // Legacy/offline local link track — keep and backfill to Cloud Firestore
            const backfilled = {
              ...localTrack,
              ownerUid: uid,
              syncedToCloud: false,
            };
            mergedTracks.push(backfilled);
            seenIds.add(backfilled.id);
            if (typeof sdk.saveUserBgmTrack === 'function') {
              sdk.saveUserBgmTrack(backfilled).then((ok) => {
                if (ok) {
                  backfilled.syncedToCloud = true;
                  saveBgmTrackToDb({
                    id: backfilled.id,
                    category: backfilled.category,
                    name: backfilled.name,
                    sourceKind: backfilled.sourceKind,
                    sourceType: backfilled.sourceType,
                    externalUrl: backfilled.externalUrl,
                    ytVideoId: backfilled.ytVideoId,
                    ytPlaylistId: backfilled.ytPlaylistId,
                    addedAt: backfilled.addedAt,
                    ownerUid: uid,
                    syncedToCloud: true,
                  }).catch(() => {});
                }
              }).catch(() => {});
            }
          }
        }

        // Add any cloud tracks not yet present locally and cache them in IndexedDB
        for (const cTrack of cloudTracks) {
          if (seenIds.has(cTrack.id)) continue;
          const hydrated = {
            id: cTrack.id,
            category: cTrack.category,
            name: cTrack.name,
            sourceKind: cTrack.sourceKind,
            sourceType: cTrack.sourceType,
            blob: null,
            url: cTrack.externalUrl,
            externalUrl: cTrack.externalUrl,
            ytVideoId: cTrack.ytVideoId,
            ytPlaylistId: cTrack.ytPlaylistId,
            addedAt: cTrack.addedAt,
            ownerUid: uid,
            syncedToCloud: true,
          };
          mergedTracks.push(hydrated);
          seenIds.add(hydrated.id);
          saveBgmTrackToDb({
            id: hydrated.id,
            category: hydrated.category,
            name: hydrated.name,
            sourceKind: hydrated.sourceKind,
            sourceType: hydrated.sourceType,
            externalUrl: hydrated.externalUrl,
            ytVideoId: hydrated.ytVideoId,
            ytPlaylistId: hydrated.ytPlaylistId,
            addedAt: hydrated.addedAt,
            ownerUid: uid,
            syncedToCloud: true,
          }).catch(() => {});
        }

        bgmState.customTracks = mergedTracks.sort(
          (a, b) => Number(a.addedAt || 0) - Number(b.addedAt || 0)
        );
      }

      // 2. Apply cloud preferences if present (or backfill existing local preferences once)
      if (cloudPrefs) {
        const nextPrefs = {
          enabled: Boolean(cloudPrefs.enabled),
          mode: ['normal', 'christmas', 'music', 'video'].includes(cloudPrefs.mode)
            ? cloudPrefs.mode
            : 'normal',
          volume: Number.isFinite(Number(cloudPrefs.volume))
            ? Math.min(1, Math.max(0, Number(cloudPrefs.volume)))
            : 0.45,
          loopMode: cloudPrefs.loopMode === 'one' ? 'one' : 'all',
          shuffle: cloudPrefs.loopMode === 'one' ? false : Boolean(cloudPrefs.shuffle),
          selectedTrackIds: {
            normal: cloudPrefs.selectedTrackIds?.normal || 'builtin_normal',
            christmas: cloudPrefs.selectedTrackIds?.christmas || 'builtin_christmas',
            music: cloudPrefs.selectedTrackIds?.music || '',
            video: cloudPrefs.selectedTrackIds?.video || '',
          },
        };
        bgmState.prefs = nextPrefs;
        bgmState.activeCategory = resolveEffectiveBgmTrack(nextPrefs.mode);
        if (nextPrefs.volume > 0.02) {
          bgmState.lastNonZeroVolume = nextPrefs.volume;
        }
        bgmState.lastCloudPrefsJson = serializeBgmPrefsForCloud(nextPrefs);
        saveBgmPrefs(nextPrefs, { skipCloud: true });

        if (nextPrefs.enabled && !bgmState.isPlaying) {
          startBgmPlayback(false);
        } else if (!nextPrefs.enabled && bgmState.isPlaying) {
          stopBgmPlayback(true);
        } else if (bgmState.isPlaying) {
          applyBgmGainNow(nextPrefs.volume);
        }
      } else {
        try {
          if (localStorage.getItem(BGM_PREFS_KEY)) {
            scheduleBgmPrefsCloudSync(bgmState.prefs);
          }
        } catch (_e) {
          // ignore
        }
      }

      bgmState.cloudSyncedUid = uid;
      renderBgmTrackList();
      syncBgmPopoverUI();
    } catch (_err) {
      // keep local BGM state intact on transient sync error
    } finally {
      bgmState.cloudSyncInFlight = false;
    }
  }

  function saveBgmTrackToDb(record) {
    return openBgmLibraryDb().then(
      (db) =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(BGM_IDB_STORE, 'readwrite');
          tx.objectStore(BGM_IDB_STORE).put(record);
          tx.oncomplete = () => resolve(record);
          tx.onerror = () => reject(tx.error);
        })
    );
  }

  function deleteBgmTrackFromDb(trackId) {
    return openBgmLibraryDb().then(
      (db) =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(BGM_IDB_STORE, 'readwrite');
          tx.objectStore(BGM_IDB_STORE).delete(trackId);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        })
    );
  }

  function cleanTrackFileName(rawName) {
    return String(rawName || 'My Music')
      .replace(/\.[^/.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim() || 'My Music';
  }

  function getPlaylistForCategory(category) {
    const cat = resolveEffectiveBgmTrack(category);
    if (cat === 'normal') {
      return BGM_BUILTIN_CATALOG.normal.slice();
    }
    if (cat === 'christmas') {
      return BGM_BUILTIN_CATALOG.christmas.slice();
    }
    if (cat === 'video') {
      return bgmState.customTracks.filter((t) => t.sourceKind === 'video');
    }
    return bgmState.customTracks.filter((t) => t.sourceKind !== 'video');
  }

  function getSelectedTrackForCategory(category) {
    const cat = resolveEffectiveBgmTrack(category);
    const list = getPlaylistForCategory(cat);
    if (!list.length) return null;
    const wantedId = bgmState.prefs.selectedTrackIds?.[cat] || '';
    const found = list.find((t) => t.id === wantedId);
    return found || list[0];
  }

  function ensureBgmAudioEl() {
    if (!bgmState.audioEl) {
      // Hidden playsinline <video> acts as a universal audio+video media player
      // so both audio files (.mp3/.m4a/.wav) and audio from videos (.mp4/.mov/.webm) play reliably
      const media = document.createElement('video');
      media.preload = 'auto';
      media.playsInline = true;
      media.setAttribute('playsinline', '');
      media.setAttribute('webkit-playsinline', '');
      media.muted = false;
      media.style.cssText =
        'position:fixed;width:0;height:0;opacity:0;pointer-events:none;left:-9999px;top:-9999px;';
      if (document.body) {
        document.body.appendChild(media);
      }
      media.addEventListener('ended', () => {
        if (!bgmState.prefs.enabled) return;
        const cat = resolveEffectiveBgmTrack(bgmState.prefs.mode);
        const list = getPlaylistForCategory(cat);
        if (bgmState.prefs.loopMode === 'one' || list.length <= 1) {
          media.currentTime = 0;
          media.play().catch(() => {});
        } else {
          stepBgmTrack(1);
        }
      });
      media.addEventListener('error', () => {
        if (!bgmState.isPlaying) return;
        bgmState.isPlaying = false;
        syncBgmPopoverUI();
      });
      bgmState.audioEl = media;
    }
    return bgmState.audioEl;
  }

  function ensureBgmAudioGraph() {
    const ctx = getSharedAudioContext();
    if (!ctx) return null;
    if (!bgmState.masterGain || bgmState.masterGain.context !== ctx) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(5200, ctx.currentTime);
      filter.Q.setValueAtTime(0.7, ctx.currentTime);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);

      filter.connect(gain);
      gain.connect(ctx.destination);

      const sampleCount = Math.floor(ctx.sampleRate * 0.18);
      const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      bgmState.filterNode = filter;
      bgmState.masterGain = gain;
      bgmState.noiseBuffer = buffer;
    }
    return ctx;
  }

  function applyBgmGainNow(targetVol) {
    const vol01 = Math.min(1, Math.max(0, Number(targetVol) || 0));
    if (bgmState.audioEl) {
      bgmState.audioEl.volume = vol01;
    }
    if (bgmState.ytPlayer && bgmState.ytReady) {
      try {
        const pct = Math.round(vol01 * 100);
        if (pct <= 0) {
          bgmState.ytPlayer.mute?.();
        } else {
          bgmState.ytPlayer.unMute?.();
          bgmState.ytPlayer.setVolume?.(pct);
        }
      } catch (e) {
        // ignore YouTube volume sync error
      }
    }
    if (!bgmState.masterGain || !sharedAudioCtx) return;
    const now = sharedAudioCtx.currentTime;
    const scaled = Math.max(0.0001, Math.min(0.65, vol01 * 0.56));
    try {
      bgmState.masterGain.gain.cancelScheduledValues(now);
      bgmState.masterGain.gain.setTargetAtTime(scaled, now, 0.04);
    } catch (e) {
      // ignore
    }
  }

  function scheduleBgmKick(ctx, startTime) {
    if (!bgmState.masterGain) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(148, startTime);
    osc.frequency.exponentialRampToValueAtTime(44, startTime + 0.11);
    g.gain.setValueAtTime(0.32, startTime);
    g.gain.exponentialRampToValueAtTime(0.001, startTime + 0.16);
    osc.connect(g);
    g.connect(bgmState.masterGain);
    osc.start(startTime);
    osc.stop(startTime + 0.18);
  }

  function scheduleBgmSnare(ctx, startTime) {
    if (!bgmState.masterGain || !bgmState.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = bgmState.noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(1900, startTime);
    hp.Q.setValueAtTime(0.9, startTime);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.16, startTime);
    g.gain.exponentialRampToValueAtTime(0.001, startTime + 0.11);
    src.connect(hp);
    hp.connect(g);
    g.connect(bgmState.masterGain);
    src.start(startTime);
    src.stop(startTime + 0.13);
  }

  function scheduleBgmHiHat(ctx, startTime, isSleigh = false) {
    if (!bgmState.masterGain || !bgmState.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = bgmState.noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(isSleigh ? 6200 : 7400, startTime);
    const g = ctx.createGain();
    g.gain.setValueAtTime(isSleigh ? 0.085 : 0.055, startTime);
    g.gain.exponentialRampToValueAtTime(0.001, startTime + (isSleigh ? 0.095 : 0.042));
    src.connect(hp);
    hp.connect(g);
    g.connect(bgmState.masterGain);
    src.start(startTime);
    src.stop(startTime + 0.11);
  }

  function scheduleBgmBassNote(ctx, noteName, startTime, durationSec) {
    const freq = BGM_NOTE_FREQ[noteName];
    if (!freq || !bgmState.filterNode) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);
    g.gain.setValueAtTime(0.001, startTime);
    g.gain.linearRampToValueAtTime(0.22, startTime + 0.014);
    g.gain.exponentialRampToValueAtTime(0.001, startTime + durationSec);
    osc.connect(g);
    g.connect(bgmState.filterNode);
    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.03);
  }

  function scheduleBgmChordStab(ctx, notes, startTime, durationSec) {
    if (!bgmState.filterNode || !notes?.length) return;
    notes.forEach((noteName, idx) => {
      const freq = BGM_NOTE_FREQ[noteName];
      if (!freq) return;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = idx % 2 === 0 ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(freq, startTime);
      osc.detune.setValueAtTime(idx % 2 === 0 ? 4 : -4, startTime);
      const peak = 0.055 / Math.sqrt(notes.length);
      g.gain.setValueAtTime(0.001, startTime);
      g.gain.linearRampToValueAtTime(peak, startTime + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, startTime + durationSec);
      osc.connect(g);
      g.connect(bgmState.filterNode);
      osc.start(startTime);
      osc.stop(startTime + durationSec + 0.03);
    });
  }

  function scheduleBgmLeadNote(ctx, noteName, startTime, durationSec, timbre, isHarmony = false) {
    const freq = BGM_NOTE_FREQ[noteName];
    if (!freq || !bgmState.filterNode) return;
    const scale = isHarmony ? 0.55 : 1;
    let partials;
    if (timbre === 'bell') {
      partials = [
        { mult: 1, type: 'triangle', amp: 0.145 * scale, decay: Math.max(0.22, durationSec) },
        { mult: 2, type: 'sine', amp: 0.062 * scale, decay: Math.max(0.15, durationSec * 0.72) },
      ];
    } else if (timbre === 'warmbell') {
      partials = [
        { mult: 1, type: 'sine', amp: 0.14 * scale, decay: Math.max(0.26, durationSec * 1.15) },
        { mult: 2, type: 'triangle', amp: 0.048 * scale, decay: Math.max(0.16, durationSec * 0.65) },
      ];
    } else if (timbre === 'lofi') {
      partials = [
        { mult: 1, type: 'sine', amp: 0.135 * scale, decay: Math.max(0.28, durationSec * 1.1) },
        { mult: 1, type: 'triangle', amp: 0.045 * scale, decay: Math.max(0.18, durationSec * 0.85) },
      ];
    } else if (timbre === 'tropical') {
      partials = [
        { mult: 1, type: 'triangle', amp: 0.14 * scale, decay: Math.max(0.14, durationSec * 0.75) },
        { mult: 3, type: 'sine', amp: 0.032 * scale, decay: Math.max(0.08, durationSec * 0.35) },
      ];
    } else if (timbre === 'funk') {
      partials = [
        { mult: 1, type: 'square', amp: 0.052 * scale, decay: Math.max(0.16, durationSec * 0.9) },
        { mult: 1, type: 'triangle', amp: 0.105 * scale, decay: Math.max(0.2, durationSec) },
      ];
    } else if (timbre === 'synth') {
      partials = [
        { mult: 1, type: 'sawtooth', amp: 0.072 * scale, decay: Math.max(0.18, durationSec) },
        { mult: 2, type: 'sine', amp: 0.038 * scale, decay: Math.max(0.14, durationSec * 0.7) },
      ];
    } else {
      partials = [
        { mult: 1, type: 'sawtooth', amp: 0.068 * scale, decay: Math.max(0.18, durationSec) },
        { mult: 1, type: 'triangle', amp: 0.095 * scale, decay: Math.max(0.22, durationSec * 1.05) },
      ];
    }
    partials.forEach((p) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = p.type;
      osc.frequency.setValueAtTime(freq * p.mult, startTime);
      g.gain.setValueAtTime(0.001, startTime);
      g.gain.linearRampToValueAtTime(p.amp, startTime + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, startTime + p.decay);
      osc.connect(g);
      g.connect(bgmState.filterNode);
      osc.start(startTime);
      osc.stop(startTime + p.decay + 0.03);
    });
  }

  function runBgmSchedulerTick() {
    if (!bgmState.isPlaying || !sharedAudioCtx) return;
    if (sharedAudioCtx.state !== 'running') return;

    const fallbackId = bgmState.activeCategory === 'christmas' ? 'builtin_christmas' : 'builtin_normal';
    const pattern = BGM_BUILTIN_PATTERNS[bgmState.activePatternId] || BGM_BUILTIN_PATTERNS[fallbackId];
    if (!pattern) return;
    const isSleighTrack = Boolean(pattern.useSleigh);
    const timbre = pattern.timbre || (isSleighTrack ? 'bell' : 'pop');
    const lookAheadSec = 0.22;

    while (bgmState.nextStepTime < sharedAudioCtx.currentTime + lookAheadSec) {
      const idx = bgmState.stepIndex % pattern.length;
      const when = bgmState.nextStepTime;

      if (pattern.kicks && pattern.kicks.has(idx)) scheduleBgmKick(sharedAudioCtx, when);
      if (pattern.snares && pattern.snares.has(idx)) scheduleBgmSnare(sharedAudioCtx, when);
      if (isSleighTrack) {
        if (pattern.sleighs && pattern.sleighs.has(idx)) scheduleBgmHiHat(sharedAudioCtx, when, true);
      } else if (pattern.hats && pattern.hats.has(idx)) {
        scheduleBgmHiHat(sharedAudioCtx, when, false);
      }

      const bassNote = pattern.bass?.[idx];
      if (bassNote) {
        scheduleBgmBassNote(sharedAudioCtx, bassNote, when, pattern.stepSec * 2.4);
      }
      const chordNotes = pattern.chords?.[idx];
      if (chordNotes) {
        scheduleBgmChordStab(sharedAudioCtx, chordNotes, when, pattern.stepSec * (isSleighTrack ? 3.2 : 4.2));
      }
      const melodyEvent = pattern.melody?.[idx];
      if (melodyEvent) {
        scheduleBgmLeadNote(sharedAudioCtx, melodyEvent.n, when, pattern.stepSec * melodyEvent.d, timbre, false);
        if (melodyEvent.h) {
          scheduleBgmLeadNote(sharedAudioCtx, melodyEvent.h, when, pattern.stepSec * melodyEvent.d, timbre, true);
        }
      }

      bgmState.nextStepTime += pattern.stepSec;
      const nextStep = bgmState.stepIndex + 1;
      if (nextStep >= pattern.length) {
        bgmState.stepIndex = 0;
        bgmState.loopCount += 1;
        const cyclesLimit = pattern.cyclesPerSong || 2;
        if (bgmState.loopCount >= cyclesLimit) {
          bgmState.loopCount = 0;
          if (bgmState.prefs.loopMode !== 'one') {
            if (bgmState.timerId) {
              clearInterval(bgmState.timerId);
              bgmState.timerId = null;
            }
            const delayMs = Math.max(80, Math.round((bgmState.nextStepTime - sharedAudioCtx.currentTime) * 1000));
            setTimeout(() => {
              if (bgmState.isPlaying && bgmState.prefs.enabled && bgmState.prefs.loopMode !== 'one') {
                stepBgmTrack(1);
              }
            }, delayMs);
            break;
          }
        }
      } else {
        bgmState.stepIndex = nextStep;
      }
    }
  }

  function stopSynthOnly() {
    if (bgmState.timerId) {
      clearInterval(bgmState.timerId);
      bgmState.timerId = null;
    }
    if (bgmState.masterGain && sharedAudioCtx) {
      try {
        const now = sharedAudioCtx.currentTime;
        bgmState.masterGain.gain.cancelScheduledValues(now);
        bgmState.masterGain.gain.setTargetAtTime(0.0001, now, 0.04);
      } catch (e) {
        // ignore
      }
    }
  }

  function stopCustomAudioOnly() {
    if (bgmState.audioEl) {
      try {
        bgmState.audioEl.pause();
      } catch (e) {
        // ignore
      }
    }
  }

  function stopYoutubeOnly() {
    bgmState.ytPendingTrack = null;
    if (bgmState.ytPlayer && bgmState.ytReady) {
      try {
        bgmState.ytPlayer.pauseVideo?.();
      } catch (e) {
        // ignore
      }
    }
  }

  function ensureYtApiLoaded() {
    if (global.YT && typeof global.YT.Player === 'function') {
      return Promise.resolve(global.YT);
    }
    if (bgmState.ytApiPromise) {
      return bgmState.ytApiPromise;
    }
    bgmState.ytApiPromise = new Promise((resolve, reject) => {
      const prevReady = global.onYouTubeIframeAPIReady;
      const timer = setTimeout(() => {
        reject(new Error('YouTube player timed out'));
      }, 12000);

      global.onYouTubeIframeAPIReady = () => {
        clearTimeout(timer);
        if (typeof prevReady === 'function') {
          try {
            prevReady();
          } catch (e) {
            // ignore
          }
        }
        resolve(global.YT);
      };

      if (!document.querySelector('script[src*="youtube.com/iframe_api"]')) {
        const s = document.createElement('script');
        s.src = 'https://www.youtube.com/iframe_api';
        s.async = true;
        s.onerror = () => {
          clearTimeout(timer);
          bgmState.ytApiPromise = null;
          reject(new Error('Unable to load YouTube player'));
        };
        document.head.appendChild(s);
      }
    });
    return bgmState.ytApiPromise;
  }

  function applyYtVolumeNow(player) {
    if (!player) return;
    const pct = Math.round(Math.min(1, Math.max(0, Number(bgmState.prefs.volume) || 0)) * 100);
    try {
      if (pct <= 0) {
        player.mute?.();
      } else {
        player.unMute?.();
        player.setVolume?.(pct);
      }
    } catch (e) {
      // ignore
    }
  }

  function playYoutubeTrack(track) {
    if (!track || (!track.ytVideoId && !track.ytPlaylistId)) return;
    bgmState.ytPendingTrack = track;

    const loadOnPlayer = (player) => {
      applyYtVolumeNow(player);
      if (bgmState.ytActiveTrackId === track.id) {
        try {
          player.playVideo?.();
          bgmState.isPlaying = true;
          bgmState.waitingForGesture = false;
          syncBgmPopoverUI();
          return;
        } catch (e) {
          // fallback to load
        }
      }
      bgmState.ytActiveTrackId = track.id;
      try {
        if (track.ytVideoId) {
          player.loadVideoById({ videoId: track.ytVideoId });
        } else if (track.ytPlaylistId) {
          player.loadPlaylist({ list: track.ytPlaylistId, listType: 'playlist', index: 0 });
        }
        bgmState.isPlaying = true;
        bgmState.waitingForGesture = false;
        syncBgmPopoverUI();
      } catch (e) {
        bgmState.isPlaying = false;
        bgmState.waitingForGesture = true;
        bindBgmAutoResumeGesture();
        syncBgmPopoverUI();
      }
    };

    if (bgmState.ytPlayer && bgmState.ytReady) {
      loadOnPlayer(bgmState.ytPlayer);
      return;
    }

    let host = document.getElementById('leyecoYtPlayerHost');
    if (!host && document.body) {
      host = document.createElement('div');
      host.id = 'leyecoYtPlayerHost';
      host.setAttribute('aria-hidden', 'true');
      host.style.cssText =
        'position:fixed;bottom:6px;right:6px;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:1;overflow:hidden;';
      const inner = document.createElement('div');
      inner.id = 'leyecoYtPlayerFrame';
      host.appendChild(inner);
      document.body.appendChild(host);
    }

    ensureYtApiLoaded()
      .then((YT) => {
        if (!bgmState.prefs.enabled) return;
        const pending = bgmState.ytPendingTrack || track;
        if (bgmState.ytPlayer && bgmState.ytReady) {
          loadOnPlayer(bgmState.ytPlayer);
          return;
        }
        const playerVars = {
          autoplay: 1,
          controls: 0,
          playsinline: 1,
          rel: 0,
          modestbranding: 1,
          enablejsapi: 1,
          origin: global.location.origin,
        };
        if (!pending.ytVideoId && pending.ytPlaylistId) {
          playerVars.listType = 'playlist';
          playerVars.list = pending.ytPlaylistId;
        }
        bgmState.ytActiveTrackId = pending.id;
        bgmState.ytPlayer = new YT.Player('leyecoYtPlayerFrame', {
          height: '2',
          width: '2',
          host: 'https://www.youtube-nocookie.com',
          videoId: pending.ytVideoId || undefined,
          playerVars,
          events: {
            onReady: (ev) => {
              bgmState.ytReady = true;
              applyYtVolumeNow(ev.target);
              if (bgmState.prefs.enabled) {
                try {
                  ev.target.playVideo();
                  bgmState.isPlaying = true;
                  bgmState.waitingForGesture = false;
                  syncBgmPopoverUI();
                } catch (e) {
                  bgmState.waitingForGesture = true;
                  bindBgmAutoResumeGesture();
                  syncBgmPopoverUI();
                }
              }
            },
            onStateChange: (ev) => {
              const YTState = global.YT?.PlayerState;
              if (!YTState) return;
              if (ev.data === YTState.PLAYING) {
                bgmState.isPlaying = true;
                bgmState.waitingForGesture = false;
                applyYtVolumeNow(ev.target);
                syncBgmPopoverUI();
              } else if (ev.data === YTState.PAUSED) {
                if (bgmState.isPlaying && !bgmState.prefs.enabled) {
                  bgmState.isPlaying = false;
                  syncBgmPopoverUI();
                }
              } else if (ev.data === YTState.ENDED) {
                if (!bgmState.prefs.enabled) return;
                const cat = resolveEffectiveBgmTrack(bgmState.prefs.mode);
                const list = getPlaylistForCategory(cat);
                if (bgmState.prefs.loopMode === 'one' || list.length <= 1) {
                  ev.target.seekTo?.(0, true);
                  ev.target.playVideo?.();
                } else {
                  stepBgmTrack(1);
                }
              }
            },
            onError: () => {
              bgmState.isPlaying = false;
              syncBgmPopoverUI();
              showHeadsUpNotification({
                title: 'YouTube Track Restricted',
                message: 'This YouTube link blocks embedded playback. Try another song link.',
                type: 'error',
                playSound: false,
                notifyDevice: false,
              });
            },
          },
        });
      })
      .catch(() => {
        bgmState.isPlaying = false;
        bgmState.waitingForGesture = false;
        syncBgmPopoverUI();
        showHeadsUpNotification({
          title: 'YouTube Unavailable',
          message: 'Could not connect to YouTube player right now. Check your internet connection.',
          type: 'error',
          playSound: false,
          notifyDevice: false,
        });
      });
  }

  function stopBgmPlayback(keepEnabledPref = false) {
    stopSynthOnly();
    stopCustomAudioOnly();
    stopYoutubeOnly();
    bgmState.isPlaying = false;
    bgmState.waitingForGesture = false;
    if (!keepEnabledPref) {
      bgmState.prefs.enabled = false;
      saveBgmPrefs(bgmState.prefs);
    }
    syncBgmPopoverUI();
  }

  function startBgmPlayback(fromUserGesture = false) {
    const cat = resolveEffectiveBgmTrack(bgmState.prefs.mode);
    bgmState.activeCategory = cat;

    const selected = getSelectedTrackForCategory(cat);
    if (!selected) {
      stopBgmPlayback(false);
      return;
    }

    bgmState.prefs.enabled = true;
    saveBgmPrefs(bgmState.prefs);

    if (!selected.isBuiltin && selected.sourceType === 'youtube') {
      stopSynthOnly();
      stopCustomAudioOnly();
      playYoutubeTrack(selected);
      return;
    }

    if (!selected.isBuiltin && selected.url) {
      stopSynthOnly();
      stopYoutubeOnly();
      const audio = ensureBgmAudioEl();
      if (bgmState.loadedCustomId !== selected.id || audio.src !== selected.url) {
        audio.src = selected.url;
        audio.currentTime = 0;
        bgmState.loadedCustomId = selected.id;
      }
      audio.volume = Math.min(1, Math.max(0, Number(bgmState.prefs.volume) || 0));
      const p = audio.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          bgmState.isPlaying = true;
          bgmState.waitingForGesture = false;
          syncBgmPopoverUI();
        }).catch(() => {
          bgmState.isPlaying = false;
          bgmState.waitingForGesture = true;
          bindBgmAutoResumeGesture();
          syncBgmPopoverUI();
        });
      } else {
        bgmState.isPlaying = true;
        bgmState.waitingForGesture = false;
        syncBgmPopoverUI();
      }
      return;
    }

    stopCustomAudioOnly();
    stopYoutubeOnly();
    const ctx = ensureBgmAudioGraph();
    if (!ctx) return;

    const beginLoop = () => {
      if (!bgmState.prefs.enabled) return;
      bgmState.waitingForGesture = false;
      bgmState.isPlaying = true;
      bgmState.activePatternId = selected.id;
      bgmState.stepIndex = 0;
      bgmState.loopCount = 0;
      bgmState.nextStepTime = ctx.currentTime + 0.05;
      applyBgmGainNow(bgmState.prefs.volume);
      if (bgmState.timerId) clearInterval(bgmState.timerId);
      bgmState.timerId = setInterval(runBgmSchedulerTick, 75);
      runBgmSchedulerTick();
      syncBgmPopoverUI();
    };

    if (ctx.state === 'running') {
      beginLoop();
    } else if (fromUserGesture) {
      ctx
        .resume()
        .then(() => {
          if (ctx.state === 'running') beginLoop();
        })
        .catch(() => {
          bgmState.waitingForGesture = true;
          bindBgmAutoResumeGesture();
          syncBgmPopoverUI();
        });
    } else {
      bgmState.waitingForGesture = true;
      bindBgmAutoResumeGesture();
      syncBgmPopoverUI();
    }
  }

  function bindBgmAutoResumeGesture() {
    if (bgmState.gestureBound) return;
    bgmState.gestureBound = true;
    const resumeHandler = () => {
      bgmState.gestureBound = false;
      const ctx = getSharedAudioContext();
      if (ctx) primeAudioContextSilentBuffer(ctx);
      if (bgmState.prefs.enabled && !bgmState.isPlaying) {
        startBgmPlayback(true);
      }
    };
    ['touchstart', 'touchend', 'pointerdown', 'keydown'].forEach((evtName) => {
      document.addEventListener(evtName, resumeHandler, { once: true, passive: true });
    });
  }

  function selectBgmTrack(trackId, autoPlay = true) {
    const cat = resolveEffectiveBgmTrack(bgmState.prefs.mode);
    if (!bgmState.prefs.selectedTrackIds) {
      bgmState.prefs.selectedTrackIds = { normal: 'builtin', christmas: 'builtin' };
    }
    bgmState.prefs.selectedTrackIds[cat] = trackId;
    saveBgmPrefs(bgmState.prefs);
    if (autoPlay) {
      startBgmPlayback(true);
    } else {
      syncBgmPopoverUI();
    }
    renderBgmTrackList();
  }

  function stepBgmTrack(delta) {
    const cat = resolveEffectiveBgmTrack(bgmState.prefs.mode);
    const list = getPlaylistForCategory(cat);
    if (!list.length) return;
    const current = getSelectedTrackForCategory(cat);
    if (list.length === 1) {
      if (list[0].sourceType === 'youtube' && bgmState.ytPlayer && bgmState.ytReady) {
        bgmState.ytPlayer.seekTo?.(0, true);
        if (bgmState.prefs.enabled) bgmState.ytPlayer.playVideo?.();
      } else if (bgmState.audioEl && !list[0].isBuiltin) {
        bgmState.audioEl.currentTime = 0;
        if (bgmState.prefs.enabled) bgmState.audioEl.play().catch(() => {});
      }
      return;
    }

    if (bgmState.prefs.shuffle) {
      if (delta < 0 && bgmState.shuffleHistory.length) {
        while (bgmState.shuffleHistory.length) {
          const prevId = bgmState.shuffleHistory.pop();
          const prevTrack = list.find((t) => t.id === prevId && t.id !== current?.id);
          if (prevTrack) {
            selectBgmTrack(prevTrack.id, true);
            return;
          }
        }
      }
      if (current?.id) {
        bgmState.shuffleHistory.push(current.id);
        if (bgmState.shuffleHistory.length > 25) bgmState.shuffleHistory.shift();
      }
      const candidates = list.filter((t) => t.id !== current?.id);
      const picked = candidates[Math.floor(Math.random() * candidates.length)] || list[0];
      selectBgmTrack(picked.id, true);
      return;
    }

    const curIdx = Math.max(0, list.findIndex((t) => t.id === current?.id));
    const nextIdx = (curIdx + delta + list.length) % list.length;
    selectBgmTrack(list[nextIdx].id, true);
  }

  function toggleBgmLoopMode() {
    const nextMode = bgmState.prefs.loopMode === 'one' ? 'all' : 'one';
    bgmState.prefs.loopMode = nextMode;
    if (nextMode === 'one') {
      bgmState.prefs.shuffle = false;
    }
    saveBgmPrefs(bgmState.prefs);
    syncBgmPopoverUI();
  }

  function toggleBgmShuffle() {
    const nextShuffle = !bgmState.prefs.shuffle;
    bgmState.prefs.shuffle = nextShuffle;
    if (nextShuffle && bgmState.prefs.loopMode === 'one') {
      bgmState.prefs.loopMode = 'all';
    }
    bgmState.shuffleHistory = [];
    saveBgmPrefs(bgmState.prefs);
    syncBgmPopoverUI();
  }

  async function handleAddBgmMusicFiles(fileList) {
    const rawFiles = Array.from(fileList || []);
    const files = rawFiles.filter(
      (f) =>
        f &&
        (f.type.startsWith('audio/') ||
          f.type.startsWith('video/') ||
          /\.(mp3|wav|ogg|m4a|aac|flac|opus|wma|mp4|mov|m4v|webm|mkv|3gp|avi)$/i.test(f.name || ''))
    );
    if (!files.length) {
      if (rawFiles.length && typeof showHeadsUpNotification === 'function') {
        showHeadsUpNotification({
          title: 'Unsupported File',
          message: 'Please select a music or video file (MP3, M4A, WAV, MP4, MOV, etc.).',
          type: 'error',
          playSound: false,
          notifyDevice: false,
        });
      }
      return;
    }
    const cat = resolveEffectiveBgmTrack(bgmState.prefs.mode);
    let firstAddedId = null;
    let firstAddedKind = 'audio';
    let firstAddedName = '';

    for (const file of files) {
      const isVideo =
        file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|3gp|avi)$/i.test(file.name || '');
      const sourceKind = isVideo ? 'video' : 'audio';
      const targetTab = isVideo ? 'video' : 'music';
      const id = `bgm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const cleanName = cleanTrackFileName(file.name);
      const record = {
        id,
        category: targetTab,
        name: cleanName,
        sourceKind,
        type: file.type || (isVideo ? 'video/mp4' : 'audio/mpeg'),
        blob: file,
        addedAt: Date.now(),
      };
      try {
        await saveBgmTrackToDb(record);
      } catch (err) {
        // Fallback in-memory playback even if IndexedDB quota is restricted
      }
      const url = URL.createObjectURL(file);
      bgmState.customTracks.push({
        id: record.id,
        category: targetTab,
        name: record.name,
        sourceKind,
        blob: record.blob,
        url,
        addedAt: record.addedAt,
      });
      if (!firstAddedId) {
        firstAddedId = record.id;
        firstAddedKind = sourceKind;
        firstAddedName = record.name;
      }
    }

    if (firstAddedId) {
      const targetMode = firstAddedKind === 'video' ? 'video' : 'music';
      bgmState.prefs.mode = targetMode;
      bgmState.activeCategory = targetMode;
      if (!bgmState.prefs.selectedTrackIds) {
        bgmState.prefs.selectedTrackIds = getDefaultBgmPrefs().selectedTrackIds;
      }
      bgmState.prefs.selectedTrackIds[targetMode] = firstAddedId;
      saveBgmPrefs(bgmState.prefs);
      startBgmPlayback(true);
      if (typeof showHeadsUpNotification === 'function') {
        const tabLabel = targetMode === 'video' ? 'Video Audio' : 'My Music';
        showHeadsUpNotification({
          title: targetMode === 'video' ? 'Video Audio Added' : 'Music Added',
          message:
            files.length > 1
              ? `${files.length} tracks added to ${tabLabel}.`
              : `Playing "${firstAddedName}" (${tabLabel}).`,
          type: 'success',
          playSound: false,
          notifyDevice: false,
        });
      }
    } else {
      renderBgmTrackList();
      syncBgmPopoverUI();
    }
  }

  async function removeCustomBgmTrack(trackId) {
    const idx = bgmState.customTracks.findIndex((t) => t.id === trackId);
    if (idx === -1) return;
    const [removed] = bgmState.customTracks.splice(idx, 1);
    if (removed?.blob && removed?.url) {
      try {
        URL.revokeObjectURL(removed.url);
      } catch (e) {
        // ignore
      }
    }
    try {
      await deleteBgmTrackFromDb(trackId);
    } catch (e) {
      // ignore
    }
    if (
      removed &&
      !removed.blob &&
      (removed.sourceType === 'youtube' || removed.sourceType === 'stream') &&
      typeof global.LeyecoFirebaseSDK?.deleteUserBgmTrack === 'function' &&
      getActiveBgmOwnerUid()
    ) {
      global.LeyecoFirebaseSDK.deleteUserBgmTrack(trackId).catch(() => {});
    }
    const tab = removed.sourceKind === 'video' ? 'video' : 'music';
    const remaining = getPlaylistForCategory(tab);
    const wasSelected = bgmState.prefs.selectedTrackIds?.[tab] === trackId;
    if (wasSelected) {
      bgmState.prefs.selectedTrackIds[tab] = remaining[0]?.id || '';
      saveBgmPrefs(bgmState.prefs);
      if (resolveEffectiveBgmTrack(bgmState.prefs.mode) === tab) {
        if (remaining.length && bgmState.prefs.enabled) {
          startBgmPlayback(true);
        } else {
          stopBgmPlayback(false);
        }
      }
    }
    renderBgmTrackList();
    syncBgmPopoverUI();
  }

  function setBgmMode(mode, autoPlay = true) {
    if (!['normal', 'christmas', 'music', 'video'].includes(mode)) return;
    bgmState.prefs.mode = mode;
    bgmState.activeCategory = mode;
    const list = getPlaylistForCategory(mode);
    saveBgmPrefs(bgmState.prefs);

    if (!list.length) {
      // Tab has no uploaded tracks yet — stop previous tab's sound cleanly so only this tab's state is shown
      stopBgmPlayback(false);
      renderBgmTrackList();
      syncBgmPopoverUI();
      return;
    }

    if (autoPlay && !bgmState.prefs.enabled) {
      bgmState.prefs.enabled = true;
      saveBgmPrefs(bgmState.prefs);
    }

    if (bgmState.prefs.enabled) {
      startBgmPlayback(true);
    } else {
      syncBgmPopoverUI();
    }
    renderBgmTrackList();
  }

  function setBgmVolume(volume01) {
    const clamped = Math.min(1, Math.max(0, Number(volume01) || 0));
    bgmState.prefs.volume = clamped;
    if (clamped > 0.02) {
      bgmState.lastNonZeroVolume = clamped;
    }
    saveBgmPrefs(bgmState.prefs);
    applyBgmGainNow(clamped);
    syncBgmPopoverUI();
  }

  async function openBgmMediaPicker(kind) {
    const isVideo = kind === 'video';
    const isAndroid = /Android/i.test(navigator.userAgent || '');

    const isTopLevel = (() => {
      try {
        return window.self === window.top;
      } catch (e) {
        return false;
      }
    })();

    // Desktop Chromium browsers (top-level): File System Access API jumps directly to the Music / Videos folder
    if (!isAndroid && isTopLevel && typeof window.showOpenFilePicker === 'function') {
      try {
        const handles = await window.showOpenFilePicker({
          id: isVideo ? 'leyeco_bgm_videos' : 'leyeco_bgm_music',
          startIn: isVideo ? 'videos' : 'music',
          multiple: true,
          excludeAcceptAllOption: false,
          types: isVideo
            ? [
                {
                  description: 'Video Files',
                  accept: {
                    'video/*': ['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.3gp', '.avi'],
                  },
                },
              ]
            : [
                {
                  description: 'Music & Audio Files',
                  accept: {
                    'audio/*': ['.mp3', '.m4a', '.wav', '.ogg', '.aac', '.flac', '.opus', '.wma'],
                  },
                },
              ],
        });
        if (handles && handles.length) {
          const pickedFiles = await Promise.all(handles.map((h) => h.getFile()));
          await handleAddBgmMusicFiles(pickedFiles);
        }
        return;
      } catch (err) {
        // User cancelled the native picker — do not open a second dialog
        if (err && (err.name === 'AbortError' || err.name === 'NotAllowedError')) {
          return;
        }
        // Fallback to <input type="file"> when blocked in iframe or unsupported
      }
    }

    const inputEl = document.getElementById(isVideo ? 'bgmVideoInput' : 'bgmFileInput');
    if (!inputEl) return;

    // On Android, omitting `multiple` on pure `accept="audio/*"` sends a single-pick ACTION_GET_CONTENT
    // intent so OEM Audio/Sound/Music pickers can respond instead of locking into multi-select Recent.
    if (!isVideo && isAndroid) {
      inputEl.removeAttribute('multiple');
    } else {
      inputEl.setAttribute('multiple', '');
    }
    inputEl.click();
  }

  function parseMusicLinkInput(rawInput) {
    const trimmed = String(rawInput || '').trim();
    if (!trimmed) return null;

    let parsedUrl;
    try {
      parsedUrl = new URL(trimmed);
    } catch {
      return null;
    }
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      return null;
    }

    const host = parsedUrl.hostname.toLowerCase();
    const isYoutubeHost =
      host === 'youtu.be' ||
      host === 'youtube.com' ||
      host.endsWith('.youtube.com');

    if (isYoutubeHost) {
      let videoId = '';
      let playlistId = String(parsedUrl.searchParams.get('list') || '').trim();

      if (host === 'youtu.be') {
        videoId = parsedUrl.pathname.replace(/^\/+/, '').split('/')[0] || '';
      } else {
        const vParam = String(parsedUrl.searchParams.get('v') || '').trim();
        if (vParam) {
          videoId = vParam;
        } else {
          const parts = parsedUrl.pathname.replace(/^\/+/, '').split('/');
          if (['shorts', 'live', 'embed', 'v'].includes(parts[0]) && parts[1]) {
            videoId = parts[1];
          }
        }
      }

      if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) videoId = '';
      if (!/^[A-Za-z0-9_-]{6,64}$/.test(playlistId)) playlistId = '';

      if (videoId || playlistId) {
        return {
          sourceType: 'youtube',
          externalUrl: trimmed,
          ytVideoId: videoId,
          ytPlaylistId: playlistId,
        };
      }
      return null;
    }

    return {
      sourceType: 'stream',
      externalUrl: trimmed,
      ytVideoId: '',
      ytPlaylistId: '',
    };
  }

  async function fetchYoutubeTrackTitle(videoId, playlistId) {
    if (!videoId && !playlistId) return '';
    try {
      const params = new URLSearchParams();
      if (videoId) params.set('v', videoId);
      if (playlistId) params.set('list', playlistId);
      const resp = await fetch(`/api/media/yt-meta?${params.toString()}`);
      if (!resp.ok) return '';
      const data = await resp.json();
      if (data && data.title) {
        return data.author ? `${data.title} — ${data.author}` : data.title;
      }
    } catch {
      // ignore metadata lookup failure
    }
    return '';
  }

  function ensureBgmLinkModal() {
    let modal = document.getElementById('bgmLinkModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'bgmLinkModal';
    modal.className = 'global-settings-backdrop hidden no-print';
    modal.innerHTML = `
      <div class="global-settings-dialog bgm-link-dialog" role="dialog" aria-modal="true" aria-labelledby="bgmLinkModalTitle">
        <div class="leyeco-pwa-guide-head">
          <div class="bgm-link-emblem" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 18V5l12-2v13"></path>
              <circle cx="6" cy="18" r="3"></circle>
              <circle cx="18" cy="16" r="3"></circle>
            </svg>
          </div>
          <div>
            <h3 id="bgmLinkModalTitle">Connect YT Music / Link</h3>
            <p class="leyeco-pwa-guide-sub">Paste any YouTube Music, YouTube, or direct MP3 link — saved to your cloud account.</p>
          </div>
          <button type="button" id="bgmLinkCloseBtn" class="leyeco-headsup-close" aria-label="Close" title="Close">&#10005;</button>
        </div>

        <div class="bgm-link-quick-apps">
          <a href="https://music.youtube.com" target="_blank" rel="noopener noreferrer" class="bgm-quick-app-link is-ytm">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2"></circle>
              <polygon points="10 8 16 12 10 16 10 8"></polygon>
            </svg>
            <span>Open YT Music</span>
          </a>
          <a href="https://www.youtube.com" target="_blank" rel="noopener noreferrer" class="bgm-quick-app-link is-yt">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="2" y="5" width="20" height="14" rx="4"></rect>
              <polygon points="10 9 15 12 10 15 10 9" fill="currentColor" stroke="none"></polygon>
            </svg>
            <span>Open YouTube</span>
          </a>
        </div>

        <form id="bgmLinkForm" class="bgm-link-form">
          <label for="bgmLinkUrlInput" class="bgm-link-label">Music / Video Link</label>
          <input
            type="url"
            id="bgmLinkUrlInput"
            class="bgm-link-input"
            placeholder="https://music.youtube.com/watch?v=..."
            autocomplete="off"
            required
          />

          <label for="bgmLinkTitleInput" class="bgm-link-label">Track Name <small>(Optional — auto-detected)</small></label>
          <input
            type="text"
            id="bgmLinkTitleInput"
            class="bgm-link-input"
            placeholder="e.g. Chill Office Mix"
            maxlength="120"
            autocomplete="off"
          />

          <div class="bgm-link-actions">
            <button type="button" id="bgmLinkCancelBtn" class="ghost-3d-btn">Cancel</button>
            <button type="submit" id="bgmLinkSaveBtn" class="primary-3d-btn">Add &amp; Play</button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(modal);

    const closeModal = () => modal.classList.add('hidden');
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
    modal.querySelector('#bgmLinkCloseBtn')?.addEventListener('click', closeModal);
    modal.querySelector('#bgmLinkCancelBtn')?.addEventListener('click', closeModal);

    modal.querySelector('#bgmLinkForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const urlInput = modal.querySelector('#bgmLinkUrlInput');
      const titleInput = modal.querySelector('#bgmLinkTitleInput');
      const saveBtn = modal.querySelector('#bgmLinkSaveBtn');
      const rawUrl = String(urlInput?.value || '').trim();
      const parsed = parseMusicLinkInput(rawUrl);

      if (!parsed) {
        showHeadsUpNotification({
          title: 'Invalid Music Link',
          message: 'Please paste a valid YouTube, YouTube Music, or audio stream link.',
          type: 'error',
          playSound: false,
          notifyDevice: false,
        });
        return;
      }

      if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.textContent = 'Connecting...';
      }

      let trackTitle = String(titleInput?.value || '').trim();
      if (!trackTitle && parsed.sourceType === 'youtube') {
        trackTitle = await fetchYoutubeTrackTitle(parsed.ytVideoId, parsed.ytPlaylistId);
      }
      if (!trackTitle) {
        if (parsed.sourceType === 'youtube') {
          trackTitle = parsed.ytPlaylistId && !parsed.ytVideoId ? 'YouTube Music Playlist' : 'YouTube Music Track';
        } else {
          try {
            const pathSeg = new URL(parsed.externalUrl).pathname.split('/').pop() || '';
            trackTitle = cleanTrackFileName(decodeURIComponent(pathSeg));
          } catch {
            trackTitle = 'Online Music Stream';
          }
        }
      }

      const targetTab = modal.dataset.targetTab === 'video' ? 'video' : 'music';
      const sourceKind = targetTab === 'video' ? 'video' : 'audio';
      const ownerUid = getActiveBgmOwnerUid();
      const record = {
        id: `bgm_link_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        category: targetTab,
        name: trackTitle,
        sourceKind,
        sourceType: parsed.sourceType,
        externalUrl: parsed.externalUrl,
        ytVideoId: parsed.ytVideoId,
        ytPlaylistId: parsed.ytPlaylistId,
        addedAt: Date.now(),
        ownerUid,
        syncedToCloud: false,
      };

      if (ownerUid && typeof global.LeyecoFirebaseSDK?.saveUserBgmTrack === 'function') {
        try {
          const cloudSaved = await global.LeyecoFirebaseSDK.saveUserBgmTrack(record);
          if (cloudSaved) {
            record.syncedToCloud = true;
          }
        } catch (_err) {
          // Keep local copy even if cloud save fails
        }
      }

      try {
        await saveBgmTrackToDb(record);
      } catch {
        // fallback in-memory if IndexedDB unavailable
      }

      bgmState.customTracks.push({
        id: record.id,
        category: targetTab,
        name: record.name,
        sourceKind,
        sourceType: parsed.sourceType,
        blob: null,
        url: parsed.externalUrl,
        externalUrl: parsed.externalUrl,
        ytVideoId: parsed.ytVideoId,
        ytPlaylistId: parsed.ytPlaylistId,
        addedAt: record.addedAt,
        ownerUid: record.ownerUid,
        syncedToCloud: record.syncedToCloud,
      });

      bgmState.prefs.mode = targetTab;
      bgmState.activeCategory = targetTab;
      if (!bgmState.prefs.selectedTrackIds) {
        bgmState.prefs.selectedTrackIds = getDefaultBgmPrefs().selectedTrackIds;
      }
      bgmState.prefs.selectedTrackIds[targetTab] = record.id;
      saveBgmPrefs(bgmState.prefs);

      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Add & Play';
      }
      if (urlInput) urlInput.value = '';
      if (titleInput) titleInput.value = '';
      closeModal();

      startBgmPlayback(true);
      showHeadsUpNotification({
        title: parsed.sourceType === 'youtube' ? 'YT Music Connected' : 'Music Link Added',
        message: record.syncedToCloud
          ? `Playing "${record.name}" (Saved to cloud).`
          : `Playing "${record.name}".`,
        type: 'success',
        playSound: false,
        notifyDevice: false,
      });
    });

    return modal;
  }

  function openBgmLinkModal(kind = 'music') {
    const modal = ensureBgmLinkModal();
    modal.dataset.targetTab = kind === 'video' ? 'video' : 'music';
    const titleEl = modal.querySelector('#bgmLinkModalTitle');
    if (titleEl) {
      titleEl.textContent = kind === 'video' ? 'Add YouTube / Video Link' : 'Connect YT Music / Link';
    }
    closeBgmPopoverImmediately(true);
    modal.classList.remove('hidden');
    setTimeout(() => {
      modal.querySelector('#bgmLinkUrlInput')?.focus();
    }, 60);
  }

  function toggleBgmEnabled() {
    const cat = resolveEffectiveBgmTrack(bgmState.prefs.mode);
    const list = getPlaylistForCategory(cat);
    if (!list.length) {
      // Clicking Play on an empty My Music or Video Audio tab opens the YT / Music Link connector
      if (cat === 'video') {
        openBgmLinkModal('video');
      } else if (cat === 'music') {
        openBgmLinkModal('music');
      }
      return;
    }
    if (bgmState.prefs.enabled && bgmState.isPlaying) {
      stopBgmPlayback(false);
    } else {
      if (bgmState.prefs.volume <= 0.01) {
        bgmState.prefs.volume = bgmState.lastNonZeroVolume || 0.45;
      }
      startBgmPlayback(true);
    }
  }

  function syncBgmForThemeChange() {
    syncBgmPopoverUI();
  }

  function renderBgmTrackList() {
    const listEl = document.getElementById('bgmTrackList');
    if (!listEl) return;
    const cat = resolveEffectiveBgmTrack(bgmState.prefs.mode);
    const list = getPlaylistForCategory(cat);
    const selected = getSelectedTrackForCategory(cat);

    const rowsHtml = list
      .map((item) => {
        const isActive = Boolean(selected && item.id === selected.id);
        const ytTag = item.sourceType === 'youtube' ? '<span class="bgm-yt-badge">YT</span>' : '';
        return `
          <div class="bgm-track-row${isActive ? ' active' : ''}" data-bgm-track-id="${escapeHtml(item.id)}">
            <button type="button" class="bgm-track-select-btn" data-bgm-select-id="${escapeHtml(item.id)}" title="${escapeHtml(item.name)}">
              <span class="bgm-track-icon" aria-hidden="true">
                ${
                  isActive && bgmState.isPlaying
                    ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="9" width="3.5" height="11" rx="1"/><rect x="10.2" y="4" width="3.5" height="16" rx="1"/><rect x="16.5" y="12" width="3.5" height="8" rx="1"/></svg>'
                    : '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>'
                }
              </span>
              <span class="bgm-track-name">${escapeHtml(item.name)}</span>
              ${ytTag}
            </button>
            ${
              item.isBuiltin
                ? ''
                : `<button type="button" class="bgm-track-del-btn" data-bgm-del-id="${escapeHtml(item.id)}" aria-label="Remove track" title="Remove">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <polyline points="3 6 5 6 21 6"></polyline>
                      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
                      <path d="M10 11v6"></path>
                      <path d="M14 11v6"></path>
                    </svg>
                  </button>`
            }
          </div>
        `;
      })
      .join('');

    let addRowHtml = '';
    if (cat === 'music' || cat === 'video') {
      const actionAttr = cat === 'video' ? 'video' : 'music';
      const fileLabel = cat === 'video' ? 'Add Video' : 'Add File';
      const linkLabel = 'YT / Link';
      addRowHtml = `
        <div class="bgm-add-actions-row">
          <button type="button" class="bgm-add-inline-btn is-yt-link" data-bgm-add-link="${actionAttr}" title="Connect YouTube / YT Music Link" aria-label="Connect YouTube / YT Music Link">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
              <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
            </svg>
            <span>${linkLabel}</span>
          </button>
          <button type="button" class="bgm-add-inline-btn" data-bgm-add-kind="${actionAttr}" title="${fileLabel} from device" aria-label="${fileLabel} from device">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="12" y1="5" x2="12" y2="19"></line>
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
            <span>${fileLabel}</span>
          </button>
        </div>
      `;
    }

    listEl.innerHTML = rowsHtml + addRowHtml;
  }

  function syncBgmPopoverUI() {
    const btn = document.getElementById('popoverMusicBtn') || document.getElementById('bgmMenuBtn');
    const playBtn = document.getElementById('bgmPlayPauseBtn');
    const slider = document.getElementById('bgmVolumeSlider');
    const volText = document.getElementById('bgmVolumeValue');
    const muteBtn = document.getElementById('bgmMuteBtn');
    const statusText = document.getElementById('bgmNowPlayingText');
    const eqWrap = document.getElementById('bgmEqBars');
    const cat = resolveEffectiveBgmTrack(bgmState.prefs.mode);
    const selected = getSelectedTrackForCategory(cat);
    const volPct = Math.round((bgmState.prefs.volume || 0) * 100);
    const activePlaying = Boolean(bgmState.prefs.enabled && bgmState.isPlaying && volPct > 0);

    if (btn) {
      btn.classList.toggle('is-playing', activePlaying);
      btn.setAttribute('data-bgm-track', cat);
    }
    if (playBtn) {
      const playingNow = Boolean(bgmState.prefs.enabled && bgmState.isPlaying);
      playBtn.classList.toggle('is-on', playingNow);
      playBtn.setAttribute('aria-pressed', String(playingNow));
      playBtn.setAttribute('title', playingNow ? 'Pause' : 'Play');
      playBtn.setAttribute('aria-label', playingNow ? 'Pause' : 'Play');
      playBtn.innerHTML = playingNow
        ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4.5" height="16" rx="1.2"/><rect x="13.5" y="4" width="4.5" height="16" rx="1.2"/></svg>'
        : '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
    }
    document.querySelectorAll('.bgm-mode-icon-btn[data-bgm-mode]').forEach((mBtn) => {
      const m = mBtn.getAttribute('data-bgm-mode');
      const isSelected = m === cat;
      mBtn.classList.toggle('active', isSelected);
      mBtn.setAttribute('aria-pressed', String(isSelected));
    });
    if (slider && Number(slider.value) !== volPct) {
      slider.value = String(volPct);
    }
    if (volText) {
      volText.textContent = `${volPct}%`;
    }
    if (muteBtn) {
      muteBtn.classList.toggle('is-muted', volPct === 0);
      muteBtn.setAttribute('aria-label', volPct === 0 ? 'Unmute' : 'Mute');
      muteBtn.setAttribute('title', volPct === 0 ? 'Unmute' : 'Mute');
    }
    const shuffleBtn = document.getElementById('bgmShuffleBtn');
    const loopBtn = document.getElementById('bgmLoopModeBtn');
    if (shuffleBtn) {
      const isShuffleOn = Boolean(bgmState.prefs.shuffle);
      shuffleBtn.classList.toggle('is-active', isShuffleOn);
      shuffleBtn.setAttribute('aria-pressed', String(isShuffleOn));
      shuffleBtn.setAttribute('title', isShuffleOn ? 'Shuffle / Rumble: ON' : 'Shuffle / Rumble: OFF');
      shuffleBtn.setAttribute('aria-label', isShuffleOn ? 'Shuffle On' : 'Shuffle Off');
    }
    if (loopBtn) {
      const isRepeatOne = bgmState.prefs.loopMode === 'one';
      loopBtn.classList.toggle('is-repeat-one', isRepeatOne);
      loopBtn.classList.toggle('is-repeat-all', !isRepeatOne);
      loopBtn.setAttribute('aria-pressed', String(isRepeatOne));
      loopBtn.setAttribute(
        'title',
        isRepeatOne ? 'Repeat One' : 'Play All (Sequential)'
      );
      loopBtn.setAttribute(
        'aria-label',
        isRepeatOne ? 'Repeat One Track' : 'Play All Tracks Sequentially'
      );
      loopBtn.innerHTML = isRepeatOne
        ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="17 2 21 6 17 10"></polyline>
            <path d="M3 11V9a4 4 0 0 1 4-4h14"></path>
            <polyline points="7 22 3 18 7 14"></polyline>
            <path d="M21 13v2a4 4 0 0 1-4 4H3"></path>
            <path d="M11 10h1.5v5"></path>
          </svg>`
        : `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="17 2 21 6 17 10"></polyline>
            <path d="M3 11V9a4 4 0 0 1 4-4h14"></path>
            <polyline points="7 22 3 18 7 14"></polyline>
            <path d="M21 13v2a4 4 0 0 1-4 4H3"></path>
          </svg>`;
    }
    if (eqWrap) {
      eqWrap.classList.toggle('is-active', activePlaying);
    }
    if (statusText) {
      const emptyLabel =
        cat === 'video' ? 'No video audio yet' : cat === 'music' ? 'No added music yet' : 'Paused';
      const songTitle = selected?.name || emptyLabel;
      if (!selected) {
        statusText.textContent = emptyLabel;
      } else if (!bgmState.prefs.enabled) {
        statusText.textContent = songTitle;
      } else if (bgmState.waitingForGesture) {
        statusText.textContent = `Tap to play • ${songTitle}`;
      } else if (volPct === 0) {
        statusText.textContent = `Muted • ${songTitle}`;
      } else {
        statusText.textContent = songTitle;
      }
    }
    renderBgmTrackList();
  }

  window.addEventListener('beforeunload', () => {
    stopSynthOnly();
    stopCustomAudioOnly();
    stopYoutubeOnly();
    bgmState.customTracks.forEach((t) => {
      if (t.blob && t.url) URL.revokeObjectURL(t.url);
    });
  });

  /* --------------------------------------------------------------------------
   * Role-Based Portal Access Matrix & Server/Client Session Guard
   * ----------------------------------------------------------------------- */
  const PORTAL_ROLE_GUARD_RULES = [
    { match: '/admin/dashboard.html', allowed: ['admin', 'super_admin'] },
    { match: '/requestor/dashboard.html', allowed: ['requestor', 'requester'] },
    { match: '/approvals/dept_head.html', allowed: ['department head', 'depthead', 'approver'] },
    { match: '/approvals/warehouse_check.html', allowed: ['warehouse head', 'warehouse section head', 'warehousecheck'] },
    { match: '/approvals/budget_officer.html', allowed: ['budget officer', 'budget'] },
    { match: '/approvals/auditor.html', allowed: ['internal auditor', 'auditor'] },
    { match: '/approvals/general_manager.html', allowed: ['general manager', 'gm'] },
    { match: '/bac/abstract.html', allowed: ['bac member', 'bac member 2', 'bac vice-chairperson', 'bac vice -chairperson', 'bac chairperson', 'bac'] },
    { match: '/bac/canvassing.html', allowed: ['bac secretary', 'bac_secretary'] },
    { match: '/supplier/dashboard.html', allowed: ['supplier'] },
  ];

  function getPortalRedirectForRole(role) {
    const norm = String(role || '').trim().toLowerCase();
    if (norm === 'admin' || norm === 'super_admin') return '../admin/dashboard.html';
    if (norm === 'department head' || norm === 'depthead' || norm === 'approver') return '../approvals/dept_head.html';
    if (norm === 'warehouse head' || norm === 'warehouse section head' || norm === 'warehousecheck') return '../approvals/warehouse_check.html';
    if (norm === 'budget officer' || norm === 'budget') return '../approvals/budget_officer.html';
    if (norm === 'internal auditor' || norm === 'auditor') return '../approvals/auditor.html';
    if (norm === 'general manager' || norm === 'gm') return '../approvals/general_manager.html';
    if (
      norm === 'bac' ||
      norm === 'bac member' ||
      norm === 'bac member 2' ||
      norm === 'bac vice-chairperson' ||
      norm === 'bac vice -chairperson' ||
      norm === 'bac chairperson'
    ) {
      return '../bac/abstract.html';
    }
    if (norm === 'supplier') {
      return '../supplier/dashboard.html';
    }
    if (
      norm === 'bac secretary' ||
      norm === 'bac_secretary'
    ) {
      return '../bac/canvassing.html';
    }
    return '../requestor/dashboard.html';
  }

  function findCurrentPortalRule() {
    const path = (window.location.pathname || '').replaceAll('\\', '/').toLowerCase();
    return PORTAL_ROLE_GUARD_RULES.find((r) => path.endsWith(r.match)) || null;
  }

  function isRoleAllowedOnPath(userOrRole, pathStr) {
    const cleanPath = String(pathStr || '').replaceAll('\\', '/').toLowerCase();
    const rule = PORTAL_ROLE_GUARD_RULES.find((r) => cleanPath.endsWith(r.match)) || null;
    if (!rule) return true;
    const rolesToCheck = [];
    if (userOrRole && typeof userOrRole === 'object') {
      if (Array.isArray(userOrRole.roles)) {
        userOrRole.roles.forEach((r) => {
          if (r) rolesToCheck.push(String(r).trim().toLowerCase());
        });
      }
      if (userOrRole.role) rolesToCheck.push(String(userOrRole.role).trim().toLowerCase());
      const sec = userOrRole.secondary_role || userOrRole.secondaryRole;
      if (sec) rolesToCheck.push(String(sec).trim().toLowerCase());
    } else {
      const norm = String(userOrRole || '').trim().toLowerCase();
      if (norm) rolesToCheck.push(norm);
      const cached = readCachedSessionUser();
      if (Array.isArray(cached?.roles)) {
        cached.roles.forEach((r) => {
          if (r) rolesToCheck.push(String(r).trim().toLowerCase());
        });
      }
      const sec = cached?.secondary_role || cached?.secondaryRole;
      if (sec) rolesToCheck.push(String(sec).trim().toLowerCase());
    }
    if (!rolesToCheck.length) return false;
    return rolesToCheck.some((r) => rule.allowed.includes(r));
  }

  function isRoleAllowedOnCurrentPortal(userOrRole) {
    return isRoleAllowedOnPath(userOrRole, window.location.pathname || '');
  }

  function readCachedSessionUser() {
    if (sessionUserCache && typeof sessionUserCache === 'object') {
      const roleTrimmed = String(sessionUserCache.role || '').trim();
      const statusNorm = String(sessionUserCache.status || 'active').trim().toLowerCase();
      if (!roleTrimmed || statusNorm !== 'active') return null;
      return sessionUserCache;
    }
    return null;
  }

  function rejectUnsignedToLogin() {
    sessionUserCache = null;
    try {
      localStorage.removeItem(CURRENT_USER_KEY);
      localStorage.removeItem('leyeco_firebase_session_v1');
      sessionStorage.removeItem(SESSION_SIG_VERIFIED_KEY);
      sessionStorage.removeItem(SESSION_SIG_GATE_PENDING_KEY);
      sessionStorage.removeItem(SESSION_LOGIN_ID_KEY);
      sessionStorage.removeItem('leyeco_session_login_sig_v1');
      global.LeyecoRequisitionStore?.clearSessionLoginSignature?.();
    } catch (e) {
      // ignore
    }
    window.location.replace('../auth/index.html?auth=sig_required');
  }

  function evaluateLoginSignatureGate(_userObj) {
    try {
      sessionStorage.removeItem(SESSION_SIG_GATE_PENDING_KEY);
    } catch (_e) {
      // ignore
    }
    return 'verified';
  }

  async function enforcePortalSessionGuard() {
    const rule = findCurrentPortalRule();
    if (!rule) return;

    const cachedUser = readCachedSessionUser();

    // Immediate client check before full paint
    if (!cachedUser) {
      document.documentElement.style.visibility = 'hidden';
    } else if (!isRoleAllowedOnCurrentPortal(cachedUser)) {
      window.location.replace(getPortalRedirectForRole(cachedUser.role));
      return;
    } else if (evaluateLoginSignatureGate(cachedUser) === 'reject') {
      document.documentElement.style.visibility = 'hidden';
      rejectUnsignedToLogin();
      return;
    }

    try {
      const res = await window.LeyecoData.fetch('auth/session', {
        method: 'GET',
        cache: 'no-store',
      });
      const contentType = res.headers.get('content-type') || '';

      if (res.ok && contentType.includes('application/json')) {
        const data = await res.json();

        if (data.success && data.authenticated && data.user) {
          let activeLoginSessId = cachedUser?.loginSessionId || data.user?.loginSessionId || undefined;
          if (!activeLoginSessId) {
            try {
              activeLoginSessId = sessionStorage.getItem(SESSION_LOGIN_ID_KEY) || undefined;
            } catch (_e) {
              activeLoginSessId = undefined;
            }
          }
          const srvUser = Object.assign({}, data.user, {
            authSource: data.user.authSource || 'firebase',
            loginSessionId: activeLoginSessId,
          });
          sessionUserCache = srvUser;

          if (srvUser.avatarDataUrl) {
            const map = getSavedAvatarMap();
            if (srvUser.email) map[`email:${srvUser.email.toLowerCase()}`] = srvUser.avatarDataUrl;
            if (srvUser.role) map[`role:${srvUser.role.toLowerCase()}`] = srvUser.avatarDataUrl;
            inMemoryAvatarMap = map;
          }

          if (!isRoleAllowedOnCurrentPortal(srvUser)) {
            window.location.replace(data.redirect || getPortalRedirectForRole(srvUser.role));
            return;
          }

          document.documentElement.style.visibility = '';
          refreshTopbarIdentity();
          global.dispatchEvent(new CustomEvent('leyeco:user-updated', { detail: srvUser }));
          global.LeyecoRequisitionStore?.syncFromServer?.();
          return;
        }

        // Server explicitly confirms no active PHP session
        if (data.success && data.authenticated === false) {
          // Only allow offline demo session if explicitly created when server was offline
          if (cachedUser && cachedUser.authSource === 'local_offline') {
            document.documentElement.style.visibility = '';
            return;
          }
          localStorage.removeItem(CURRENT_USER_KEY);
          localStorage.removeItem('leyeco_firebase_session_v1');
          const nextParam = (window.location.pathname || '').startsWith('/html/')
            ? `&next=${encodeURIComponent(window.location.pathname + (window.location.search || ''))}`
            : '';
          window.location.replace(`../auth/index.html?auth=required${nextParam}`);
          return;
        }
      }
    } catch (err) {
      // PHP/Apache or MySQL offline — fall back to cached local session check
    }

    if (!cachedUser) {
      localStorage.removeItem(CURRENT_USER_KEY);
      localStorage.removeItem('leyeco_firebase_session_v1');
      const nextParam = (window.location.pathname || '').startsWith('/html/')
        ? `&next=${encodeURIComponent(window.location.pathname + (window.location.search || ''))}`
        : '';
      window.location.replace(`../auth/index.html?auth=required${nextParam}`);
      return;
    }

    if (!isRoleAllowedOnCurrentPortal(cachedUser)) {
      window.location.replace(getPortalRedirectForRole(cachedUser.role));
      return;
    }

    document.documentElement.style.visibility = '';
  }

  enforcePortalSessionGuard();

  function isChristmasSeason() {
    return new Date().getMonth() === 11; // December ONLY (0-indexed: 11 = December)
  }

  function normalizeThemeChoice(theme) {
    if (theme === 'christmas') {
      return isChristmasSeason() ? 'christmas' : 'light';
    }
    return theme === 'dark' ? 'dark' : 'light';
  }

  function getSavedTheme() {
    const raw = localStorage.getItem('leyeco_theme') || localStorage.getItem('theme') || 'light';
    return normalizeThemeChoice(raw);
  }

  function getNextTheme(currentTheme) {
    const cur = normalizeThemeChoice(currentTheme);
    if (cur === 'light') return 'dark';
    if (cur === 'dark') return isChristmasSeason() ? 'christmas' : 'light';
    return 'light';
  }

  function syncChristmasDecorations(enabled) {
    const existingSnow = document.getElementById('leyecoChristmasSnow');
    const existingLights = document.getElementById('leyecoChristmasLights');
    if (!enabled) {
      existingSnow?.remove?.();
      existingLights?.remove?.();
      return;
    }

    if (!existingSnow && document.body) {
      const snowLayer = document.createElement('div');
      snowLayer.id = 'leyecoChristmasSnow';
      snowLayer.className = 'christmas-snow-layer no-print';
      snowLayer.setAttribute('aria-hidden', 'true');
      const glyphs = ['❄', '❅', '•', '❄', '•'];
      for (let i = 0; i < 22; i++) {
        const flake = document.createElement('span');
        flake.className = 'xmas-flake';
        flake.textContent = glyphs[i % glyphs.length];
        flake.style.left = `${((i * 4.7 + 1.5) % 97).toFixed(1)}%`;
        flake.style.fontSize = `${(0.58 + (i % 4) * 0.16).toFixed(2)}rem`;
        flake.style.opacity = `${(0.24 + (i % 5) * 0.08).toFixed(2)}`;
        flake.style.animationDuration = `${(10 + (i % 7) * 1.6).toFixed(1)}s`;
        flake.style.animationDelay = `-${((i * 1.35) % 14).toFixed(2)}s`;
        snowLayer.appendChild(flake);
      }
      document.body.appendChild(snowLayer);
    }

    if (existingLights) existingLights.remove();
  }

  function getThemeIconSvg(nextTheme) {
    if (nextTheme === 'christmas') {
      // Christmas Tree icon for switching to Christmas Theme (December only)
      return `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polygon points="12 2.5 6.5 10 9.5 10 5 16.5 19 16.5 14.5 10 17.5 10 12 2.5" fill="rgba(22, 163, 74, 0.22)"></polygon>
          <line x1="12" y1="16.5" x2="12" y2="21.5"></line>
          <line x1="9" y1="21.5" x2="15" y2="21.5"></line>
          <circle cx="12" cy="2.6" r="1.15" fill="#fbbf24" stroke="#fbbf24"></circle>
          <circle cx="10.2" cy="12.6" r="0.95" fill="#ef4444" stroke="none"></circle>
          <circle cx="14" cy="14.2" r="0.95" fill="#fbbf24" stroke="none"></circle>
        </svg>`;
    }
    if (nextTheme === 'light') {
      // Sun icon for switching to Light Mode
      return `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="4"></circle>
          <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"></path>
        </svg>`;
    }
    // Moon icon for switching to Dark Mode
    return `
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>
      </svg>`;
  }

  function applyTheme(theme) {
    const normalized = normalizeThemeChoice(theme);
    const isChristmas = normalized === 'christmas';
    const baseMode = isChristmas || normalized === 'dark' ? 'dark' : 'light';

    document.documentElement.setAttribute('data-theme', baseMode);
    document.body.setAttribute('data-theme', baseMode);
    if (isChristmas) {
      document.documentElement.setAttribute('data-seasonal-theme', 'christmas');
      document.body.setAttribute('data-seasonal-theme', 'christmas');
    } else {
      document.documentElement.removeAttribute?.('data-seasonal-theme');
      document.body.removeAttribute?.('data-seasonal-theme');
    }
    THEME_KEYS.forEach((k) => localStorage.setItem(k, normalized));
    syncChristmasDecorations(isChristmas);

    const pillBtn = document.getElementById('popoverThemeToggle');
    if (pillBtn) {
      const nextTheme = getNextTheme(normalized);
      const targetLabel =
        nextTheme === 'christmas'
          ? 'Christmas Theme'
          : nextTheme === 'dark'
            ? 'Dark Mode'
            : 'Light Mode';
      const iconKind =
        nextTheme === 'christmas' ? 'christmas' : nextTheme === 'dark' ? 'moon' : 'sun';
      pillBtn.innerHTML = getThemeIconSvg(nextTheme);
      pillBtn.setAttribute('data-theme-icon', iconKind);
      pillBtn.setAttribute('data-label', targetLabel);
      pillBtn.setAttribute('aria-label', targetLabel);
    }

    syncBgmForThemeChange();
  }

  function toggleTheme() {
    const seasonal =
      document.body.getAttribute('data-seasonal-theme') ||
      document.documentElement.getAttribute('data-seasonal-theme');
    const current =
      seasonal === 'christmas'
        ? 'christmas'
        : document.body.getAttribute('data-theme') ||
          document.documentElement.getAttribute('data-theme') ||
          'light';
    applyTheme(getNextTheme(current));
  }

  function escapeHtml(val) {
    return String(val ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  function formatDisplayRole(val) {
    return String(val || '').replace(/\bWarehouse Section Head\b/gi, 'Warehouse Head');
  }

  function formatDisplayNotifText(val) {
    let raw = String(val || '').trim();
    if (raw.startsWith('{') && (raw.includes('"authInfo"') || raw.includes('"providerInfo"') || raw.includes('"operationType"'))) {
      let innerErr = '';
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.error === 'string') innerErr = parsed.error;
      } catch (_e) {
        const m = raw.match(/"error"\s*:\s*"([^"]+)"/);
        if (m) innerErr = m[1];
      }
      if (/missing or insufficient permissions|permission[-_\s]?denied/i.test(innerErr || raw)) {
        return 'Your account does not have permission for this action right now. Please refresh or contact your Admin if this continues.';
      }
      raw = innerErr || 'A cloud sync error occurred. Please try again.';
    } else if (/missing or insufficient permissions/i.test(raw)) {
      return 'Your account does not have permission for this action right now. Please refresh or contact your Admin if this continues.';
    }
    return raw
      .replace(/\s*\[(?:create|update|delete|list|get|write)\s*->\s*[^\]]+\]\s*$/i, '')
      .replace(/\bLEYTE\s+III\s+ELECTRIC\s+COOPERATIVE,?\s*INC\.?\s*(?:\(\s*LEYECO\s*(?:III|3)\s*\))?/gi, 'Requisition System')
      .replace(/\bLEYECO\s*(?:III|3)\s+Requisition\s+System\b/gi, 'Requisition System')
      .replace(/\bLEYECO\s*(?:III|3)\b/gi, 'Requisition System')
      .replace(/\s*\(\s*FM-PUR-05\s*\)/gi, '')
      .replace(/\bFM-PUR-05\b/gi, 'Requisition Form')
      .replace(/\bWarehouse Section Head\b/gi, 'Warehouse Head')
      .replace(/\bspecimen\s+signature/gi, 'signature')
      .replace(/\bspecimen\s+e-signature/gi, 'e-signature')
      .replace(/\s*\/\s*Internal Audit\b/gi, '');
  }

  function inferGenderFromIdentity(name, role, email) {
    const lowName = String(name || '').toLowerCase();
    const lowRole = String(role || '').toLowerCase();
    const femaleHints = ['elena', 'haide', 'lorna', 'sofia', 'maria', 'ana ', 'kristine'];
    if (
      femaleHints.some((h) => lowName.includes(h)) ||
      lowRole === 'budget officer' ||
      lowRole === 'purchaser' ||
      lowRole === 'approvals queue'
    ) {
      return 'female';
    }
    return 'male';
  }

  function resolveUserIdentity() {
    const body = document.body;
    const approverRole = body.dataset.approverRole || '';
    const defaultName = body.dataset.userName || approverRole || 'Staff User';
    const defaultRole = approverRole || body.dataset.userRole || 'Staff';
    const defaultDept = body.dataset.userDept || 'Requisition System';

    let name = defaultName;
    let role = defaultRole;
    let department = defaultDept;
    let email = '';
    let gender = body.dataset.userGender || '';
    let specimenSignature = null;
    let registeredAt = null;
    const cachedUser = readCachedSessionUser();

    if (approverRole && global.LeyecoRequisitionStore?.getProfile) {
      const profile = global.LeyecoRequisitionStore.getProfile(approverRole);
      if (profile) {
        name = profile.fullName || name;
        role = profile.role || role;
        department = profile.department || department;
        email = profile.email || email;
        gender = profile.gender || gender;
      }
    }

    const normalizeRoleAlias = (val) => {
      const r = String(val || '').trim().toLowerCase();
      if (r === 'warehouse head' || r === 'warehouse section head') return 'warehouse head';
      if (r === 'bac secretary' || r === 'bac_secretary') {
        return 'bac_secretary';
      }
      if (r === 'requester' || r === 'requestor') return 'requestor';
      return r;
    };

    let primaryRole = '';
    let secondaryRole = '';

    const isWeakIdentityName = (val, mail = '') => {
      const clean = String(val || '').trim();
      if (!clean || clean.length < 2 || clean.includes('@')) return true;
      const m = String(mail || '').trim().toLowerCase();
      const localPart = m.includes('@') ? m.split('@')[0] : '';
      if (localPart && clean.toLowerCase() === localPart) return true;
      return [
        'staff',
        'staff user',
        'staff requestor',
        'user',
        'requestor',
        'authorized signatory',
      ].includes(clean.toLowerCase());
    };

    if (cachedUser) {
      const currentNorm = normalizeRoleAlias(cachedUser.role || '');
      const secNorm = normalizeRoleAlias(cachedUser.secondary_role || cachedUser.secondaryRole || '');
      const expectedNorm = normalizeRoleAlias(defaultRole);
      const rawPrimary = String(cachedUser.role || '').trim();
      const rawSecondary = String(cachedUser.secondary_role || cachedUser.secondaryRole || '').trim();
      if (rawPrimary) {
        primaryRole = rawPrimary;
      }
      const primaryNorm = normalizeRoleAlias(primaryRole || defaultRole);
      const isRedundantRequestor =
        secNorm === 'requestor' &&
        primaryNorm &&
        primaryNorm !== 'requestor' &&
        primaryNorm !== 'admin' &&
        primaryNorm !== 'super_admin';
      if (rawSecondary && secNorm && secNorm !== primaryNorm && !isRedundantRequestor) {
        secondaryRole = rawSecondary;
      }
      if (
        !approverRole ||
        currentNorm === expectedNorm ||
        (secNorm && secNorm === expectedNorm) ||
        currentNorm === 'requestor' ||
        currentNorm === 'admin' ||
        currentNorm === 'super_admin'
      ) {
        name = cachedUser.full_name || cachedUser.fullName || cachedUser.name || name;
        department = cachedUser.department || department;
        email = cachedUser.email || email;
        gender = cachedUser.gender || gender;
        if (cachedUser.role && (!approverRole || currentNorm === expectedNorm)) {
          role = cachedUser.role;
        }
      } else if (cachedUser.department) {
        department = cachedUser.department;
      }
    }

    if (global.LeyecoRequisitionStore?.getCurrentUserSignatureState) {
      const sigState = global.LeyecoRequisitionStore.getCurrentUserSignatureState(approverRole || defaultRole);
      specimenSignature = sigState.specimenSignature || null;
      registeredAt = sigState.registeredAt || null;
      if (!email && sigState.email) email = sigState.email;
      if ((!department || department === 'LEYECO III' || department === 'Requisition System' || department === 'Administration') && sigState.department) {
        department = sigState.department;
      }
      const sigMatchesEmail = !cachedUser || !sigState.email || sigState.email === String(cachedUser.email || '').toLowerCase();
      if (
        sigState.fullName &&
        sigMatchesEmail &&
        !isWeakIdentityName(sigState.fullName, sigState.email || email) &&
        (!cachedUser || isWeakIdentityName(name, email))
      ) {
        name = sigState.fullName;
      }
    } else if (approverRole && global.LeyecoRequisitionStore?.getProfile) {
      const profile = global.LeyecoRequisitionStore.getProfile(approverRole);
      specimenSignature = profile && !profile.simulateFirstLogin ? profile.specimenSignature : null;
      registeredAt = profile?.registeredAt || null;
    }

    if (gender !== 'female' && gender !== 'male') {
      gender = inferGenderFromIdentity(name, role, email);
    }

    const sessionUser = readCachedSessionUser();
    const sessionRoleNorm = String(sessionUser?.role || '').trim().toLowerCase();
    const isSessionAdmin = sessionRoleNorm === 'admin' || sessionRoleNorm === 'super_admin';

    const isAdmin =
      isSessionAdmin ||
      String(role || '').toLowerCase() === 'admin' ||
      String(body.dataset.userRole || '').toLowerCase() === 'admin' ||
      window.location.pathname.replaceAll('\\', '/').toLowerCase().includes('/admin/');

    const rolesList = [];
    const seenRoleAliases = new Set();
    const pushIdentityRole = (rawR) => {
      const clean = String(rawR || '').trim();
      if (!clean) return;
      const alias = normalizeRoleAlias(clean);
      if (!alias || seenRoleAliases.has(alias)) return;
      seenRoleAliases.add(alias);
      rolesList.push(clean);
    };
    pushIdentityRole(primaryRole || role);
    if (secondaryRole) pushIdentityRole(secondaryRole);
    if (Array.isArray(cachedUser?.roles)) {
      cachedUser.roles.forEach(pushIdentityRole);
    }
    const cleanRolesList = rolesList;
    const hasAddedNonAdminRole = cleanRolesList.some((r) => {
      const a = normalizeRoleAlias(r);
      return a && a !== 'admin' && a !== 'super_admin';
    });

    return {
      name,
      role,
      primaryRole: cleanRolesList[0] || primaryRole || role,
      secondaryRole: cleanRolesList[1] || '',
      roles: cleanRolesList,
      department,
      email,
      gender,
      specimenSignature: isAdmin && !approverRole && !hasAddedNonAdminRole ? null : specimenSignature,
      registeredAt,
      isApprover: Boolean(approverRole),
      isAdmin,
      isSessionAdmin,
      hasAddedNonAdminRole,
      roleKey: approverRole || role,
    };
  }

  function hasSignatureAccessForIdentity(identity) {
    const id = identity || resolveUserIdentity();
    const isAdminUser = Boolean(id.isSessionAdmin || id.isAdmin);
    if (!isAdminUser) return true;
    const roles = Array.isArray(id.roles) && id.roles.length
      ? id.roles
      : [id.primaryRole || id.role, id.secondaryRole].filter(Boolean);
    return roles.some((r) => {
      const norm = String(r || '').trim().toLowerCase();
      return norm && norm !== 'admin' && norm !== 'super_admin';
    });
  }

  function resolveCurrentUserOfficialSignature(identity) {
    const id = identity || resolveUserIdentity();
    const Store = global.LeyecoRequisitionStore || global.LeyecoSignatureStore || null;
    const cur = readCachedSessionUser() || {};
    const curUid = String(cur.uid || '').trim();
    const curEmail = String(id.email || cur.email || '').trim().toLowerCase();
    const curName = String(id.name || cur.full_name || '').trim().toLowerCase();
    const isSafeUrl = (val) => {
      const s = String(val || '').trim();
      return (
        s.startsWith('data:image/') ||
        s.startsWith('https://') ||
        s.startsWith('http://') ||
        s.startsWith('/')
      );
    };
    const matchesMe = (entry) => {
      if (!entry) return false;
      const eUid = String(entry.ownerUid || entry.uid || '').trim();
      const eEmail = String(entry.ownerEmail || entry.email || '').trim().toLowerCase();
      const eName = String(entry.approverName || entry.fullName || '').trim().toLowerCase();
      return (
        (curUid && eUid && eUid === curUid) ||
        (curEmail && eEmail && eEmail === curEmail) ||
        (curName && eName && eName === curName)
      );
    };

    if (Store?.getCurrentUserSignatureState) {
      const st = Store.getCurrentUserSignatureState(id.roleKey);
      if (st?.specimenSignature && isSafeUrl(st.specimenSignature)) {
        return { signatureUrl: String(st.specimenSignature).trim(), registeredAt: st.registeredAt || '' };
      }
    }
    if (Store?.getUserSignatures && curEmail) {
      const map = Store.getUserSignatures() || {};
      const rec = map[curEmail];
      if (rec?.specimenSignature && isSafeUrl(rec.specimenSignature)) {
        return { signatureUrl: String(rec.specimenSignature).trim(), registeredAt: rec.updatedAt || rec.registeredAt || '' };
      }
    }
    if (Store?.getSigHistory) {
      const hist = Store.getSigHistory() || [];
      const activeEntry = hist.find(
        (h) => h && h.status === 'Active' && matchesMe(h) && (isSafeUrl(h.signatureImage) || isSafeUrl(h.signatureDataUrl))
      );
      const histImg = activeEntry?.signatureImage || activeEntry?.signatureDataUrl || '';
      if (histImg && isSafeUrl(histImg)) {
        return { signatureUrl: String(histImg).trim(), registeredAt: activeEntry.date || '' };
      }
    }
    if (Store?.getAllRegisteredUserSignatures) {
      const allSigs = Store.getAllRegisteredUserSignatures() || [];
      const found = allSigs.find((s) => s && matchesMe(s) && isSafeUrl(s.specimenSignature));
      if (found?.specimenSignature) {
        return { signatureUrl: String(found.specimenSignature).trim(), registeredAt: found.registeredAt || '' };
      }
    }
    if (id.specimenSignature && isSafeUrl(id.specimenSignature)) {
      return { signatureUrl: String(id.specimenSignature).trim(), registeredAt: id.registeredAt || '' };
    }
    return { signatureUrl: '', registeredAt: '' };
  }

  function getSavedAvatarMap() {
    return inMemoryAvatarMap && typeof inMemoryAvatarMap === 'object' ? inMemoryAvatarMap : {};
  }

  function getUserAvatarKeys(identity) {
    const keys = [];
    if (identity.email) {
      keys.push(`email:${identity.email.toLowerCase()}`);
      return keys;
    }
    if (identity.roleKey) keys.push(`role:${identity.roleKey.toLowerCase()}::${String(identity.name || '').toLowerCase()}`);
    if (identity.roleKey) keys.push(`role:${identity.roleKey.toLowerCase()}`);
    return keys;
  }

  function getAllLegacyAvatarKeys(identity) {
    const keys = [];
    if (identity.email) keys.push(`email:${identity.email.toLowerCase()}`);
    if (identity.roleKey) keys.push(`role:${identity.roleKey.toLowerCase()}::${String(identity.name || '').toLowerCase()}`);
    if (identity.roleKey) keys.push(`role:${identity.roleKey.toLowerCase()}`);
    return keys;
  }

  function getSavedAvatarForIdentity(identity) {
    const current = readCachedSessionUser();
    if (current && identity.email && String(current.email || '').toLowerCase() === identity.email.toLowerCase()) {
      if (current.avatarDataUrl) return current.avatarDataUrl;
      if (current.avatarDataUrl === null) return null;
    }
    const map = getSavedAvatarMap();
    const keys = getUserAvatarKeys(identity);
    for (let i = 0; i < keys.length; i++) {
      if (map[keys[i]]) return map[keys[i]];
    }
    return null;
  }

  function syncSessionAvatarCache(dataUrl) {
    if (sessionUserCache && typeof sessionUserCache === 'object') {
      sessionUserCache.avatarDataUrl = dataUrl;
    }
  }

  function saveUserAvatar(identity, dataUrl) {
    const map = getSavedAvatarMap();
    getUserAvatarKeys(identity).forEach((k) => {
      map[k] = dataUrl;
    });
    inMemoryAvatarMap = map;
    syncSessionAvatarCache(dataUrl);

    window.LeyecoData.fetch('auth/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'upload_avatar', avatar_data_url: dataUrl }),
    }).then(async (res) => {
      if (!res?.ok) {
        const data = await res?.json?.().catch(() => null);
        showHeadsUpNotification({
          title: 'Action Required',
          message: data?.error || 'Could not save profile picture to Cloud Firestore.',
          type: 'error',
        });
      }
    }).catch(() => {
      showHeadsUpNotification({
        title: 'Action Required',
        message: 'Could not save profile picture to Cloud Firestore.',
        type: 'error',
      });
    });
  }

  function removeUserAvatar(identity) {
    const map = getSavedAvatarMap();
    getAllLegacyAvatarKeys(identity).forEach((k) => {
      delete map[k];
    });
    inMemoryAvatarMap = map;
    syncSessionAvatarCache(null);

    window.LeyecoData.fetch('auth/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete_avatar' }),
    }).then(async (res) => {
      if (!res?.ok) {
        const data = await res?.json?.().catch(() => null);
        showHeadsUpNotification({
          title: 'Action Required',
          message: data?.error || 'Could not remove profile picture from Cloud Firestore.',
          type: 'error',
        });
      }
    }).catch(() => {
      showHeadsUpNotification({
        title: 'Action Required',
        message: 'Could not remove profile picture from Cloud Firestore.',
        type: 'error',
      });
    });
  }

  function renderGenderPersonSvg(gender, size) {
    if (gender === 'female') {
      return `
        <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M6.5 11.5C6.5 7 8.8 4 12 4s5.5 3 5.5 7.5c0 1.4.4 2.6.9 3.5h-2.1M6.5 11.5c0 1.4-.4 2.6-.9 3.5h2.1" />
          <circle cx="12" cy="9.2" r="3.4" />
          <path d="M6 20.5c0-3.1 2.7-5 6-5s6 1.9 6 5" />
        </svg>`;
    }
    return `
      <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M8.5 7.5C9.2 5.2 10.6 4.2 12.2 4.2c2.1 0 3.5 1.3 3.7 3.5" />
        <circle cx="12" cy="9.2" r="3.6" />
        <path d="M5 20.5c0-3.4 3.1-5.4 7-5.4s7 2 7 5.4" />
      </svg>`;
  }

  function renderAvatarInner(identity, iconSize) {
    const uploadedUrl = getSavedAvatarForIdentity(identity);
    if (uploadedUrl) {
      return `<img src="${uploadedUrl}" alt="${escapeHtml(identity.name)} profile photo" />`;
    }
    return renderGenderPersonSvg(identity.gender, iconSize);
  }

  function encodeAvatarUnderLimit(img) {
    const MAX_DATA_URL_LEN = 140000;
    const sizes = [256, 192, 128];
    const mimeCandidates = ['image/webp', 'image/jpeg'];
    const qualities = [0.85, 0.72, 0.58, 0.45];

    for (let s = 0; s < sizes.length; s++) {
      const targetSize = sizes[s];
      const canvas = document.createElement('canvas');
      canvas.width = targetSize;
      canvas.height = targetSize;
      const ctx = canvas.getContext('2d');
      const minSide = Math.min(img.width, img.height);
      const sx = (img.width - minSide) / 2;
      const sy = (img.height - minSide) / 2;

      for (let m = 0; m < mimeCandidates.length; m++) {
        const mime = mimeCandidates[m];
        for (let q = 0; q < qualities.length; q++) {
          ctx.clearRect(0, 0, targetSize, targetSize);
          if (mime === 'image/jpeg') {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, targetSize, targetSize);
          }
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, targetSize, targetSize);
          const out = canvas.toDataURL(mime, qualities[q]);
          if (out && out.startsWith(`data:${mime}`) && out.length <= MAX_DATA_URL_LEN) {
            return out;
          }
        }
      }
    }
    return null;
  }

  function resizeAvatarFile(file, callback) {
    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = reader.result;
      const img = new Image();
      img.onload = () => {
        try {
          const compressed = encodeAvatarUnderLimit(img);
          if (compressed) {
            callback(compressed);
          } else if (typeof rawDataUrl === 'string' && rawDataUrl.length <= 140000) {
            callback(rawDataUrl);
          }
        } catch (err) {
          if (typeof rawDataUrl === 'string' && rawDataUrl.length <= 140000) {
            callback(rawDataUrl);
          }
        }
      };
      img.onerror = () => {
        if (typeof rawDataUrl === 'string' && rawDataUrl.length <= 140000) {
          callback(rawDataUrl);
        }
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  }

  async function logoutUser(ev) {
    const triggerBtn = ev?.currentTarget || document.getElementById('popoverLogoutBtn');
    if (triggerBtn && triggerBtn.dataset.loggingOut === '1') return;
    if (triggerBtn) {
      triggerBtn.dataset.loggingOut = '1';
      triggerBtn.disabled = true;
      triggerBtn.style.opacity = '0.7';
    }
    const serverLogout = global.LeyecoData?.fetch
      ? global.LeyecoData
          .fetch('auth/logout', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ skipFirebaseSignOut: true }),
          })
          .catch(() => {})
      : Promise.resolve();
    const fbLogout = Promise.resolve(global.LeyecoFirebaseSDK?.signOutFirebase?.()).catch(() => {});
    const cap = new Promise((resolve) => setTimeout(resolve, 1200));
    await Promise.race([Promise.allSettled([fbLogout, serverLogout]), cap]);

    sessionUserCache = null;
    inMemoryAvatarMap = {};
    localStorage.removeItem(CURRENT_USER_KEY);
    localStorage.removeItem('leyeco_firebase_session_v1');
    try {
      sessionStorage.removeItem(SESSION_SIG_VERIFIED_KEY);
      sessionStorage.removeItem(SESSION_SIG_GATE_PENDING_KEY);
      sessionStorage.removeItem(SESSION_LOGIN_ID_KEY);
      sessionStorage.removeItem('leyeco_session_login_sig_v1');
      sessionStorage.removeItem('leyeco_fb_conn_ok_v1');
      global.LeyecoRequisitionStore?.clearSessionLoginSignature?.();
    } catch (e) {
      // ignore
    }
    window.location.replace('../auth/index.html');
  }

  function createFallbackCanvasPad(canvas) {
    if (!canvas) return null;
    if (global.LeyecoRequisitionStore?.createSignaturePad) {
      return global.LeyecoRequisitionStore.createSignaturePad(canvas);
    }

    const ctx = canvas.getContext('2d');
    let drawing = false;
    let hasStrokes = false;
    let last = null;

    function prep() {
      const rect = canvas.getBoundingClientRect();
      const w = rect.width || canvas.width || 440;
      const h = rect.height || canvas.height || 165;
      const dpr = Math.max(window.devicePixelRatio || 1, 1);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
    }

    function pt(e) {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }

    canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      canvas.setPointerCapture?.(e.pointerId);
      drawing = true;
      last = pt(e);
      ctx.beginPath();
      ctx.arc(last.x, last.y, 1.35, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      hasStrokes = true;
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!drawing) return;
      e.preventDefault();
      const cur = pt(e);
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(cur.x, cur.y);
      ctx.stroke();
      last = cur;
      hasStrokes = true;
    });

    const stop = () => {
      drawing = false;
      last = null;
    };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
    canvas.addEventListener('pointerleave', stop);
    prep();

    return {
      clear() {
        hasStrokes = false;
        prep();
      },
      resize() {
        if (!hasStrokes) prep();
      },
      isEmpty() {
        return !hasStrokes;
      },
      toDataURL() {
        return canvas.toDataURL('image/png');
      },
    };
  }

  function submitSignatureChange(identity, { proposedName, reason, proposedSignature }) {
    if (global.LeyecoRequisitionStore?.submitChangeRequest) {
      return global.LeyecoRequisitionStore.submitChangeRequest({
        roleKey: identity.roleKey,
        approverName: identity.name,
        department: identity.department,
        proposedName,
        reason,
        proposedSignature,
      });
    }
    showHeadsUpNotification({
      title: 'Action Required',
      message: 'Cloud Firestore store is not ready. Please reload and try again.',
      type: 'error',
    });
    return null;
  }

  /* --------------------------------------------------------------------------
   * Global Floating Toast Enhancer (Portaled to <body> — Zero Card Layout Shift)
   * ----------------------------------------------------------------------- */
  const floatingToastTimers = new WeakMap();

  function enhanceFloatingToastElement(el) {
    if (!el || el.dataset.toastEnhanced) return;
    el.dataset.toastEnhanced = '1';

    const forwardToTopHeadsUp = () => {
      if (el.classList.contains('hidden')) return;
      const msg = String(el.textContent || '').trim();
      el.classList.add('hidden');
      if (!msg) return;
      const isError = el.classList.contains('error');
      const isSuccess = el.classList.contains('success');
      showHeadsUpNotification({
        title: isError ? 'Action Required' : 'Requisition System Notification',
        message: msg,
        type: isError ? 'error' : isSuccess ? 'success' : 'info',
        durationMs: isError ? 5800 : 4500,
        playSound: false,
        notifyDevice: !isError,
      });
    };

    if (typeof MutationObserver === 'function') {
      const obs = new MutationObserver(() => {
        if (!el.classList.contains('hidden')) {
          forwardToTopHeadsUp();
        }
      });
      obs.observe(el, {
        attributes: true,
        attributeFilter: ['class'],
        childList: true,
        characterData: true,
        subtree: true,
      });
    }

    if (!el.classList.contains('hidden')) {
      forwardToTopHeadsUp();
    }
  }

  function enhanceAllFloatingToasts() {
    const toastIds = [
      'reqBanner',
      'submittedFormBanner',
      'approverBanner',
      'approverReqBanner',
      'canvassMessage',
      'poInlineSigBanner',
      'bacMessage',
      'bacInlineSigBanner',
      'adminMessage',
      'firstLoginMessage',
      'liveSignMessage',
      'globalSettingsFeedback',
      'globalSigChangeBanner',
      'globalSigSecurityBanner',
    ];
    toastIds.forEach((id) => enhanceFloatingToastElement(document.getElementById(id)));
    document.querySelectorAll('.alert-banner, .auth-message').forEach(enhanceFloatingToastElement);
  }

  /* --------------------------------------------------------------------------
   * Strict Settings Modal (ONLY: Request Signature Change & Delete Account)
   * + Sub-modals: Signature Change Request Form Modal & Delete Account Confirm
   * ----------------------------------------------------------------------- */
  let sigChangePad = null;

  function ensureSettingsModals() {
    if (document.getElementById('globalSettingsModal')) return;

    const wrapper = document.createElement('div');
    wrapper.innerHTML = `
      <!-- SETTINGS CARD (Compact, anchored below Settings icon, no title) -->
      <div id="globalSettingsModal" class="global-settings-backdrop hidden">
        <div class="global-settings-dialog" role="dialog" aria-modal="true" aria-label="Settings">
          <div id="globalSettingsFeedback" class="alert-banner hidden"></div>

          <div class="global-settings-icon-row">
            <div class="settings-icon-item" id="sigChangeSettingsItem" data-label="Change Signature">
              <button
                type="button"
                id="openSigChangeModalBtn"
                class="primary-3d-btn settings-icon-btn"
                aria-label="Change Signature"
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M12 20h9"></path>
                  <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
                </svg>
              </button>
            </div>

            <div class="settings-icon-item" data-label="Button Sound: On" id="soundSettingsItem">
              <button
                type="button"
                id="toggleButtonSoundBtn"
                class="ghost-3d-btn settings-icon-btn"
                aria-label="Toggle Button Sound"
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>
                </svg>
              </button>
            </div>

            <div class="settings-icon-item" data-label="Delete Account">
              <button
                type="button"
                id="openDeleteAccountModalBtn"
                class="danger-3d-btn settings-icon-btn"
                aria-label="Delete Account"
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <polyline points="3 6 5 6 21 6"></polyline>
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                  <line x1="10" y1="11" x2="10" y2="17"></line>
                  <line x1="14" y1="11" x2="14" y2="17"></line>
                </svg>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- SIGNATURE CHANGE REQUEST FORM MODAL -->
      <div id="globalSigChangeModal" class="global-settings-backdrop hidden">
        <div class="global-settings-dialog" style="max-width: 580px;" role="dialog" aria-modal="true" aria-labelledby="globalSigChangeTitle">
          <div class="global-settings-head">
            <h3 id="globalSigChangeTitle">Change Signature</h3>
            <button type="button" id="closeSigChangeModalBtn" class="ghost-3d-btn" aria-label="Close" title="Close">&#10005;</button>
          </div>

          <div id="globalSigChangeBanner" class="alert-banner hidden"></div>

          <div id="globalSigHistoryComparison" class="sig-user-compare-card hidden">
            <div class="sig-user-compare-head">
              <span id="globalSigStatusPill" class="sig-user-status-pill">Active Signature</span>
              <small id="globalSigStatusMeta" class="sig-user-status-meta"></small>
            </div>
            <div id="globalSigStatusReason" class="sig-user-compare-reason hidden"></div>
            <div class="sig-user-compare-grid" id="globalSigCompareGrid">
              <div class="sig-user-compare-slot">
                <span class="sig-slot-label" id="globalSigOldLabel">Active Signature</span>
                <div id="globalSigOldFrame" class="sig-frame-box compact"></div>
              </div>
              <div class="sig-user-compare-slot hidden" id="globalSigNewSlot">
                <span class="sig-slot-label">New Signature <small>(Binagong Signature)</small></span>
                <div id="globalSigNewFrame" class="sig-frame-box compact"></div>
              </div>
            </div>
          </div>

          <form id="globalSigChangeForm" style="display:flex; flex-direction:column; gap:0.85rem;">
            <div class="field-group" style="display:flex; flex-direction:column; gap:0.35rem;">
              <label for="globalSigNewName" style="font-size:0.82rem; font-weight:700;">Name</label>
              <input type="text" id="globalSigNewName" class="global-settings-input" placeholder="Leave blank to keep your current name" />
            </div>

            <div class="field-group" style="display:flex; flex-direction:column; gap:0.35rem;">
              <label for="globalSigReason" style="font-size:0.82rem; font-weight:700;">Reason</label>
              <textarea id="globalSigReason" class="global-settings-textarea" rows="2" placeholder="State the reason for updating your signature..." required></textarea>
            </div>

            <div class="req-sig-block">
              <div class="req-sig-head" style="display:flex; justify-content:space-between; align-items:center;">
                <strong>New Signature</strong>
                <button type="button" id="clearGlobalSigChangeBtn" class="ghost-3d-btn" aria-label="Clear Signature" title="Clear Signature"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20H7L3 16c-.6-.6-.6-1.5 0-2.1l10-10c.6-.6 1.5-.6 2.1 0l6 6c.6.6.6 1.5 0 2.1L13 20"></path><path d="M6 11l7 7"></path></svg></button>
              </div>
              <div class="req-sig-split">
                <div class="req-sig-pad-card">
                  <canvas id="globalSigChangeCanvas" class="global-sig-canvas req-sig-canvas"></canvas>
                </div>

                <div id="globalSigLivePreviewBox" class="req-sig-preview-card">
                  <div class="req-sig-preview-label">Live View</div>
                  <div class="fm-sig-stage">
                    <div class="fm-sig-ink-slot">
                      <img id="globalSigLivePreviewImg" class="fm-sig-overlay hidden" alt="Live signature preview" />
                    </div>
                    <div class="fm-sig-name" id="globalSigLivePreviewName">STAFF REQUESTOR</div>
                    <div class="fm-sig-role">Signature Over Printed Name</div>
                  </div>
                </div>
              </div>
            </div>

            <div class="global-modal-actions">
              <button type="submit" class="primary-3d-btn" aria-label="Submit" title="Submit"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg></button>
            </div>
          </form>
        </div>
      </div>

      <!-- OFFICIAL SIGNATURE VIEWER MODAL -->
      <div id="globalShowSigModal" class="global-settings-backdrop hidden">
        <div class="global-settings-dialog show-sig-dialog" role="dialog" aria-modal="true" aria-labelledby="globalShowSigTitle">
          <div class="global-settings-head">
            <h3 id="globalShowSigTitle">Official Signature</h3>
            <button type="button" id="closeShowSigModalBtn" class="ghost-3d-btn" aria-label="Close" title="Close">&#10005;</button>
          </div>
          <div id="globalShowSigMeta" class="show-sig-meta"></div>
          <div id="globalShowSigPreviewBox" class="show-sig-preview-box"></div>
        </div>
      </div>

      <!-- DELETE ACCOUNT CONFIRMATION MODAL -->
      <div id="globalDeleteAccModal" class="global-settings-backdrop hidden">
        <div class="global-settings-dialog delete-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="globalDeleteAccMsg">
          <p id="globalDeleteAccMsg" class="delete-confirm-msg">Permanently remove this account. Are you sure to delete this account?</p>
          <div class="global-modal-actions centered">
            <button type="button" id="confirmGlobalDeleteBtn" class="danger-3d-btn">Accept</button>
            <button type="button" id="cancelGlobalDeleteBtn" class="ghost-3d-btn">Cancel</button>
          </div>
        </div>
      </div>

      <!-- PROFILE PICTURE VIEWER & DELETE MODAL -->
      <div id="globalAvatarViewerModal" class="global-settings-backdrop hidden">
        <div class="global-settings-dialog avatar-viewer-dialog" role="dialog" aria-modal="true" aria-labelledby="globalAvatarViewerName">
          <div class="global-settings-head" style="align-items:center;">
            <h3 id="globalAvatarViewerName">Profile Picture</h3>
            <button
              type="button"
              id="closeAvatarViewerBtn"
              class="avatar-viewer-icon-btn avatar-viewer-close-btn"
              aria-label="Close"
              title="Close"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
          </div>

          <div class="avatar-viewer-frame">
            <img id="globalAvatarViewerImg" alt="Profile picture preview" />
          </div>

          <div class="avatar-viewer-actions">
            <button
              type="button"
              id="viewerChangeAvatarBtn"
              class="avatar-viewer-icon-btn primary"
              aria-label="Change Profile Picture"
              title="Change Profile Picture"
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
                <circle cx="12" cy="13" r="4"></circle>
              </svg>
            </button>
            <button
              type="button"
              id="deleteAvatarBtn"
              class="avatar-viewer-icon-btn danger"
              aria-label="Delete Profile Picture"
              title="Delete Profile Picture"
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                <line x1="10" y1="11" x2="10" y2="17"></line>
                <line x1="14" y1="11" x2="14" y2="17"></line>
              </svg>
            </button>
          </div>
        </div>
      </div>

      <!-- ACCOUNT SECURITY SIGNATURE SETUP & LOGIN VERIFICATION MODAL (MANDATORY) -->
      <div id="globalSigSecurityModal" class="global-settings-backdrop hidden">
        <div class="global-settings-dialog sig-security-dialog" style="max-width: 580px;" role="dialog" aria-modal="true" aria-labelledby="globalSigSecurityTitle">
          <div class="global-settings-head" style="align-items:center;">
            <h3 id="globalSigSecurityTitle">Signature required</h3>
            <span id="globalSigSecurityStepBadge" class="sig-step-indicator hidden">Step 1 of 2</span>
          </div>

          <div id="globalSigSecurityBanner" class="alert-banner hidden"></div>

          <div class="req-sig-block">
            <div class="req-sig-head">
              <strong id="globalSigSecurityPadLabel">Signature</strong>
              <small id="globalSigSecurityHint" class="sig-step-hint hidden"></small>
            </div>

            <div class="req-sig-split">
              <div class="req-sig-pad-card">
                <canvas id="globalSigSecurityCanvas" class="global-sig-canvas req-sig-canvas"></canvas>
              </div>

              <div class="req-sig-preview-card">
                <div class="req-sig-preview-label">Live View</div>
                <div class="fm-sig-stage">
                  <div class="fm-sig-ink-slot">
                    <img id="globalSigSecurityPreviewImg" class="fm-sig-overlay hidden" alt="Live signature preview" />
                  </div>
                  <div class="fm-sig-name" id="globalSigSecurityPreviewName">STAFF USER</div>
                  <div class="fm-sig-role" id="globalSigSecurityPreviewRole">Signature Over Printed Name</div>
                </div>
              </div>
            </div>
          </div>

          <div id="globalSigSecurityFallbackBox" class="sig-security-fallback hidden" style="margin-top:0.75rem; padding:0.75rem 0.9rem; border-radius:12px; border:1px solid rgba(217,119,6,0.38); background:rgba(245,158,11,0.1); display:flex; flex-direction:column; gap:0.55rem; font-size:0.8rem; line-height:1.45;">
            <div style="font-weight:700; color:#b45309;">
              Having trouble verifying on this device (mobile vs. desktop)?
            </div>
            <div style="color:var(--text-muted, #475569);">
              If your signature keeps failing across devices, you can submit a <strong>Signature Change Request</strong> for Admin approval or contact your System Administrator for assistance.
            </div>
            <div style="display:flex; flex-wrap:wrap; gap:0.5rem;">
              <button type="button" id="sigSecurityFallbackChangeBtn" class="primary-3d-btn" style="padding:0.45rem 0.85rem; font-size:0.78rem; border-radius:10px;">
                Submit Signature Change Request
              </button>
              <button type="button" id="sigSecurityFallbackAdminBtn" class="ghost-3d-btn" style="padding:0.45rem 0.85rem; font-size:0.78rem; border-radius:10px;">
                Contact Admin / Sign Out
              </button>
            </div>
          </div>

          <div class="sig-modal-footer">
            <button
              type="button"
              id="cancelGlobalSigSecurityBtn"
              class="decision-icon-btn decision-icon-neutral hidden"
              aria-label="Cancel"
              title="Cancel"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
            <button
              type="button"
              id="backGlobalSigSecurityBtn"
              class="decision-icon-btn decision-icon-neutral hidden"
              aria-label="Start Over (Step 1)"
              title="Start Over (Step 1)"
            >
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="1 4 1 10 7 10"></polyline>
                <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"></path>
              </svg>
            </button>
            <button
              type="button"
              id="clearGlobalSigSecurityBtn"
              class="decision-icon-btn decision-icon-warn"
              aria-label="Clear Signature"
              title="Clear Signature"
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M20 20H7L3 16c-.6-.6-.6-1.5 0-2.1l10-10c.6-.6 1.5-.6 2.1 0l6 6c.6.6.6 1.5 0 2.1L13 20"></path>
                <path d="M6 11l7 7"></path>
              </svg>
            </button>
            <button
              type="button"
              id="confirmGlobalSigSecurityBtn"
              class="decision-icon-btn decision-icon-primary"
              aria-label="Verify &amp; Unlock"
              title="Verify &amp; Unlock"
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
                <polyline points="22 4 12 14.01 9 11.01"></polyline>
              </svg>
            </button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(wrapper);
    enhanceAllFloatingToasts();

    const settingsModal = document.getElementById('globalSettingsModal');
    const sigChangeModal = document.getElementById('globalSigChangeModal');
    const deleteModal = document.getElementById('globalDeleteAccModal');
    const avatarViewerModal = document.getElementById('globalAvatarViewerModal');
    const sigCanvas = document.getElementById('globalSigChangeCanvas');
    const sigBanner = document.getElementById('globalSigChangeBanner');
    const settingsFeedback = document.getElementById('globalSettingsFeedback');

    function bindBackdropDismiss(modalEl, onClose) {
      if (!modalEl) return;
      let downOnBackdrop = false;
      modalEl.addEventListener('pointerdown', (e) => {
        downOnBackdrop = e.target === modalEl;
      });
      modalEl.addEventListener('click', (e) => {
        if (downOnBackdrop && e.target === modalEl) onClose();
        downOnBackdrop = false;
      });
    }

    const settingsDialog = settingsModal?.querySelector('.global-settings-dialog');
    let settingsHoverCloseTimer = null;

    function cancelSettingsHoverClose() {
      if (settingsHoverCloseTimer) {
        clearTimeout(settingsHoverCloseTimer);
        settingsHoverCloseTimer = null;
      }
    }

    function scheduleSettingsHoverClose() {
      cancelSettingsHoverClose();
      settingsHoverCloseTimer = setTimeout(() => {
        settingsModal?.classList.add('hidden');
      }, 180);
    }

    const supportsSettingsHover = () =>
      Boolean(window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches);

    settingsDialog?.addEventListener('mouseenter', () => {
      if (!supportsSettingsHover()) return;
      cancelSettingsHoverClose();
    });
    settingsDialog?.addEventListener('mouseleave', () => {
      if (!supportsSettingsHover()) return;
      scheduleSettingsHoverClose();
    });
    if (settingsModal) {
      settingsModal.__cancelHoverClose = cancelSettingsHoverClose;
      settingsModal.__scheduleHoverClose = scheduleSettingsHoverClose;
    }

    document.getElementById('closeGlobalSettingsBtn')?.addEventListener('click', () => {
      settingsModal?.classList.add('hidden');
    });

    bindBackdropDismiss(settingsModal, () => {
      settingsModal?.classList.add('hidden');
    });

    function updateGlobalSigLivePreview() {
      const nameInput = document.getElementById('globalSigNewName');
      const previewNameEl = document.getElementById('globalSigLivePreviewName');
      const previewImgEl = document.getElementById('globalSigLivePreviewImg');
      if (previewNameEl) {
        const identity = resolveUserIdentity();
        const typed = (nameInput?.value || '').trim();
        previewNameEl.textContent = (typed || identity.name || 'STAFF REQUESTOR').toUpperCase();
      }
      if (previewImgEl && sigChangePad) {
        if (!sigChangePad.isEmpty()) {
          previewImgEl.src = sigChangePad.toDataURL();
          previewImgEl.classList.remove('hidden');
        } else {
          previewImgEl.removeAttribute('src');
          previewImgEl.classList.add('hidden');
        }
      }
    }

    document.getElementById('globalSigNewName')?.addEventListener('input', updateGlobalSigLivePreview);
    if (sigCanvas) {
      let globalSigRaf = 0;
      const scheduleGlobalSigPreview = () => {
        if (globalSigRaf) return;
        globalSigRaf = requestAnimationFrame(() => {
          globalSigRaf = 0;
          updateGlobalSigLivePreview();
        });
      };
      ['pointerdown', 'pointermove', 'mousedown', 'mousemove', 'touchstart', 'touchmove'].forEach((evt) => {
        sigCanvas.addEventListener(evt, scheduleGlobalSigPreview, { passive: true });
      });
      ['pointerup', 'mouseup', 'touchend', 'pointercancel'].forEach((evt) => {
        sigCanvas.addEventListener(evt, () => setTimeout(updateGlobalSigLivePreview, 10));
      });
    }

    function setSigComparisonFrame(frameEl, dataUrl, emptyText) {
      if (!frameEl) return;
      frameEl.innerHTML = '';
      frameEl.style.display = 'flex';
      frameEl.style.alignItems = 'center';
      frameEl.style.justifyContent = 'center';
      frameEl.style.overflow = 'hidden';
      frameEl.style.padding = '6px 10px';
      frameEl.style.background = '#ffffff';
      frameEl.style.minHeight = '84px';
      frameEl.style.height = 'auto';
      frameEl.style.borderRadius = '10px';
      frameEl.style.border = '1px solid rgba(15, 23, 42, 0.16)';
      if (dataUrl && typeof dataUrl === 'string') {
        const img = document.createElement('img');
        img.src = dataUrl;
        img.alt = emptyText || 'Signature';
        img.style.maxHeight = '68px';
        img.style.maxWidth = '100%';
        img.style.width = 'auto';
        img.style.height = 'auto';
        img.style.objectFit = 'contain';
        img.style.display = 'block';
        frameEl.appendChild(img);
      } else {
        const span = document.createElement('span');
        span.className = 'sig-empty-note';
        span.style.color = '#64748b';
        span.textContent = emptyText || 'No signature';
        frameEl.appendChild(span);
      }
    }

    function renderSigChangeModalState() {
      const card = document.getElementById('globalSigHistoryComparison');
      const pill = document.getElementById('globalSigStatusPill');
      const meta = document.getElementById('globalSigStatusMeta');
      const reasonEl = document.getElementById('globalSigStatusReason');
      const oldFrame = document.getElementById('globalSigOldFrame');
      const newFrame = document.getElementById('globalSigNewFrame');
      if (!card || !oldFrame || !newFrame) return;

      const identity = resolveUserIdentity();
      const Store = global.LeyecoRequisitionStore;
      const cur = readCachedSessionUser() || {};
      const curEmail = String(identity.email || cur.email || '').trim().toLowerCase();
      const curUid = String(cur.uid || '').trim();
      const sigState = Store?.getCurrentUserSignatureState
        ? Store.getCurrentUserSignatureState(identity.roleKey)
        : { specimenSignature: identity.specimenSignature || null, registeredAt: '' };
      const userMap = Store?.getUserSignatures ? Store.getUserSignatures() : {};
      const userRec = curEmail ? userMap[curEmail] : null;
      const allReqs = Store?.getChangeRequests ? Store.getChangeRequests() : [];
      const historyList = Store?.getSigHistory ? Store.getSigHistory() : [];

      const matchesCurrentUser = (rec) => {
        if (!rec) return false;
        if (curUid && rec.ownerUid && String(rec.ownerUid) === curUid) return true;
        const rEmail = String(rec.ownerEmail || rec.email || '').trim().toLowerCase();
        if (curEmail && rEmail) return rEmail === curEmail;
        if (!rEmail && !rec.ownerUid && identity.roleKey) {
          return String(rec.roleKey || '').toLowerCase() === String(identity.roleKey).toLowerCase();
        }
        return false;
      };

      const userReqs = (Array.isArray(allReqs) ? allReqs : []).filter(matchesCurrentUser);
      const userHist = (Array.isArray(historyList) ? historyList : []).filter(matchesCurrentUser);
      const latestReq = userReqs[0] || null;
      const latestApprovedReq = userReqs.find((r) => r.status === 'approved') || null;
      const archivedHist = userHist.find((h) => h && h.status === 'Archived') || null;

      let statusText = '';
      let statusTone = 'approved';
      let metaText = '';
      let reasonText = '';
      let oldSig = null;
      let newSig = null;
      let newEmptyNote = 'No change submitted yet';

      if (latestReq && latestReq.status === 'pending') {
        statusText = 'Pending Admin Approval';
        statusTone = 'pending';
        metaText = latestReq.submittedAt ? `Submitted ${latestReq.submittedAt}` : '';
        reasonText = latestReq.reason ? `Reason: ${latestReq.reason}` : '';
        oldSig = latestReq.currentSignature || sigState.specimenSignature || userRec?.previousSignature || archivedHist?.signatureDataUrl || null;
        newSig = latestReq.proposedSignature || null;
      } else if (latestReq && latestReq.status === 'approved') {
        statusText = 'Approved • Active';
        statusTone = 'approved';
        metaText = latestReq.reviewedAt ? `Approved ${latestReq.reviewedAt}` : (userRec?.updatedAt ? `Updated ${userRec.updatedAt}` : '');
        reasonText = latestReq.reason
          ? `Reason: ${latestReq.reason}${latestReq.proposedName ? ` • Updated Name: ${latestReq.proposedName}` : ''}`
          : '';
        oldSig = latestReq.currentSignature || userRec?.previousSignature || archivedHist?.signatureDataUrl || null;
        newSig = latestReq.proposedSignature || sigState.specimenSignature || userRec?.specimenSignature || null;
      } else if (latestReq && latestReq.status === 'rejected') {
        statusText = 'Rejected — Previous Active';
        statusTone = 'rejected';
        metaText = latestReq.reviewedAt ? `Reviewed ${latestReq.reviewedAt}` : (latestReq.submittedAt ? `Submitted ${latestReq.submittedAt}` : '');
        reasonText = `${latestReq.reason ? `Reason: ${latestReq.reason}` : ''}${latestReq.adminNote ? `${latestReq.reason ? ' • ' : ''}Note: ${latestReq.adminNote}` : ''}`;
        oldSig = sigState.specimenSignature || latestReq.currentSignature || userRec?.specimenSignature || null;
        newSig = latestReq.proposedSignature || null;
      } else if (userRec?.previousSignature || (sigState.specimenSignature && archivedHist)) {
        statusText = 'Approved • Active';
        statusTone = 'approved';
        metaText = userRec?.updatedAt ? `Updated ${userRec.updatedAt}` : (sigState.registeredAt ? `Registered ${sigState.registeredAt}` : '');
        oldSig = userRec?.previousSignature || latestApprovedReq?.currentSignature || archivedHist?.signatureDataUrl || null;
        newSig = sigState.specimenSignature || userRec?.specimenSignature || null;
      } else if (sigState.specimenSignature || userRec?.specimenSignature || userRec?.signatureUrl || userRec?.signature_data_url || identity?.specimenSignature) {
        statusText = 'Active Signature';
        statusTone = 'approved';
        metaText = sigState.registeredAt ? `Registered ${sigState.registeredAt}` : '';
        oldSig = sigState.specimenSignature || userRec?.specimenSignature || userRec?.signatureUrl || userRec?.signature_data_url || identity?.specimenSignature || null;
        newSig = null;
      } else {
        card.classList.add('hidden');
        return;
      }

      card.classList.remove('hidden');
      if (pill) {
        pill.textContent = statusText;
        pill.className = `sig-user-status-pill is-${statusTone}`;
      }
      if (meta) {
        meta.textContent = metaText;
      }
      if (reasonEl) {
        if (reasonText) {
          reasonEl.textContent = reasonText;
          reasonEl.classList.remove('hidden');
        } else {
          reasonEl.textContent = '';
          reasonEl.classList.add('hidden');
        }
      }
      const activeFallbackSig = oldSig || sigState.specimenSignature || userRec?.specimenSignature || userRec?.signatureUrl || userRec?.signature_data_url || identity?.specimenSignature || null;
      setSigComparisonFrame(oldFrame, activeFallbackSig, 'No signature registered yet');
      const oldLabelEl = document.getElementById('globalSigOldLabel');
      const newSlotEl = document.getElementById('globalSigNewSlot');
      const compareGridEl = document.getElementById('globalSigCompareGrid');
      const hasNewSig = Boolean(newSig);
      if (oldLabelEl) {
        oldLabelEl.innerHTML = hasNewSig
          ? 'Old Signature <small>(Dating Signature)</small>'
          : 'Active Signature';
      }
      if (newSlotEl) {
        newSlotEl.classList.toggle('hidden', !hasNewSig);
      }
      if (compareGridEl) {
        compareGridEl.style.gridTemplateColumns = hasNewSig ? '' : '1fr';
      }
      if (hasNewSig) {
        setSigComparisonFrame(newFrame, newSig, newEmptyNote);
      }
    }

    function openSigChangeModal({ prefillReason = '', raiseAboveSecurity = false } = {}) {
      settingsModal?.classList.add('hidden');
      sigBanner?.classList.add('hidden');
      renderSigChangeModalState();
      if (sigChangeModal) {
        sigChangeModal.style.zIndex = raiseAboveSecurity ? '10050' : '';
      }
      if (prefillReason) {
        const reasonInput = document.getElementById('globalSigReason');
        if (reasonInput && !reasonInput.value.trim()) {
          reasonInput.value = prefillReason;
        }
      }
      sigChangeModal?.classList.remove('hidden');
      requestAnimationFrame(() => {
        if (!sigChangePad) {
          sigChangePad = createFallbackCanvasPad(sigCanvas);
        } else {
          sigChangePad.clear();
          sigChangePad.resize();
        }
        updateGlobalSigLivePreview();
      });
    }

    if (sigChangeModal) {
      sigChangeModal.__renderComparisonState = renderSigChangeModalState;
      sigChangeModal.__openWithOptions = openSigChangeModal;
    }

    const showSigModal = document.getElementById('globalShowSigModal');
    const closeShowSigModal = () => showSigModal?.classList.add('hidden');
    function openShowSigModal() {
      const identity = resolveUserIdentity();
      if (!hasSignatureAccessForIdentity(identity)) return;
      settingsModal?.classList.add('hidden');
      const metaEl = document.getElementById('globalShowSigMeta');
      const boxEl = document.getElementById('globalShowSigPreviewBox');
      const { signatureUrl, registeredAt } = resolveCurrentUserOfficialSignature(identity);
      const roleListText = (Array.isArray(identity.roles) && identity.roles.length
        ? identity.roles
        : [identity.role].filter(Boolean)
      )
        .map((r) => formatDisplayRole(r))
        .join(' • ');
      const deptText = formatDisplayDeptLabel(identity.department || '');
      if (metaEl) {
        metaEl.innerHTML = `
          <strong>${escapeHtml(identity.name || 'Staff User')}</strong>
          <span>${escapeHtml([roleListText, deptText].filter(Boolean).join(' • '))}</span>
          ${registeredAt ? `<small>Registered: ${escapeHtml(registeredAt)}</small>` : ''}
        `;
      }
      if (boxEl) {
        boxEl.innerHTML = '';
        if (signatureUrl) {
          const img = document.createElement('img');
          img.src = signatureUrl;
          img.alt = `Official signature of ${identity.name || 'Staff User'}`;
          boxEl.appendChild(img);
        } else {
          const empty = document.createElement('span');
          empty.className = 'show-sig-empty';
          empty.textContent = 'No official signature registered yet.';
          boxEl.appendChild(empty);
        }
      }
      showSigModal?.classList.remove('hidden');
    }

    document.getElementById('openShowSigModalBtn')?.addEventListener('click', openShowSigModal);
    document.getElementById('closeShowSigModalBtn')?.addEventListener('click', closeShowSigModal);
    bindBackdropDismiss(showSigModal, closeShowSigModal);

    document.getElementById('openSigChangeModalBtn')?.addEventListener('click', openSigChangeModal);

    const soundBtn = document.getElementById('toggleButtonSoundBtn');
    const soundItem = document.getElementById('soundSettingsItem');
    const SPEAKER_ON_SVG = `
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
        <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
        <path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>
      </svg>`;
    const SPEAKER_OFF_SVG = `
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
        <line x1="23" y1="9" x2="17" y2="15"></line>
        <line x1="17" y1="9" x2="23" y2="15"></line>
      </svg>`;

    function syncSoundToggleUI() {
      const enabled = isButtonSoundEnabled();
      if (soundBtn) {
        soundBtn.innerHTML = enabled ? SPEAKER_ON_SVG : SPEAKER_OFF_SVG;
        soundBtn.classList.toggle('primary-3d-btn', enabled);
        soundBtn.classList.toggle('ghost-3d-btn', !enabled);
        soundBtn.setAttribute('data-sound-state', enabled ? 'on' : 'off');
        soundBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
      }
      if (soundItem) {
        soundItem.setAttribute('data-label', enabled ? 'Button Sound: On' : 'Button Sound: Off');
      }
    }

    syncSoundToggleUI();
    soundBtn?.addEventListener('click', () => {
      const next = !isButtonSoundEnabled();
      setButtonSoundEnabled(next);
      syncSoundToggleUI();
      if (next) playButtonClickSound();
    });

    function closeSigChangeModal() {
      sigChangeModal?.classList.add('hidden');
    }

    function closeAvatarViewerModal() {
      avatarViewerModal?.classList.add('hidden');
    }

    document.getElementById('closeAvatarViewerBtn')?.addEventListener('click', closeAvatarViewerModal);
    bindBackdropDismiss(avatarViewerModal, closeAvatarViewerModal);

    document.getElementById('viewerChangeAvatarBtn')?.addEventListener('click', () => {
      document.getElementById('avatarFileInput')?.click();
    });

    document.getElementById('deleteAvatarBtn')?.addEventListener('click', () => {
      removeUserAvatar(resolveUserIdentity());
      refreshTopbarIdentity();
      closeAvatarViewerModal();
    });

    document.getElementById('closeSigChangeModalBtn')?.addEventListener('click', closeSigChangeModal);
    document.getElementById('cancelGlobalSigChangeBtn')?.addEventListener('click', closeSigChangeModal);
    bindBackdropDismiss(sigChangeModal, closeSigChangeModal);

    document.getElementById('clearGlobalSigChangeBtn')?.addEventListener('click', () => {
      sigBanner?.classList.add('hidden');
      sigChangePad?.clear();
      updateGlobalSigLivePreview();
    });

    document.getElementById('globalSigChangeForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const reasonEl = document.getElementById('globalSigReason');
      const nameEl = document.getElementById('globalSigNewName');
      const reason = (reasonEl?.value || '').trim();
      const proposedName = (nameEl?.value || '').trim();

      if (!reason) {
        if (sigBanner) {
          sigBanner.textContent = 'Please enter the reason for your Signature Change request.';
          sigBanner.classList.remove('hidden');
          sigBanner.classList.add('error');
        }
        reasonEl?.focus();
        return;
      }

      if (!sigChangePad || sigChangePad.isEmpty()) {
        if (sigBanner) {
          sigBanner.textContent = 'Please sign on the canvas before submitting.';
          sigBanner.classList.remove('hidden');
          sigBanner.classList.add('error');
        }
        return;
      }

      const identity = resolveUserIdentity();
      submitSignatureChange(identity, {
        proposedName,
        reason,
        proposedSignature: sigChangePad.toDataURL(),
      });

      e.target.reset();
      sigChangePad.clear();
      closeSigChangeModal();

      if (settingsFeedback) {
        settingsFeedback.textContent =
          'Signature Change Request submitted to Admin Signature Registry!';
        settingsFeedback.classList.remove('hidden', 'error');
      }
      settingsModal?.classList.remove('hidden');
      global.dispatchEvent(new CustomEvent('leyeco:sig-request-submitted'));
    });

    // Delete Account Confirmation
    document.getElementById('openDeleteAccountModalBtn')?.addEventListener('click', () => {
      settingsModal?.classList.add('hidden');
      deleteModal?.classList.remove('hidden');
    });

    document.getElementById('cancelGlobalDeleteBtn')?.addEventListener('click', () => {
      deleteModal?.classList.add('hidden');
    });

    bindBackdropDismiss(deleteModal, () => {
      deleteModal?.classList.add('hidden');
    });

    global.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const sigSecModal = document.getElementById('globalSigSecurityModal');
      if (sigSecModal && !sigSecModal.classList.contains('hidden')) {
        // Mandatory security gate: cannot dismiss via Escape
        e.preventDefault();
        return;
      } else if (showSigModal && !showSigModal.classList.contains('hidden')) {
        closeShowSigModal();
      } else if (sigChangeModal && !sigChangeModal.classList.contains('hidden')) {
        closeSigChangeModal();
      } else if (deleteModal && !deleteModal.classList.contains('hidden')) {
        deleteModal.classList.add('hidden');
      } else if (settingsModal && !settingsModal.classList.contains('hidden')) {
        settingsModal.classList.add('hidden');
      }
    });

    document.getElementById('confirmGlobalDeleteBtn')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      if (btn && btn.disabled) return;
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Deleting...';
      }
      const identity = resolveUserIdentity();
      const current = readCachedSessionUser() || global.LeyecoFirebaseSDK?.getAuthUser?.() || null;
      const targetEmail = String(current?.email || identity.email || '').trim().toLowerCase();
      const targetUid = String(current?.uid || '').trim();

      try {
        await window.LeyecoData.fetch('auth/profile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'delete_account' }),
        });
      } catch (err) {
        // ignore offline error
      }

      sessionUserCache = null;
      inMemoryAvatarMap = {};
      try {
        localStorage.removeItem(AVATARS_STORAGE_KEY);
        if (targetEmail || targetUid) {
          localStorage.removeItem('leyeco_accounts_v1');
          localStorage.removeItem('leyeco_user_signatures_v1');
          localStorage.removeItem('leyeco_firebase_mirror_v1');
        }
      } catch (err) {
        // ignore
      }

      localStorage.removeItem(CURRENT_USER_KEY);
      localStorage.removeItem('leyeco_firebase_session_v1');
      try {
        sessionStorage.removeItem(SESSION_SIG_VERIFIED_KEY);
        sessionStorage.removeItem(SESSION_SIG_GATE_PENDING_KEY);
        sessionStorage.removeItem(SESSION_LOGIN_ID_KEY);
      } catch (e) {
        // ignore
      }
      deleteModal?.classList.add('hidden');
      window.location.replace('../auth/index.html');
    });
  }

  let sigSecurityPad = null;
  let sigSecurityPendingCallback = null;
  let sigSecurityCancelCallback = null;
  let sigSecuritySetupStep = 1;
  let sigSecurityFirstDraft = null;
  let sigSecurityVerifying = false;

  const SIG_CONFIRM_CHECK_SVG = `
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
      <polyline points="22 4 12 14.01 9 11.01"></polyline>
    </svg>`;
  const SIG_NEXT_STEP_SVG = `
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10"></circle>
      <polyline points="12 16 16 12 12 8"></polyline>
      <line x1="8" y1="12" x2="16" y2="12"></line>
    </svg>`;

  function getSessionSecurityToken(identity) {
    const cached = readCachedSessionUser();
    if (cached?.loginSessionId) return String(cached.loginSessionId);
    if (cached?.email) return `email:${String(cached.email).toLowerCase()}`;
    if (identity?.email) return `email:${String(identity.email).toLowerCase()}`;
    return `role:${String(identity?.roleKey || 'staff').toLowerCase()}`;
  }

  function hasCompletedSignatureSecurity(_roleOverride = '') {
    return true;
  }

  function openSignatureSecurityModal({
    warningMsg = '',
    onVerified = null,
    onCancel = null,
    forceSetup = false,
    allowCancel = false,
    actionLabel = '',
  } = {}) {
    ensureSettingsModals();
    const Store = global.LeyecoRequisitionStore;
    const identity = resolveUserIdentity();
    const sigState = Store?.getCurrentUserSignatureState
      ? Store.getCurrentUserSignatureState(identity.roleKey)
      : { hasSignature: Boolean(identity.specimenSignature), fullName: identity.name, role: identity.role, department: identity.department, email: identity.email, roleKey: identity.roleKey };

    const isSetupMode = forceSetup || !sigState.hasSignature;
    const modal = document.getElementById('globalSigSecurityModal');
    const titleEl = document.getElementById('globalSigSecurityTitle');
    const stepBadgeEl = document.getElementById('globalSigSecurityStepBadge');
    const padLabelEl = document.getElementById('globalSigSecurityPadLabel');
    const hintEl = document.getElementById('globalSigSecurityHint');
    const bannerEl = document.getElementById('globalSigSecurityBanner');
    const canvasEl = document.getElementById('globalSigSecurityCanvas');
    const previewImgEl = document.getElementById('globalSigSecurityPreviewImg');
    const previewNameEl = document.getElementById('globalSigSecurityPreviewName');
    const previewRoleEl = document.getElementById('globalSigSecurityPreviewRole');
    const cancelBtn = document.getElementById('cancelGlobalSigSecurityBtn');
    const backBtn = document.getElementById('backGlobalSigSecurityBtn');
    const confirmBtn = document.getElementById('confirmGlobalSigSecurityBtn');
    const clearBtn = document.getElementById('clearGlobalSigSecurityBtn');
    const fallbackBoxEl = document.getElementById('globalSigSecurityFallbackBox');
    const fallbackChangeBtn = document.getElementById('sigSecurityFallbackChangeBtn');
    const fallbackAdminBtn = document.getElementById('sigSecurityFallbackAdminBtn');
    if (!modal || !canvasEl) return;

    sigSecurityPendingCallback = typeof onVerified === 'function' ? onVerified : null;
    sigSecurityCancelCallback = typeof onCancel === 'function' ? onCancel : null;
    modal.dataset.securityMode = isSetupMode ? 'setup' : 'verify';
    modal.dataset.allowCancel = allowCancel ? '1' : '0';
    modal.dataset.actionLabel = String(actionLabel || '').trim();
    modal.dataset.failedAttempts = '0';
    sigSecuritySetupStep = 1;
    sigSecurityFirstDraft = null;
    sigSecurityVerifying = false;
    fallbackBoxEl?.classList.add('hidden');
    if (cancelBtn) {
      cancelBtn.classList.toggle('hidden', !allowCancel);
    }
    if (fallbackChangeBtn) {
      fallbackChangeBtn.classList.toggle('hidden', !hasSignatureAccessForIdentity(identity));
    }

    function syncSigSecurityStepUI() {
      const mode = modal.dataset.securityMode || 'verify';
      if (mode === 'setup') {
        if (sigSecuritySetupStep === 1) {
          if (titleEl) titleEl.textContent = 'Register Signature';
          if (stepBadgeEl) {
            stepBadgeEl.textContent = 'Step 1 of 2';
            stepBadgeEl.classList.remove('hidden', 'is-confirm');
          }
          if (padLabelEl) padLabelEl.textContent = 'Signature';
          if (hintEl) {
            hintEl.textContent = 'Draw your signature, then continue to confirm.';
            hintEl.classList.remove('hidden');
          }
          backBtn?.classList.add('hidden');
          if (confirmBtn) {
            confirmBtn.innerHTML = SIG_NEXT_STEP_SVG;
            confirmBtn.setAttribute('aria-label', 'Next: Confirm Signature');
            confirmBtn.setAttribute('title', 'Next: Confirm Signature');
          }
        } else {
          if (titleEl) titleEl.textContent = 'Confirm Signature';
          if (stepBadgeEl) {
            stepBadgeEl.textContent = 'Step 2 of 2';
            stepBadgeEl.classList.remove('hidden');
            stepBadgeEl.classList.add('is-confirm');
          }
          if (padLabelEl) padLabelEl.textContent = 'Confirm Signature';
          if (hintEl) {
            hintEl.textContent = 'Re-draw your signature to confirm it matches before submitting.';
            hintEl.classList.remove('hidden');
          }
          backBtn?.classList.remove('hidden');
          if (confirmBtn) {
            confirmBtn.innerHTML = SIG_CONFIRM_CHECK_SVG;
            confirmBtn.setAttribute('aria-label', 'Confirm & Register Signature');
            confirmBtn.setAttribute('title', 'Confirm & Register Signature');
          }
        }
      } else {
        if (titleEl) titleEl.textContent = 'Signature required';
        stepBadgeEl?.classList.add('hidden');
        stepBadgeEl?.classList.remove('is-confirm');
        if (padLabelEl) padLabelEl.textContent = 'Signature';
        hintEl?.classList.add('hidden');
        backBtn?.classList.add('hidden');
        if (confirmBtn) {
          confirmBtn.innerHTML = SIG_CONFIRM_CHECK_SVG;
          confirmBtn.setAttribute('aria-label', 'Verify & Unlock');
          confirmBtn.setAttribute('title', 'Verify & Unlock');
        }
      }
    }

    syncSigSecurityStepUI();
    if (previewNameEl) {
      const printedSigName = String(identity.name || sigState.fullName || 'STAFF USER').trim();
      previewNameEl.textContent = printedSigName.toUpperCase();
    }
    if (previewRoleEl) {
      previewRoleEl.textContent = 'Signature Over Printed Name';
    }

    if (bannerEl) {
      if (warningMsg) {
        bannerEl.textContent = warningMsg;
        bannerEl.classList.remove('hidden', 'success');
        bannerEl.classList.add('error');
      } else {
        bannerEl.textContent = '';
        bannerEl.classList.add('hidden');
        bannerEl.classList.remove('error', 'success');
      }
    }

    function updateSecurityLivePreview() {
      if (!previewImgEl || !sigSecurityPad) return;
      if (!sigSecurityPad.isEmpty()) {
        previewImgEl.src = sigSecurityPad.toDataURL();
        previewImgEl.classList.remove('hidden');
      } else {
        previewImgEl.removeAttribute('src');
        previewImgEl.classList.add('hidden');
      }
    }

    if (!modal.dataset.bound) {
      modal.dataset.bound = '1';

      let secRaf = 0;
      const scheduleSecPreview = () => {
        if (secRaf) return;
        secRaf = requestAnimationFrame(() => {
          secRaf = 0;
          updateSecurityLivePreview();
        });
      };
      ['pointerdown', 'pointermove', 'mousedown', 'mousemove', 'touchstart', 'touchmove'].forEach((evt) => {
        canvasEl.addEventListener(evt, scheduleSecPreview, { passive: true });
      });
      ['pointerup', 'mouseup', 'touchend', 'pointercancel'].forEach((evt) => {
        canvasEl.addEventListener(evt, () => setTimeout(updateSecurityLivePreview, 12));
      });

      const cancelSecurityModal = () => {
        if (sigSecurityVerifying) return;
        if (modal.dataset.allowCancel !== '1') return;
        const cancelCb = sigSecurityCancelCallback;
        sigSecurityPendingCallback = null;
        sigSecurityCancelCallback = null;
        sigSecuritySetupStep = 1;
        sigSecurityFirstDraft = null;
        modal.classList.add('hidden');
        document.body?.classList?.remove('sig-security-locked');
        sigSecurityPad?.clear();
        updateSecurityLivePreview();
        if (typeof cancelCb === 'function') {
          try {
            cancelCb();
          } catch (_e) {
            // ignore
          }
        }
      };

      cancelBtn?.addEventListener('click', cancelSecurityModal);
      modal.addEventListener('click', (e) => {
        if (e.target === modal && modal.dataset.allowCancel === '1') {
          cancelSecurityModal();
        }
      });

      backBtn?.addEventListener('click', () => {
        if (sigSecurityVerifying) return;
        sigSecuritySetupStep = 1;
        sigSecurityFirstDraft = null;
        if (bannerEl) {
          bannerEl.classList.add('hidden');
          bannerEl.classList.remove('error', 'success');
        }
        sigSecurityPad?.clear();
        updateSecurityLivePreview();
        syncSigSecurityStepUI();
      });

      clearBtn?.addEventListener('click', () => {
        if (sigSecurityVerifying) return;
        bannerEl?.classList.add('hidden');
        sigSecurityPad?.clear();
        updateSecurityLivePreview();
      });

      fallbackChangeBtn?.addEventListener('click', () => {
        const sigChangeModalEl = document.getElementById('globalSigChangeModal');
        if (sigChangeModalEl && typeof sigChangeModalEl.__openWithOptions === 'function') {
          sigChangeModalEl.__openWithOptions({
            prefillReason: 'Signature verification mismatch across devices (mobile vs. desktop)',
            raiseAboveSecurity: true,
          });
        } else {
          openSignatureChangeModal();
        }
      });

      fallbackAdminBtn?.addEventListener('click', async () => {
        if (bannerEl) {
          bannerEl.textContent =
            'Please contact your System Administrator to reset or approve your signature change. Signing out so you can switch accounts or devices...';
          bannerEl.classList.remove('hidden', 'success');
          bannerEl.classList.add('error');
        }
        const fbLogout = Promise.resolve(global.LeyecoFirebaseSDK?.signOutFirebase?.()).catch(() => {});
        const srvLogout = global.LeyecoData?.fetch
          ? global.LeyecoData
              .fetch('auth/logout', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ skipFirebaseSignOut: true }),
              })
              .catch(() => {})
          : Promise.resolve();
        await Promise.race([
          Promise.allSettled([fbLogout, srvLogout]),
          new Promise((resolve) => setTimeout(resolve, 1200)),
        ]);
        try {
          localStorage.removeItem('leyeco_current_user');
          localStorage.removeItem('leyeco_firebase_session_v1');
          sessionStorage.removeItem(SESSION_SIG_VERIFIED_KEY);
          sessionStorage.removeItem(SESSION_SIG_GATE_PENDING_KEY);
          sessionStorage.removeItem('leyeco_fb_conn_ok_v1');
        } catch (_e) {
          // ignore
        }
        window.location.replace('../auth/index.html');
      });

      confirmBtn?.addEventListener('click', async () => {
        if (sigSecurityVerifying) return;
        if (bannerEl) {
          bannerEl.classList.add('hidden');
          bannerEl.classList.remove('error', 'success');
        }
        if (!sigSecurityPad || sigSecurityPad.isEmpty()) {
          if (bannerEl) {
            const isStep2 = (modal.dataset.securityMode || 'verify') === 'setup' && sigSecuritySetupStep === 2;
            bannerEl.textContent = isStep2
              ? 'Please re-draw your signature to confirm before submitting.'
              : 'Please draw your signature on the pad first.';
            bannerEl.classList.remove('hidden', 'success');
            bannerEl.classList.add('error');
          }
          return;
        }

        const dataUrl = sigSecurityPad.toDataURL();
        const curIdentity = resolveUserIdentity();
        const curState = Store?.getCurrentUserSignatureState
          ? Store.getCurrentUserSignatureState(curIdentity.roleKey)
          : curIdentity;
        const mode = modal.dataset.securityMode || 'verify';

        const proceedUnlock = (officialSigUrl = dataUrl, sessionSigUrl = dataUrl) => {
          if (mode === 'setup' && Store?.registerUserInitialSignature) {
            Store.registerUserInitialSignature({
              email: curState.email || curIdentity.email,
              fullName: curIdentity.name || curState.fullName,
              role: curState.role || curIdentity.role,
              department: curState.department || curIdentity.department,
              roleKey: curIdentity.roleKey,
              signatureDataUrl: officialSigUrl,
            });
          }

          Store?.setSessionLoginSignature?.(sessionSigUrl);

          try {
            sessionStorage.setItem(SESSION_SIG_VERIFIED_KEY, getSessionSecurityToken(curIdentity));
            sessionStorage.removeItem(SESSION_SIG_GATE_PENDING_KEY);
          } catch (e) {
            // ignore
          }

          sigSecuritySetupStep = 1;
          sigSecurityFirstDraft = null;
          sigGateActiveThisLoad = false;
          modal.classList.add('hidden');
          document.body?.classList?.remove('sig-security-locked');
          sigSecurityPad.clear();
          refreshTopbarIdentity();
          try {
            global.dispatchEvent(new CustomEvent('leyeco:signature-verified', { detail: { mode } }));
          } catch (e) {
            // ignore
          }

          const sigActorName = curState.fullName || curIdentity.name || 'User';
          const sigActorEmail = curState.email || curIdentity.email || '';
          const sigActorRole = curState.role || curIdentity.role || 'Staff';
          const sigActorUid = global.LeyecoFirebaseSDK?.getAuthUser?.()?.uid || curIdentity.uid || '';

          (async () => {
            const actorKey = String(sigActorUid || sigActorEmail || sigActorRole || 'user').trim().toLowerCase();
            const firstActStorageKey = `leyeco_sig_first_act_notified_${actorKey}`;
            const welcomeBackSessionKey = `leyeco_sig_welcome_notified_${actorKey}`;
            let alreadySentFirstActivation = false;
            let alreadySentWelcomeBack = false;
            try {
              alreadySentFirstActivation =
                localStorage.getItem(firstActStorageKey) === '1' ||
                sessionStorage.getItem(firstActStorageKey) === '1';
              alreadySentWelcomeBack = sessionStorage.getItem(welcomeBackSessionKey) === '1';
            } catch (_e) {
              // ignore storage read errors
            }

            let sigNotifMode = mode === 'setup' && !alreadySentFirstActivation ? 'first_activation' : 'none';
            if (
              mode !== 'setup' &&
              !alreadySentWelcomeBack &&
              typeof global.LeyecoFirebaseSDK?.determineCloudSignatureActivationMode === 'function'
            ) {
              try {
                const cloudMode = await global.LeyecoFirebaseSDK.determineCloudSignatureActivationMode(
                  sigActorUid,
                  false
                );
                if (cloudMode === 'welcome_back') {
                  sigNotifMode = 'welcome_back';
                }
              } catch (_e) {
                // ignore cloud lookup error
              }
            }

            try {
              const evtRes = await global.LeyecoData?.fetch?.('auth/record_login_event', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  full_name: sigActorName,
                  email: sigActorEmail,
                  role: sigActorRole,
                  department: curState.department || curIdentity.department || '',
                  method: mode === 'setup' ? 'Initial Signature Setup' : 'Signature Verified',
                  status: 'Verified',
                }),
              });
              if (evtRes && typeof evtRes.json === 'function') {
                const evtData = await evtRes.json().catch(() => null);
                if (
                  sigNotifMode === 'none' &&
                  !alreadySentWelcomeBack &&
                  evtData?.signatureActivationMode === 'welcome_back'
                ) {
                  sigNotifMode = 'welcome_back';
                }
              }
            } catch (_e) {
              // ignore event logging error
            }

            if (sigNotifMode !== 'first_activation' && sigNotifMode !== 'welcome_back') {
              // Already registered / already inside dashboard — unlock silently without notification spam
              return;
            }

            const isFirstActivation = sigNotifMode === 'first_activation';
            try {
              if (isFirstActivation) {
                localStorage.setItem(firstActStorageKey, '1');
                sessionStorage.setItem(firstActStorageKey, '1');
              } else {
                sessionStorage.setItem(welcomeBackSessionKey, '1');
              }
            } catch (_e) {
              // ignore storage write errors
            }

            const notifTitle = isFirstActivation
              ? 'Your Account & Signature Are Activated'
              : 'Welcome Back — Signature Active Again';

            if (!isFirstActivation) {
              // Single quiet heads-up toast on 30+ day return (no bell ring, no device popup)
              showHeadsUpNotification({
                title: notifTitle,
                message: 'Welcome back! Your signature is active again for this session.',
                type: 'signature',
                dedupeKey: `sig_welcome_back_${actorKey}`,
                playSound: false,
                notifyDevice: false,
              });
            }

            try {
              if (Store?.addNotification) {
                if (!isFirstActivation) {
                  const userNotif = Store.addNotification(
                    {
                      targetRole: 'User',
                      targetUid: sigActorUid,
                      targetEmail: sigActorEmail,
                      title: notifTitle,
                      message: `Welcome back, ${sigActorName}! Your e-signature is active again for your ${sigActorRole} portal after more than 30 days away.`,
                      type: 'signature',
                      ref: sigActorEmail || sigActorRole,
                    },
                    {
                      silent: true,
                      extraEmails: sigActorEmail ? [sigActorEmail] : [],
                      stage: 'Signature Reactivated',
                      actions: [{ label: 'Open Portal', url: window.location.pathname || '/html/auth/index.html', variant: 'primary' }],
                    }
                  );
                  if (userNotif?.id !== undefined) {
                    knownUnreadNotifIds.add(String(userNotif.id));
                  }
                }
                if (!isFirstActivation && String(sigActorRole).toLowerCase() !== 'admin') {
                  Store.addNotification(
                    {
                      targetRole: 'Admin',
                      title: 'Welcome Back — Signature Active Again',
                      message: `${sigActorName} (${sigActorRole}${sigActorEmail ? ` • ${sigActorEmail}` : ''}) returned after 30+ days and reactivated their e-signature.`,
                      type: 'signature',
                      ref: sigActorEmail || sigActorRole,
                    },
                    {
                      stage: 'Signature Reactivated',
                      actions: [{ label: 'View Login History', url: '/html/admin/dashboard.html?view=login-history', variant: 'primary' }],
                    }
                  );
                }
              }
            } catch (e) {
              // ignore notification dispatch errors
            }
          })();

          const cb = sigSecurityPendingCallback;
          sigSecurityPendingCallback = null;
          sigSecurityCancelCallback = null;
          if (typeof cb === 'function') {
            cb(officialSigUrl);
          }
        };

        if (mode === 'setup') {
          if (sigSecuritySetupStep === 1) {
            sigSecurityFirstDraft = dataUrl;
            sigSecuritySetupStep = 2;
            sigSecurityPad.clear();
            updateSecurityLivePreview();
            syncSigSecurityStepUI();
            if (bannerEl) {
              bannerEl.textContent = 'First signature captured. Please re-draw your signature to confirm.';
              bannerEl.classList.remove('hidden', 'error');
              bannerEl.classList.add('success');
            }
            return;
          }

          // Step 2: Confirm Signature — compare against Step 1 draft; if mismatch, restart from Step 1
          const firstDraft = sigSecurityFirstDraft;
          if (!firstDraft) {
            sigSecuritySetupStep = 1;
            sigSecurityPad.clear();
            updateSecurityLivePreview();
            syncSigSecurityStepUI();
            return;
          }

          if (Store?.verifySignatureMatch) {
            sigSecurityVerifying = true;
            if (confirmBtn) {
              confirmBtn.disabled = true;
              confirmBtn.classList.add('is-loading');
            }
            try {
              const res = await Store.verifySignatureMatch(dataUrl, firstDraft);
              if (!res || !res.matched) {
                sigSecuritySetupStep = 1;
                sigSecurityFirstDraft = null;
                sigSecurityPad.clear();
                updateSecurityLivePreview();
                syncSigSecurityStepUI();
                if (bannerEl) {
                  bannerEl.textContent =
                    res?.reason === 'incomplete'
                      ? 'Signature is too faint or incomplete. Please start over from Step 1 and sign clearly.'
                      : 'Signatures do not match. Please start over from Step 1 and draw your signature again.';
                  bannerEl.classList.remove('hidden', 'success');
                  bannerEl.classList.add('error');
                }
                return;
              }
            } catch (err) {
              sigSecuritySetupStep = 1;
              sigSecurityFirstDraft = null;
              sigSecurityPad.clear();
              updateSecurityLivePreview();
              syncSigSecurityStepUI();
              if (bannerEl) {
                bannerEl.textContent = 'Could not verify signature confirmation. Please start over from Step 1.';
                bannerEl.classList.remove('hidden', 'success');
                bannerEl.classList.add('error');
              }
              return;
            } finally {
              sigSecurityVerifying = false;
              if (confirmBtn) {
                confirmBtn.disabled = false;
                confirmBtn.classList.remove('is-loading');
              }
            }
          }

          proceedUnlock(firstDraft, dataUrl);
          return;
        }

        if (mode !== 'setup' && Store?.runWithSignatureMatchCheck) {
          sigSecurityVerifying = true;
          if (confirmBtn) {
            confirmBtn.disabled = true;
            confirmBtn.classList.add('is-loading');
          }
          Store.runWithSignatureMatchCheck({
            drawnDataUrl: dataUrl,
            phase: 'login',
            roleKey: curIdentity.roleKey,
            buttonEl: confirmBtn,
            onMismatch: (res) => {
              sigSecurityVerifying = false;
              if (confirmBtn) {
                confirmBtn.disabled = false;
                confirmBtn.classList.remove('is-loading');
              }
              const attempts = (parseInt(modal.dataset.failedAttempts || '0', 10) || 0) + 1;
              modal.dataset.failedAttempts = String(attempts);
              if (bannerEl) {
                bannerEl.textContent =
                  res?.message || 'Signature does not match your official registered signature. Access denied.';
                bannerEl.classList.remove('hidden', 'success');
                bannerEl.classList.add('error');
              }
              if (attempts >= 2) {
                fallbackBoxEl?.classList.remove('hidden');
                if (fallbackChangeBtn) {
                  fallbackChangeBtn.classList.toggle('hidden', !hasSignatureAccessForIdentity());
                }
              }
            },
            onVerified: () => {
              sigSecurityVerifying = false;
              if (confirmBtn) {
                confirmBtn.disabled = false;
                confirmBtn.classList.remove('is-loading');
              }
              modal.dataset.failedAttempts = '0';
              fallbackBoxEl?.classList.add('hidden');
              proceedUnlock(dataUrl, dataUrl);
            },
          });
          return;
        }

        proceedUnlock(dataUrl, dataUrl);
      });
    }

    modal.classList.remove('hidden');
    document.body?.classList?.add('sig-security-locked');
    requestAnimationFrame(() => {
      if (!sigSecurityPad) {
        sigSecurityPad = createFallbackCanvasPad(canvasEl);
      } else {
        sigSecurityPad.clear();
        sigSecurityPad.resize();
      }
      updateSecurityLivePreview();
    });
  }

  function getSavedOfficialSignature(roleKey = '') {
    const Store = global.LeyecoRequisitionStore;
    const identity = resolveUserIdentity();
    const sigState = Store?.getCurrentUserSignatureState
      ? Store.getCurrentUserSignatureState(roleKey || identity.roleKey)
      : null;
    const candidate = String(
      sigState?.specimenSignature || identity?.specimenSignature || ''
    ).trim();
    if (candidate && candidate.startsWith('data:image/')) {
      return candidate;
    }
    return '';
  }

  const sigDocLookupCache = new Map();
  let sigDocLookupInFlight = null;

  async function fetchFastUserSignatureDoc(uid, identity, roleKey = '') {
    if (!uid) return '';
    const cached = sigDocLookupCache.get(uid);
    if (cached && cached.checkedAt && Date.now() - cached.checkedAt < 60000) {
      return cached.sigUrl || '';
    }
    if (sigDocLookupInFlight && sigDocLookupInFlight.uid === uid) {
      return sigDocLookupInFlight.promise;
    }
    const promise = (async () => {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 2200) : null;
      try {
        const resp = await fetch(`/api/pg/doc/user_signatures/${encodeURIComponent(uid)}`, {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller?.signal,
        });
        if (!resp.ok) return '';
        const json = await resp.json().catch(() => null);
        const d = json?.exists ? json.data : null;
        const sigUrl = String(
          d?.specimenSignature || d?.signatureDataUrl || d?.signatureUrl || d?.signature_data_url || ''
        ).trim();
        if (sigUrl && sigUrl.startsWith('data:image/')) {
          const Store = global.LeyecoRequisitionStore;
          const emailKey = String(d?.email || identity?.email || '').trim().toLowerCase();
          if (emailKey && Store?.applyCloudState) {
            Store.applyCloudState({
              userSignatures: {
                [emailKey]: {
                  uid,
                  email: emailKey,
                  fullName: d?.fullName || identity?.name || '',
                  role: d?.role || identity?.role || '',
                  roleKey: d?.roleKey || roleKey || identity?.roleKey || '',
                  department: d?.department || identity?.department || '',
                  specimenSignature: sigUrl,
                  registeredAt: d?.registeredAt || null,
                  updatedAt: d?.updatedAt || null,
                },
              },
            });
          }
          sigDocLookupCache.set(uid, { sigUrl, checkedAt: Date.now() });
          return sigUrl;
        }
        sigDocLookupCache.set(uid, { sigUrl: '', checkedAt: Date.now() });
        return '';
      } catch (_e) {
        return '';
      } finally {
        if (timer) clearTimeout(timer);
        if (sigDocLookupInFlight && sigDocLookupInFlight.uid === uid) {
          sigDocLookupInFlight = null;
        }
      }
    })();
    sigDocLookupInFlight = { uid, promise };
    return promise;
  }

  async function obtainActionSignature({ actionLabel = 'submit', roleKey = '' } = {}) {
    const tryReadLocal = () =>
      getSavedOfficialSignature(roleKey) ||
      (roleKey === 'Warehouse Section Head' ? getSavedOfficialSignature('Warehouse Head') : '') ||
      (roleKey === 'Warehouse Head' ? getSavedOfficialSignature('Warehouse Section Head') : '');

    let existing = tryReadLocal();
    if (existing) {
      return existing;
    }

    const identity = resolveUserIdentity();
    const uid = String(
      identity?.uid || global.LeyecoFirebaseSDK?.getAuthUser?.()?.uid || ''
    ).trim();
    if (uid) {
      const remoteSig = await fetchFastUserSignatureDoc(uid, identity, roleKey);
      if (remoteSig) {
        return remoteSig;
      }
    }

    return await new Promise((resolve) => {
      openSignatureSecurityModal({
        forceSetup: true,
        allowCancel: true,
        actionLabel,
        onVerified: (sigUrl) => {
          if (uid) sigDocLookupCache.delete(uid);
          const finalSig =
            (typeof sigUrl === 'string' && sigUrl.startsWith('data:image/') ? sigUrl : '') ||
            tryReadLocal() ||
            null;
          resolve(finalSig);
        },
        onCancel: () => resolve(null),
      });
    });
  }

  function requireSignatureSecurity({ onVerified = null } = {}) {
    if (typeof onVerified === 'function') {
      try {
        onVerified();
      } catch (_e) {
        // ignore callback errors
      }
    }
    return true;
  }

  function syncSettingsRoleVisibility() {
    const canUseSignature = hasSignatureAccessForIdentity();
    const showSigItem = document.getElementById('showSigSettingsItem');
    const sigItem = document.getElementById('sigChangeSettingsItem');
    const iconRow = document.querySelector('#globalSettingsModal .global-settings-icon-row');
    if (showSigItem) {
      showSigItem.classList.toggle('hidden', !canUseSignature);
    }
    if (sigItem) {
      sigItem.classList.toggle('hidden', !canUseSignature);
    }
    if (iconRow) {
      const visibleCount = Array.from(iconRow.querySelectorAll('.settings-icon-item')).filter(
        (item) => !item.classList.contains('hidden')
      ).length;
      iconRow.classList.toggle('two-items', visibleCount === 2);
      iconRow.classList.toggle('four-items', visibleCount >= 4);
    }
  }

  function openSettingsModal(anchorEl = null) {
    ensureSettingsModals();
    syncSettingsRoleVisibility();
    document.getElementById('globalSettingsFeedback')?.classList.add('hidden');
    const modal = document.getElementById('globalSettingsModal');
    const dialog = modal?.querySelector('.global-settings-dialog');
    if (!modal) return;

    modal.classList.remove('hidden');

    if (dialog) {
      const targetEl = anchorEl || document.getElementById('popoverSettingsBtn') || document.getElementById('userPillBtn');
      const userCard = document.getElementById('userPopoverCard');
      const targetRect = targetEl ? targetEl.getBoundingClientRect() : null;
      const cardRect =
        userCard && getComputedStyle(userCard).visibility !== 'hidden'
          ? userCard.getBoundingClientRect()
          : null;
      const isMobile = window.innerWidth <= 768;

      const dialogWidth = dialog.offsetWidth || 210;
      const dialogHeight = dialog.offsetHeight || 96;

      if (isMobile) {
        const baseTop =
          cardRect && cardRect.height > 0 && targetRect && targetRect.height > 0
            ? Math.max(cardRect.bottom + 26, targetRect.bottom + 42)
            : cardRect && cardRect.height > 0
              ? cardRect.bottom + 26
              : targetRect && targetRect.height > 0
                ? targetRect.bottom + 42
                : 96;
        const maxTop = Math.max(12, window.innerHeight - dialogHeight - 12);
        const top = Math.min(Math.max(12, Math.round(baseTop)), maxTop);
        dialog.style.top = `${top}px`;
        dialog.style.left = '';
        dialog.style.right = '';
      } else if (targetRect && targetRect.width > 0 && targetRect.height > 0) {
        const baseTop =
          cardRect && cardRect.height > 0
            ? Math.max(cardRect.bottom + 26, targetRect.bottom + 42)
            : targetRect.bottom + 42;
        const maxTop = Math.max(12, window.innerHeight - dialogHeight - 12);
        const top = Math.min(Math.max(12, Math.round(baseTop)), maxTop);
        const centerX = targetRect.left + targetRect.width / 2;
        const maxLeft = Math.max(12, window.innerWidth - dialogWidth - 12);
        const left = Math.min(Math.max(12, Math.round(centerX - dialogWidth / 2)), maxLeft);
        dialog.style.top = `${top}px`;
        dialog.style.left = `${left}px`;
        dialog.style.right = 'auto';
      } else {
        dialog.style.top = '72px';
        dialog.style.left = '';
        dialog.style.right = '16px';
      }
    }
  }

  function openSignatureChangeModal() {
    if (!hasSignatureAccessForIdentity()) return;
    ensureSettingsModals();
    syncSettingsRoleVisibility();
    document.getElementById('openSigChangeModalBtn')?.click();
  }

  function formatDisplayDeptLabel(dept) {
    const clean = String(dept || '').replace(/\s*\/\s*Internal Audit\b/gi, '').trim();
    return clean;
  }

  function refreshTopbarIdentity() {
    const identity = resolveUserIdentity();
    const pillBtn = document.getElementById('userPillBtn');
    const topbarAvatar = document.getElementById('topbarAvatarCircle');
    const popoverAvatar = document.getElementById('popoverAvatarCircle');
    const popName = document.getElementById('popoverUserName');
    const popRole = document.getElementById('popoverUserRole');
    const popSecondaryRole = document.getElementById('popoverUserSecondaryRole');
    const popDept = document.getElementById('popoverUserDept');

    const displayPrimaryRole = formatDisplayRole(identity.primaryRole || identity.role);
    const allIdentityRoles = Array.isArray(identity.roles) && identity.roles.length
      ? identity.roles
      : [identity.primaryRole || identity.role, identity.secondaryRole].filter(Boolean);
    const displaySecondaryRole = identity.secondaryRole ? formatDisplayRole(identity.secondaryRole) : '';
    const displayDept = formatDisplayDeptLabel(identity.department);
    const combinedRolesLabel = allIdentityRoles.map((r) => formatDisplayRole(r)).join(' / ') || displayPrimaryRole;

    if (pillBtn) {
      pillBtn.setAttribute('aria-label', `${identity.name} (${combinedRolesLabel}${displayDept ? ` • ${displayDept}` : ''})`);
      pillBtn.removeAttribute('title');
    }
    if (topbarAvatar) topbarAvatar.innerHTML = renderAvatarInner(identity, 22);
    if (popoverAvatar) popoverAvatar.innerHTML = renderAvatarInner(identity, 42);
    if (popName) popName.textContent = identity.name;
    const editProfAvatar = document.getElementById('editProfileAvatarPreview');
    const editProfName = document.getElementById('editProfileAvatarName');
    if (editProfAvatar) editProfAvatar.innerHTML = renderAvatarInner(identity, 28);
    if (editProfName) editProfName.textContent = identity.name;

    const rolesStackEl = document.getElementById('popoverRolesStack');
    if (rolesStackEl) {
      const hasMulti = allIdentityRoles.length > 1;
      const distinctUrls = new Set(
        allIdentityRoles.map((r) => normalizePortalPath(getPortalRedirectForRole(r))).filter(Boolean)
      );
      const hasDistinctPortals = distinctUrls.size > 1;
      const pillsHtml = allIdentityRoles
        .map((rName, idx) => {
          const idAttr =
            idx === 0
              ? ' id="popoverUserRole"'
              : idx === 1
                ? ' id="popoverUserSecondaryRole"'
                : '';
          const cls = idx === 0 ? 'popover-role-badge' : 'popover-role-badge popover-role-badge-secondary';
          const portalUrl = getPortalRedirectForRole(rName);
          const isCur = isCurrentPortalUrl(portalUrl);
          const extraCls = hasDistinctPortals ? (isCur ? ' is-current-portal' : ' is-switchable') : '';
          const titleAttr = hasDistinctPortals
            ? isCur
              ? ` title="Current portal: ${escapeHtml(formatDisplayRole(rName))}"`
              : ` title="Switch to ${escapeHtml(formatDisplayRole(rName))} portal" role="button" tabindex="0" data-switch-role-url="${escapeHtml(portalUrl)}"`
            : '';
          return `<span class="${cls}${extraCls}"${idAttr}${titleAttr}>${escapeHtml(formatDisplayRole(rName))}</span>`;
        })
        .join('');
      const isAdminActor = Boolean(identity.isSessionAdmin || identity.isAdmin);
      const hasRemovableRoles = isAdminActor && allIdentityRoles.some((r) => String(r || '').trim().toLowerCase() !== 'admin' && String(r || '').trim().toLowerCase() !== 'super_admin');
      rolesStackEl.innerHTML = pillsHtml;
      rolesStackEl.querySelectorAll('.popover-role-badge[data-switch-role-url]').forEach((el) => {
        el.addEventListener('click', (ev) => {
          const url = el.getAttribute('data-switch-role-url');
          if (!url) return;
          ev.preventDefault();
          ev.stopPropagation();
          window.location.href = url;
        });
        el.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            const url = el.getAttribute('data-switch-role-url');
            if (!url) return;
            ev.preventDefault();
            ev.stopPropagation();
            window.location.href = url;
          }
        });
      });
      const menuAddBtn = document.getElementById('popoverAddRoleBtn');
      const menuAddLabel = document.getElementById('popoverAddRoleMenuLabel');
      const menuRemoveBtn = document.getElementById('popoverRemoveRoleBtn');
      if (menuAddBtn) {
        const addTitle = isAdminActor ? 'Add Role' : 'Request Additional Role';
        menuAddBtn.title = addTitle;
        menuAddBtn.setAttribute('aria-label', addTitle);
      }
      if (menuAddLabel) {
        menuAddLabel.textContent = isAdminActor ? 'Add Role' : 'Request Role';
      }
      if (menuRemoveBtn) {
        menuRemoveBtn.classList.toggle('hidden', !hasRemovableRoles);
      }
      document.getElementById('dualRoleSwitchTab')?.remove();
    } else {
      if (popRole) popRole.textContent = displayPrimaryRole;
      if (popSecondaryRole) {
        popSecondaryRole.textContent = displaySecondaryRole;
        popSecondaryRole.classList.toggle('hidden', !displaySecondaryRole);
      }
      syncDualRoleSwitcher(identity, popRole, popSecondaryRole);
    }

    if (popDept) {
      popDept.textContent = displayDept || 'Set Department';
      popDept.classList.remove('hidden');
    }
    syncSettingsRoleVisibility();
  }

  const REQUESTABLE_NON_ADMIN_ROLES = [
    'Requestor',
    'Department Head',
    'Warehouse Head',
    'Budget Officer',
    'Internal Auditor',
    'General Manager',
    'BAC Member',
    'BAC Vice-Chairperson',
    'BAC Chairperson',
    'BAC Secretary',
  ];

  const ADMIN_ASSIGNABLE_ROLES = [
    'Requestor',
    'Department Head',
    'Warehouse Head',
    'Budget Officer',
    'Internal Auditor',
    'General Manager',
    'BAC Member',
    'BAC Vice-Chairperson',
    'BAC Chairperson',
    'BAC Secretary',
  ];

  async function openAdminAddRoleModal(initialMode = 'add') {
    document.getElementById('roleRequestModalBackdrop')?.remove();
    const isRemoveMode = initialMode === 'remove';
    const identity = resolveUserIdentity();
    const cached = readCachedSessionUser() || {};

    const canonRole = (r) => {
      const s = String(r || '').trim().toLowerCase();
      if (s === 'warehouse head' || s === 'warehouse section head') return 'warehouse head';
      if (s === 'auditor' || s === 'internal auditor') return 'internal auditor';
      if (s === 'bac vice -chairperson' || s === 'bac vice-chairperson') return 'bac vice-chairperson';
      if (s === 'bac secretary' || s === 'bac_secretary') return 'bac_secretary';
      if (s === 'requester' || s === 'requestor') return 'requestor';
      return s;
    };

    const getCurrentRoles = () => {
      const idNow = resolveUserIdentity();
      const base = Array.isArray(idNow.roles) && idNow.roles.length
        ? idNow.roles
        : [idNow.primaryRole || idNow.role, idNow.secondaryRole].filter(Boolean);
      const list = [];
      const seen = new Set();
      ['Admin', ...base].forEach((r) => {
        const clean = String(r || '').trim();
        const key = canonRole(clean);
        if (!clean || !key || seen.has(key)) return;
        seen.add(key);
        list.push(clean);
      });
      return list;
    };

    const backdrop = document.createElement('div');
    backdrop.id = 'roleRequestModalBackdrop';
    backdrop.className = 'role-req-modal-backdrop';
    backdrop.innerHTML = `
      <div class="role-req-modal-card" role="dialog" aria-modal="true" aria-labelledby="adminAddRoleTitle">
        <div class="role-req-modal-head">
          <div>
            <h3 id="adminAddRoleTitle">${isRemoveMode ? 'Remove Role' : 'Add Role'}</h3>
            <p class="role-req-modal-sub">${isRemoveMode ? 'Click the × button beside any role below to delete it from your account.' : 'Assign additional role(s) directly to your Admin account.'}</p>
          </div>
          <button type="button" class="role-req-modal-close" id="adminRoleCloseBtn" aria-label="Close">&#10005;</button>
        </div>
        <div class="role-req-section">
          <span class="role-req-label">Your Current Role(s)</span>
          <div class="role-req-pills" id="adminCurrentRolesPills"></div>
        </div>
        <form id="adminAddRoleForm" class="role-req-form${isRemoveMode ? ' hidden' : ''}">
          <div class="role-req-field">
            <label for="adminAddRoleSelect">Select Role to Add</label>
            <select id="adminAddRoleSelect" required>
              <option value="">Select role to add...</option>
            </select>
          </div>
          <div id="adminAddRoleMsg" class="role-req-msg hidden"></div>
          <div class="role-req-actions">
            <button type="button" class="role-req-btn-cancel" id="adminRoleCancelBtn">Close</button>
            <button type="submit" class="role-req-btn-submit" id="adminRoleSubmitBtn">Add Role</button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(backdrop);

    const pillsEl = backdrop.querySelector('#adminCurrentRolesPills');
    const selectEl = backdrop.querySelector('#adminAddRoleSelect');
    const msgEl = backdrop.querySelector('#adminAddRoleMsg');
    const submitBtn = backdrop.querySelector('#adminRoleSubmitBtn');

    const closeModal = () => backdrop.remove();
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal();
    });
    backdrop.querySelector('#adminRoleCloseBtn')?.addEventListener('click', closeModal);
    backdrop.querySelector('#adminRoleCancelBtn')?.addEventListener('click', closeModal);

    const showMsg = (text, isErr = false) => {
      if (!msgEl) return;
      msgEl.textContent = text;
      msgEl.className = `role-req-msg${isErr ? ' is-error' : ' is-success'}`;
    };

    const persistRoles = async (nextRoles, successText) => {
      const cleaned = [];
      const seen = new Set();
      nextRoles.forEach((r) => {
        const clean = String(r || '').trim();
        const k = canonRole(clean);
        if (!clean || !k || seen.has(k)) return;
        seen.add(k);
        cleaned.push(clean);
      });
      if (!cleaned.some((r) => canonRole(r) === 'admin')) {
        cleaned.unshift('Admin');
      }
      const primary = cleaned[0] || 'Admin';
      const secondary = cleaned[1] || '';

      try {
        const res = await global.LeyecoData.fetch('admin/update_role', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            user_id: cached.id,
            uid: cached.uid || global.LeyecoFirebaseSDK?.getAuthUser?.()?.uid || '',
            email: cached.email || identity.email || '',
            role: primary,
            secondary_role: secondary,
            roles: cleaned,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
          showMsg(data.error || 'Unable to update roles right now.', true);
          return false;
        }
        if (sessionUserCache && typeof sessionUserCache === 'object') {
          sessionUserCache = Object.assign({}, sessionUserCache, {
            role: primary,
            secondary_role: secondary,
            secondaryRole: secondary,
            roles: cleaned,
          });
        }
        refreshTopbarIdentity();
        renderModalState();
        showMsg(successText, false);
        try {
          global.dispatchEvent(new CustomEvent('leyeco:users-live-changed', { detail: { source: 'admin-self-role' } }));
        } catch (_e) {
          // ignore
        }
        return true;
      } catch (_err) {
        showMsg('Connection error while saving role.', true);
        return false;
      }
    };

    const renderModalState = () => {
      const currentRoles = getCurrentRoles();
      const blocked = new Set(currentRoles.map(canonRole));
      if (pillsEl) {
        pillsEl.innerHTML = currentRoles
          .map((r) => {
            const isPrimaryAdmin = canonRole(r) === 'admin';
            const removeBtn = isPrimaryAdmin
              ? ''
              : `<button type="button" class="role-req-pill-remove" data-admin-remove-role="${escapeHtml(r)}" title="Remove ${escapeHtml(formatDisplayRole(r))}" aria-label="Remove ${escapeHtml(formatDisplayRole(r))}">&times;</button>`;
            return `<span class="popover-role-badge${isPrimaryAdmin ? '' : ' popover-role-badge-secondary popover-role-badge-removable'}">${escapeHtml(formatDisplayRole(r))}${removeBtn}</span>`;
          })
          .join('');
        pillsEl.querySelectorAll('[data-admin-remove-role]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const targetRole = btn.getAttribute('data-admin-remove-role');
            if (!targetRole) return;
            btn.disabled = true;
            const remaining = getCurrentRoles().filter((x) => canonRole(x) !== canonRole(targetRole));
            const ok = await persistRoles(remaining, `Removed "${formatDisplayRole(targetRole)}".`);
            if (!ok) btn.disabled = false;
          });
        });
      }
      if (selectEl) {
        const available = ADMIN_ASSIGNABLE_ROLES.filter((r) => !blocked.has(canonRole(r)));
        if (!available.length) {
          selectEl.innerHTML = '<option value="">All roles are already assigned</option>';
          if (submitBtn) submitBtn.disabled = true;
        } else {
          selectEl.innerHTML =
            '<option value="">Select role to add...</option>' +
            available.map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(formatDisplayRole(r))}</option>`).join('');
          if (submitBtn) submitBtn.disabled = false;
        }
      }
    };

    renderModalState();

    backdrop.querySelector('#adminAddRoleForm')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const pickedRole = String(selectEl?.value || '').trim();
      if (!pickedRole) {
        showMsg('Please select a role to add.', true);
        return;
      }
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Saving...';
      }
      const nextRoles = [...getCurrentRoles(), pickedRole];
      await persistRoles(nextRoles, `Added "${formatDisplayRole(pickedRole)}" to your account.`);
      if (submitBtn) {
        submitBtn.textContent = 'Add Role';
      }
    });
  }

  async function openRequestAdditionalRoleModal() {
    document.getElementById('roleRequestModalBackdrop')?.remove();
    const identity = resolveUserIdentity();
    const currentRoles = Array.isArray(identity.roles) && identity.roles.length
      ? identity.roles
      : [identity.primaryRole || identity.role, identity.secondaryRole].filter(Boolean);

    const canonRole = (r) => {
      const s = String(r || '').trim().toLowerCase();
      if (s === 'warehouse head' || s === 'warehouse section head') return 'warehouse head';
      if (s === 'auditor' || s === 'internal auditor') return 'internal auditor';
      if (s === 'bac vice -chairperson' || s === 'bac vice-chairperson') return 'bac vice-chairperson';
      if (s === 'bac secretary' || s === 'bac_secretary') return 'bac_secretary';
      if (s === 'requester' || s === 'requestor') return 'requestor';
      return s;
    };

    const backdrop = document.createElement('div');
    backdrop.id = 'roleRequestModalBackdrop';
    backdrop.className = 'role-req-modal-backdrop';
    backdrop.innerHTML = `
      <div class="role-req-modal-card" role="dialog" aria-modal="true" aria-labelledby="roleReqModalTitle">
        <div class="role-req-modal-head">
          <div>
            <h3 id="roleReqModalTitle">Request Additional Role</h3>
              </div>
          <button type="button" class="role-req-modal-close" id="roleReqCloseBtn" aria-label="Close">&#10005;</button>
        </div>
        <div class="role-req-section">
          <span class="role-req-label">Your Current Role(s)</span>
          <div class="role-req-pills">
            ${currentRoles.map((r) => `<span class="popover-role-badge">${escapeHtml(formatDisplayRole(r))}</span>`).join('')}
          </div>
        </div>
        <div class="role-req-section" id="roleReqPendingListWrap">
          <span class="role-req-label">Your Role Requests</span>
          <div id="roleReqHistoryList" class="role-req-history-list"><small>Loading requests...</small></div>
        </div>
        <form id="roleReqForm" class="role-req-form">
          <div class="role-req-field">
            <label for="roleReqSelect">Role to Request</label>
            <select id="roleReqSelect" required>
              <option value="">Loading available roles...</option>
            </select>
          </div>
          <div class="role-req-field">
            <label for="roleReqReason">Reason (Optional)</label>
            <input type="text" id="roleReqReason" maxlength="300" placeholder="e.g., Designated as alternate Budget Officer..." />
          </div>
          <div id="roleReqFormMsg" class="role-req-msg hidden"></div>
          <div class="role-req-actions">
            <button type="button" class="role-req-btn-cancel" id="roleReqCancelBtn">Close</button>
            <button type="submit" class="role-req-btn-submit" id="roleReqSubmitBtn">Submit Request</button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(backdrop);

    let onLiveRoleReqUpdate = null;
    const closeModal = () => {
      if (onLiveRoleReqUpdate) {
        window.removeEventListener('leyeco:role-requests-live-changed', onLiveRoleReqUpdate);
        onLiveRoleReqUpdate = null;
      }
      backdrop.remove();
    };
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal();
    });
    backdrop.querySelector('#roleReqCloseBtn')?.addEventListener('click', closeModal);
    backdrop.querySelector('#roleReqCancelBtn')?.addEventListener('click', closeModal);

    const selectEl = backdrop.querySelector('#roleReqSelect');
    const historyEl = backdrop.querySelector('#roleReqHistoryList');
    const msgEl = backdrop.querySelector('#roleReqFormMsg');
    const submitBtn = backdrop.querySelector('#roleReqSubmitBtn');
    const sdk = global.LeyecoFirebaseSDK;

    const showMsg = (text, isErr = false) => {
      if (!msgEl) return;
      msgEl.textContent = text;
      msgEl.className = `role-req-msg${isErr ? ' is-error' : ' is-success'}`;
    };

    const populateOptions = (pendingRoleKeys) => {
      if (!selectEl) return;
      const blocked = new Set([...currentRoles.map(canonRole), ...pendingRoleKeys]);
      const available = REQUESTABLE_NON_ADMIN_ROLES.filter((r) => !blocked.has(canonRole(r)));
      if (!available.length) {
        selectEl.innerHTML = '<option value="">No additional roles available</option>';
        if (submitBtn) submitBtn.disabled = true;
        return;
      }
      selectEl.innerHTML =
        '<option value="">Select role to request...</option>' +
        available.map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('');
      if (submitBtn) submitBtn.disabled = false;
    };

    const loadMyRequests = async () => {
      let mine = [];
      let loadFailed = false;
      if (sdk && typeof sdk.fetchRoleRequests === 'function') {
        try {
          mine = await sdk.fetchRoleRequests({ isAdminView: false });
        } catch (err) {
          loadFailed = true;
          console.warn('Unable to load role requests right now:', err?.message || err);
        }
      }
      const pendingKeys = new Set(
        mine.filter((r) => r.status === 'pending').map((r) => canonRole(r.requestedRole))
      );
      populateOptions(pendingKeys);
      if (!historyEl) return;
      if (!mine.length) {
        historyEl.innerHTML = loadFailed
          ? '<small class="role-req-empty">Temporarily unable to load role requests. Please reopen or try again.</small>'
          : '<small class="role-req-empty">No submitted role requests yet.</small>';
        return;
      }
      historyEl.innerHTML = mine
        .slice(0, 6)
        .map((r) => {
          const stLabel = r.status === 'approved' ? 'Approved' : r.status === 'rejected' ? 'Disapproved' : 'Pending';
          const stCls = r.status === 'approved' ? 'is-approved' : r.status === 'rejected' ? 'is-rejected' : 'is-pending';
          const cancelBtn = r.status === 'pending'
            ? `<button type="button" class="role-req-mini-cancel" data-cancel-rolereq="${escapeHtml(r.requestId)}">Cancel</button>`
            : '';
          const noteHtml = r.adminNote ? `<div class="role-req-note">Admin: ${escapeHtml(r.adminNote)}</div>` : '';
          return `<div class="role-req-item">
            <div class="role-req-item-main">
              <strong>${escapeHtml(formatDisplayRole(r.requestedRole))}</strong>
              <span class="role-req-status ${stCls}">${stLabel}</span>
            </div>
            ${noteHtml}
            ${cancelBtn}
          </div>`;
        })
        .join('');
      historyEl.querySelectorAll('[data-cancel-rolereq]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const reqId = btn.getAttribute('data-cancel-rolereq');
          if (!reqId || !sdk?.deleteRoleRequest) return;
          btn.disabled = true;
          const ok = await sdk.deleteRoleRequest(reqId);
          if (ok) {
            showMsg('Pending role request cancelled.', false);
            await loadMyRequests();
          } else {
            btn.disabled = false;
            showMsg('Unable to cancel request.', true);
          }
        });
      });
    };

    populateOptions(new Set());
    loadMyRequests();
    onLiveRoleReqUpdate = () => {
      if (!document.body.contains(backdrop)) {
        closeModal();
        return;
      }
      loadMyRequests();
    };
    window.addEventListener('leyeco:role-requests-live-changed', onLiveRoleReqUpdate);

    backdrop.querySelector('#roleReqForm')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const requestedRole = String(selectEl?.value || '').trim();
      const reason = String(backdrop.querySelector('#roleReqReason')?.value || '').trim();
      if (!requestedRole) {
        showMsg('Please select a role to request.', true);
        return;
      }
      if (!sdk || typeof sdk.createRoleRequest !== 'function') {
        showMsg('Cloud service is unavailable right now. Please refresh.', true);
        return;
      }
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Submitting...';
      }
      try {
        const res = await sdk.createRoleRequest({
          requestedRole,
          reason: reason || `Requesting additional role: ${requestedRole}.`,
          userName: identity.name,
          userEmail: identity.email,
          department: identity.department,
          currentRoles,
          currentRole: identity.primaryRole || identity.role,
          currentSecondaryRole: identity.secondaryRole || '',
        });
        if (!res?.ok) {
          showMsg(res?.error || 'Could not submit role request.', true);
          return;
        }
        try {
          if (global.LeyecoRequisitionStore?.addNotification) {
            global.LeyecoRequisitionStore.addNotification(
              {
                targetRole: 'Admin',
                title: `Role Request: ${requestedRole}`,
                message: `${identity.name} (${identity.department || 'Staff'}) requested additional role: ${requestedRole}.`,
                type: 'role_request',
                ref: res.requestId,
              },
              { skipRemote: false }
            );
          } else if (sdk.createNotification) {
            sdk.createNotification({
              targetRole: 'Admin',
              title: `Role Request: ${requestedRole}`,
              message: `${identity.name} (${identity.department || 'Staff'}) requested additional role: ${requestedRole}.`,
              type: 'role_request',
              ref: res.requestId,
            }).catch(() => {});
          }
        } catch (_e) {
          // non-fatal
        }
        const reasonInput = backdrop.querySelector('#roleReqReason');
        if (reasonInput) reasonInput.value = '';
        showMsg(`Request for "${requestedRole}" submitted! Waiting for Admin approval.`, false);
        await loadMyRequests();
      } catch (_err) {
        showMsg('Failed to submit request. Please try again.', true);
      } finally {
        if (submitBtn) {
          submitBtn.textContent = 'Submit Request';
        }
      }
    });
  }

  function normalizePortalPath(urlStr) {
    return String(urlStr || '')
      .replace(/^\.\.\//, '/')
      .replace(/^\/html\//, '/')
      .replaceAll('\\', '/')
      .toLowerCase();
  }

  function isCurrentPortalUrl(portalUrl) {
    const curPath = String(window.location.pathname || '')
      .replaceAll('\\', '/')
      .toLowerCase();
    const targetTail = normalizePortalPath(portalUrl);
    return Boolean(targetTail) && curPath.endsWith(targetTail);
  }

  function prefetchPortalHtml(portalUrl) {
    if (!portalUrl || typeof document === 'undefined') return;
    try {
      const normalized = String(portalUrl).trim();
      if (!normalized) return;
      const selector = `link[rel="prefetch"][data-role-prefetch="${normalized}"]`;
      if (document.head && !document.head.querySelector(selector)) {
        const link = document.createElement('link');
        link.rel = 'prefetch';
        link.as = 'document';
        link.href = normalized;
        link.dataset.rolePrefetch = normalized;
        document.head.appendChild(link);
      }
    } catch (_err) {
      // ignore
    }
  }

  function bindRoleBadgePortalLink(badgeEl, roleName, portalUrl, isDualRole) {
    if (!badgeEl) return;
    const isCurrent = isCurrentPortalUrl(portalUrl);
    badgeEl.classList.toggle('is-switchable', isDualRole && !isCurrent);
    badgeEl.classList.toggle('is-current-portal', isDualRole && isCurrent);
    if (isDualRole && roleName && portalUrl) {
      if (isCurrent) {
        badgeEl.setAttribute('title', `Current portal: ${formatDisplayRole(roleName)}`);
        badgeEl.removeAttribute('role');
        badgeEl.removeAttribute('tabindex');
        badgeEl.dataset.switchRoleUrl = '';
      } else {
        badgeEl.setAttribute('title', `Switch to ${formatDisplayRole(roleName)} portal`);
        badgeEl.setAttribute('role', 'button');
        badgeEl.setAttribute('tabindex', '0');
        badgeEl.dataset.switchRoleUrl = portalUrl;
        prefetchPortalHtml(portalUrl);
      }
    } else {
      badgeEl.removeAttribute('title');
      badgeEl.removeAttribute('role');
      badgeEl.removeAttribute('tabindex');
      badgeEl.dataset.switchRoleUrl = '';
    }
    if (!badgeEl.dataset.switchBound) {
      badgeEl.dataset.switchBound = '1';
      const navigate = (ev) => {
        const targetUrl = badgeEl.dataset.switchRoleUrl;
        if (!targetUrl) return;
        ev.preventDefault();
        ev.stopPropagation();
        window.location.href = targetUrl;
      };
      const warm = () => {
        const targetUrl = badgeEl.dataset.switchRoleUrl;
        if (targetUrl) prefetchPortalHtml(targetUrl);
      };
      badgeEl.addEventListener('pointerenter', warm, { passive: true });
      badgeEl.addEventListener('focus', warm, { passive: true });
      badgeEl.addEventListener('click', navigate);
      badgeEl.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') navigate(ev);
      });
    }
  }

  function syncDualRoleSwitcher(identity, popRoleEl, popSecEl) {
    const primaryRole = String(identity?.primaryRole || identity?.role || '').trim();
    const secondaryRole = String(identity?.secondaryRole || '').trim();
    const primaryUrl = primaryRole ? getPortalRedirectForRole(primaryRole) : '';
    const secondaryUrl = secondaryRole ? getPortalRedirectForRole(secondaryRole) : '';
    const hasDistinctDualPortals = Boolean(
      secondaryRole &&
        primaryUrl &&
        secondaryUrl &&
        normalizePortalPath(primaryUrl) !== normalizePortalPath(secondaryUrl)
    );

    bindRoleBadgePortalLink(popRoleEl, primaryRole, primaryUrl, hasDistinctDualPortals);
    bindRoleBadgePortalLink(popSecEl, secondaryRole, secondaryUrl, hasDistinctDualPortals);

    document.getElementById('dualRoleSwitchTab')?.remove();
  }

  const PENDING_NAV_KEY = 'leyeco_pending_nav';

  function getPortalNotifications(roleKey) {
    if (global.LeyecoRequisitionStore?.getNotifications) {
      return global.LeyecoRequisitionStore.getNotifications(roleKey);
    }
    return [];
  }

  function markNotifReadById(id) {
    if (global.LeyecoRequisitionStore?.markNotificationRead) {
      global.LeyecoRequisitionStore.markNotificationRead(id);
    }
  }

  function resolveNotificationRoute(n) {
    if (!n) return null;
    const title = String(n.title || '').toLowerCase();
    const target = String(n.targetRole || '').toLowerCase();
    const type = String(n.type || '').toLowerCase();
    const ref = String(n.ref || '').trim();

    if (
      title.includes('incoming delivery') ||
      (type === 'delivery' &&
        (title.includes('issued') || ref.toUpperCase().startsWith('PO-')) &&
        !title.includes('completed') &&
        !title.includes('closed'))
    ) {
      if (target === 'requestor') {
        return { pagePath: 'requestor/dashboard.html', view: 'history', ref };
      }
      return { pagePath: 'warehouse/receiving.html', view: 'inspect', ref };
    }

    if (type === 'delivery' || title.includes('completed') || title.includes('closed')) {
      if (target === 'purchaser') {
        return { pagePath: 'procurement/po_hub.html', view: 'history', ref };
      }
      if (target === 'requestor') {
        return { pagePath: 'requestor/dashboard.html', view: 'history', ref };
      }
      return { pagePath: 'warehouse/receiving.html', view: 'archive', ref };
    }

    if (target === 'bac secretary' || target === 'bac_secretary') {
      return { pagePath: 'bac/canvassing.html', view: 'form', ref };
    }

    if (
      target === 'bac' ||
      target === 'bac member' ||
      target === 'bac member 2' ||
      target === 'bac vice-chairperson' ||
      target === 'bac vice -chairperson' ||
      target === 'bac chairperson'
    ) {
      return { pagePath: 'bac/abstract.html', view: 'form', ref };
    }

    if (type === 'aoc' || title.includes('aoc') || title.includes('abstract')) {
      return { pagePath: 'bac/abstract.html', view: 'form', ref };
    }

    if (title.includes('canvass')) {
      return { pagePath: 'bac/canvassing.html', view: 'form', ref };
    }

    if (isWelcomeLoginNotif(n)) {
      return null;
    }

    if (title.includes('account activated') || (target === 'user' && title.includes('account'))) {
      const cached = readCachedSessionUser();
      const home = cached?.role ? global.LeyecoData?.roleRedirect?.(cached.role) : '';
      if (home) {
        return { pagePath: String(home).replace(/^\.\.\//, ''), view: '', ref };
      }
      return { pagePath: 'requestor/dashboard.html', view: '', ref };
    }

    if (
      target !== 'admin' &&
      !title.includes('security signature registered') &&
      (title.includes('signature request') || (type === 'signature' && title.includes('signature') && !ref.toUpperCase().startsWith('RF-')))
    ) {
      return { modal: 'sig-change', ref };
    }

    if (target === 'admin' || title.includes('signature change') || title.includes('registration') || title.includes('role request') || type === 'role_request') {
      if (
        type === 'role_request' ||
        title.includes('role request') ||
        ref.toLowerCase().startsWith('rolereq_')
      ) {
        return { pagePath: 'admin/dashboard.html', view: 'role-requests', ref };
      }
      if (title.includes('registration') || title.includes('account')) {
        return { pagePath: 'admin/dashboard.html', view: 'active-users', ref };
      }
      if (
        type === 'requisition' ||
        ref.toUpperCase().startsWith('RF-') ||
        title.includes('requisition') ||
        (type === 'warning' && ref.toUpperCase().startsWith('RF-'))
      ) {
        return { pagePath: 'admin/dashboard.html', view: 'requisitions', ref };
      }
      return { pagePath: 'admin/dashboard.html', view: 'sig-requests', ref };
    }

    if (target === 'department head') {
      return { pagePath: 'approvals/dept_head.html', view: 'awaiting', ref };
    }
    if (target === 'warehouse section head') {
      return { pagePath: 'approvals/warehouse_check.html', view: 'awaiting', ref };
    }
    if (target === 'budget officer') {
      return { pagePath: 'approvals/budget_officer.html', view: 'awaiting', ref };
    }
    if (target === 'auditor') {
      return { pagePath: 'approvals/auditor.html', view: 'awaiting', ref };
    }
    if (target === 'general manager') {
      return { pagePath: 'approvals/general_manager.html', view: 'awaiting', ref };
    }

    if (target === 'requestor' || target === 'user') {
      if (title.includes('disapproved') || title.includes('returned')) {
        return { pagePath: 'requestor/dashboard.html', view: 'returned', ref };
      }
      if (title.includes('ready for bac') || title.includes('approved')) {
        return { pagePath: 'requestor/dashboard.html', view: 'approved', ref };
      }
      return { pagePath: 'requestor/dashboard.html', view: 'pending', ref };
    }

    if (ref.toUpperCase().startsWith('PO-')) {
      return { pagePath: 'bac/canvassing.html', view: 'form', ref };
    }
    return null;
  }

  function closeUserPopoverImmediately(forceKeepClosed = true) {
    const wrap = document.getElementById('userMenuWrap');
    const pillBtn = document.getElementById('userPillBtn');
    const settingsModal = document.getElementById('globalSettingsModal');

    settingsModal?.__cancelHoverClose?.();
    settingsModal?.classList.add('hidden');

    if (wrap) {
      wrap.classList.remove('open', 'hover-open');
      if (forceKeepClosed) {
        wrap.classList.add('force-closed');
      } else {
        wrap.classList.remove('force-closed');
      }
    }
    const profMenuWrap = document.getElementById('popoverProfileMenuWrap');
    const profMenuBtn = document.getElementById('popoverProfileMenuBtn');
    profMenuWrap?.classList.remove('open');
    profMenuBtn?.setAttribute('aria-expanded', 'false');
    pillBtn?.setAttribute('aria-expanded', 'false');
    pillBtn?.blur();
  }

  function closeNotifPopoverImmediately(forceKeepClosed = true) {
    const notifWrap = document.getElementById('notifMenuWrap');
    const notifBtn = document.getElementById('notifBellBtn');
    const settingsWrap = document.getElementById('notifSettingsWrap');
    const settingsDropdown = document.getElementById('notifSettingsDropdown');
    const settingsBtn = document.getElementById('notifSettingsBtn');

    settingsWrap?.classList.remove('open');
    settingsDropdown?.classList.add('hidden');
    settingsBtn?.setAttribute('aria-expanded', 'false');

    if (notifWrap) {
      notifWrap.classList.remove('open', 'hover-open');
      if (forceKeepClosed) {
        notifWrap.classList.add('force-closed');
      } else {
        notifWrap.classList.remove('force-closed');
      }
    }
    notifBtn?.setAttribute('aria-expanded', 'false');
    notifBtn?.blur();
  }

  function closeBgmPopoverImmediately(forceKeepClosed = true) {
    const bgmWrap = document.getElementById('bgmMenuWrap');
    const bgmBtn = document.getElementById('popoverMusicBtn') || document.getElementById('bgmMenuBtn');
    if (bgmWrap) {
      bgmWrap.classList.remove('open', 'hover-open');
      if (forceKeepClosed) {
        bgmWrap.classList.add('force-closed');
      } else {
        bgmWrap.classList.remove('force-closed');
      }
    }
    bgmBtn?.setAttribute('aria-expanded', 'false');
  }

  function navigateFromNotification(n) {
    if (!n) return;
    if (isWelcomeLoginNotif(n)) {
      const identity = resolveUserIdentity();
      markWelcomeToastHandledInSession(identity, { dismissed: true });
      markMatchingWelcomeNotifsRead(identity);
      document.querySelectorAll('.leyeco-headsup-toast[data-welcome-toast="1"]').forEach((el) => {
        if (typeof el.__dismissHeadsUp === 'function') el.__dismissHeadsUp();
        else el.remove();
      });
    } else {
      markNotifReadById(n.id);
    }
    closeNotifPopoverImmediately();
    closeNotificationHistoryView(true);
    renderTopbarNotifications();

    const route = resolveNotificationRoute(n);
    if (!route) return;

    if (route.modal === 'sig-change') {
      openSignatureChangeModal();
      return;
    }

    const cachedUser = readCachedSessionUser();
    if (cachedUser && !isRoleAllowedOnPath(cachedUser, '/' + route.pagePath)) {
      return;
    }

    const currentPath = window.location.pathname.replaceAll('\\', '/').toLowerCase();
    if (currentPath.endsWith('/' + route.pagePath.toLowerCase())) {
      global.__leyecoPendingNav = route;
      window.dispatchEvent(new CustomEvent('leyeco:navigate', { detail: route }));
      return;
    }

    try {
      sessionStorage.setItem(PENDING_NAV_KEY, JSON.stringify(route));
    } catch (e) {
      // ignore storage errors
    }
    window.location.href = '../' + route.pagePath;
  }

  let savedHeaderSnapshot = null;

  function ensureNotificationHistorySection() {
    const main = document.querySelector('main.main-content') || document.querySelector('main');
    if (!main) return null;

    let section = document.getElementById('notifHistoryView');
    if (section) return section;

    section = document.createElement('section');
    section.id = 'notifHistoryView';
    section.className = 'panel-card notif-history-panel-3d hidden no-print';
    section.innerHTML = `
      <div class="panel-head notif-history-head">
        <div class="notif-history-title-row">
          <h2>Notification History</h2>
          <button type="button" id="notifClearHistoryBtn" class="notif-history-icon-btn notif-history-clear-btn" aria-label="Clear History" title="Clear History">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="3" y1="6" x2="18" y2="6"></line><line x1="3" y1="12" x2="13" y2="12"></line><line x1="3" y1="18" x2="11" y2="18"></line><line x1="16" y1="13" x2="22" y2="19"></line><line x1="22" y1="13" x2="16" y2="19"></line></svg>
          </button>
        </div>
        <div class="notif-history-controls">
          <input type="text" id="notifHistorySearch" class="mini-search" placeholder="Search title, RF/PO ref, or message..." />
          <select id="notifHistoryFilter" class="filter-select" aria-label="Filter notification type">
            <option value="">All Types</option>
            <option value="delivery">Deliveries</option>
            <option value="signature">Signatures</option>
            <option value="aoc">AOC &amp; Bids</option>
            <option value="requisition">Requisitions</option>
            <option value="warning">Returned / Warnings</option>
            <option value="info">General Info</option>
          </select>
        </div>
      </div>
      <div id="notifHistoryList" class="notif-history-list"></div>
    `;

    const banner = main.querySelector('.alert-banner');
    if (banner && banner.nextSibling) {
      main.insertBefore(section, banner.nextSibling);
    } else {
      main.appendChild(section);
    }

    document.getElementById('notifHistorySearch')?.addEventListener('input', renderNotificationHistoryView);
    document.getElementById('notifHistoryFilter')?.addEventListener('change', renderNotificationHistoryView);
    document.getElementById('notifClearHistoryBtn')?.addEventListener('click', () => {
      const roleKey = resolveUserIdentity().roleKey;
      if (global.LeyecoRequisitionStore?.clearReadNotifications) {
        global.LeyecoRequisitionStore.clearReadNotifications(roleKey);
      }
      renderNotificationHistoryView();
      renderTopbarNotifications();
    });

    return section;
  }

  function renderNotificationHistoryView() {
    const listEl = document.getElementById('notifHistoryList');
    if (!listEl) return;

    const identity = resolveUserIdentity();
    const q = (document.getElementById('notifHistorySearch')?.value || '').trim().toLowerCase();
    const typeFilter = (document.getElementById('notifHistoryFilter')?.value || '').trim().toLowerCase();

    const readItems = getPortalNotifications(identity.roleKey).filter((n) => {
      if (!n.read) return false;
      const matchesType = !typeFilter || String(n.type || 'info').toLowerCase() === typeFilter;
      const matchesSearch =
        !q ||
        (n.title || '').toLowerCase().includes(q) ||
        (n.message || '').toLowerCase().includes(q) ||
        (n.ref || '').toLowerCase().includes(q);
      return matchesType && matchesSearch;
    });

    if (!readItems.length) {
      listEl.innerHTML = `<div class="notif-empty">No viewed notifications in history match your current filter.</div>`;
      return;
    }

    listEl.innerHTML = readItems
      .map(
        (n) => `
          <div class="notif-history-card">
            <div class="notif-history-main">
              <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;">
                <strong>${escapeHtml(formatDisplayNotifText(n.title))}</strong>
              </div>
              <p>${escapeHtml(formatDisplayNotifText(n.message))}</p>
              <div class="notif-history-meta">
                <span><strong>Received:</strong> ${escapeHtml(n.timestamp || '—')}</span>
                <span><strong>Viewed:</strong> ${escapeHtml(n.readAt || n.timestamp || 'Read')}</span>
                ${n.ref ? `<span><strong>Ref:</strong> ${escapeHtml(n.ref)}</span>` : ''}
              </div>
            </div>
            <button type="button" class="notif-history-icon-btn notif-history-delete-btn js-history-delete-btn" data-notif-id="${n.id}" aria-label="Delete Notification" title="Delete Notification">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>
            </button>
          </div>`
      )
      .join('');

    listEl.querySelectorAll('.js-history-delete-btn[data-notif-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.notifId);
        if (!Number.isFinite(id)) return;
        if (global.LeyecoRequisitionStore?.deleteNotificationById) {
          global.LeyecoRequisitionStore.deleteNotificationById(id);
        }
        renderNotificationHistoryView();
        renderTopbarNotifications();
      });
    });
  }

  function openNotificationHistoryView() {
    closeNotifPopoverImmediately();
    const main = document.querySelector('main.main-content') || document.querySelector('main');
    const historySection = ensureNotificationHistorySection();
    if (!main || !historySection) return;

    Array.from(main.children).forEach((child) => {
      if (
        child === historySection ||
        child.classList.contains('page-header') ||
        child.classList.contains('workspace-toolbar') ||
        child.classList.contains('alert-banner')
      ) {
        return;
      }
      child.classList.add('notif-suppressed-view');
    });

    const headerEl = main.querySelector('.page-header');
    if (headerEl && !savedHeaderSnapshot) {
      const h1 = headerEl.querySelector('h1');
      const p = headerEl.querySelector('p');
      const eyebrow = headerEl.querySelector('.eyebrow');
      savedHeaderSnapshot = {
        h1El: h1,
        pEl: p,
        eyebrowEl: eyebrow,
        h1Text: h1 ? h1.textContent : '',
        pText: p ? p.textContent : '',
        eyebrowText: eyebrow ? eyebrow.textContent : '',
      };
      if (eyebrow) eyebrow.textContent = 'Notifications & Alerts';
      if (h1) h1.textContent = 'Notification History';
      if (p) p.textContent = 'Inspect previously viewed notifications and jump directly to their related workspace views.';
    }

    historySection.classList.remove('hidden');
    renderNotificationHistoryView();
  }

  function closeNotificationHistoryView(skipRestoreHeader = false) {
    const main = document.querySelector('main.main-content') || document.querySelector('main');
    const historySection = document.getElementById('notifHistoryView');
    if (historySection) historySection.classList.add('hidden');

    if (main) {
      main.querySelectorAll('.notif-suppressed-view').forEach((el) => {
        el.classList.remove('notif-suppressed-view');
      });
    }

    if (!skipRestoreHeader && savedHeaderSnapshot) {
      if (savedHeaderSnapshot.eyebrowEl) savedHeaderSnapshot.eyebrowEl.textContent = savedHeaderSnapshot.eyebrowText;
      if (savedHeaderSnapshot.h1El) savedHeaderSnapshot.h1El.textContent = savedHeaderSnapshot.h1Text;
      if (savedHeaderSnapshot.pEl) savedHeaderSnapshot.pEl.textContent = savedHeaderSnapshot.pText;
    }
    savedHeaderSnapshot = null;
  }

  /* --------------------------------------------------------------------------
   * Messenger-Style Floating Top Heads-Up Banner + OS Device Alerts + Email
   * ----------------------------------------------------------------------- */
  const recentHeadsUpKeys = new Map();
  let swRegistrationPromise = null;

  function ensureServiceWorkerRegistered() {
    if (swRegistrationPromise) return swRegistrationPromise;
    if (!('serviceWorker' in navigator)) return Promise.resolve(null);
    swRegistrationPromise = navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .catch(() => null);
    return swRegistrationPromise;
  }

  ensureServiceWorkerRegistered();

  function normalizeRoleForEmailMatch(role) {
    const r = String(role || '').trim().toLowerCase();
    if (!r) return '';
    if (r === 'warehouse head' || r === 'warehouse section head') return 'warehouse_head';
    if (r === 'auditor' || r === 'internal auditor') return 'auditor';
    if (r === 'bac_abstract' || r === 'bac abstract' || r === 'bac' || r.startsWith('bac member') || r.includes('chairperson')) {
      return 'bac_abstract';
    }
    if (r.includes('bac') || r.includes('canvass') || r.includes('canvas') || r === 'purchaser') return 'bac';
    return r;
  }

  function resolveEmailsForRoles(targetRoles, extraEmails = []) {
    const emailSet = new Set();
    const emailRe = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    const addIfValid = (val) => {
      const cleaned = String(val || '').trim().toLowerCase();
      if (cleaned && emailRe.test(cleaned)) emailSet.add(cleaned);
    };

    (Array.isArray(extraEmails) ? extraEmails : extraEmails ? [extraEmails] : []).forEach(addIfValid);

    const roleList = (Array.isArray(targetRoles) ? targetRoles : targetRoles ? [targetRoles] : [])
      .map(normalizeRoleForEmailMatch)
      .filter(Boolean);

    if (roleList.length) {
      const cur = readCachedSessionUser() || global.LeyecoFirebaseSDK?.getAuthUser?.() || null;
      if (cur?.email) {
        const cRole = normalizeRoleForEmailMatch(cur.role);
        const cSec = normalizeRoleForEmailMatch(cur.secondary_role || cur.secondaryRole);
        if (roleList.includes('all') || roleList.includes(cRole) || (cSec && roleList.includes(cSec))) {
          addIfValid(cur.email);
        }
      }
    }

    return Array.from(emailSet);
  }

  function buildEmailActionsForNotification({ targetRoles, title = '', ref = '', actions = null }) {
    if (Array.isArray(actions) && actions.length) return actions;
    const roleList = (Array.isArray(targetRoles) ? targetRoles : targetRoles ? [targetRoles] : [])
      .map(normalizeRoleForEmailMatch)
      .filter(Boolean);
    const primaryRole = roleList[0] || '';
    const refStr = String(ref || '').trim();
    const refQ = refStr ? `&ref=${encodeURIComponent(refStr)}` : '';
    const lowerTitle = String(title || '').toLowerCase();

    const approverPageMap = {
      'department head': 'approvals/dept_head.html',
      warehouse_head: 'approvals/warehouse_check.html',
      'budget officer': 'approvals/budget_officer.html',
      auditor: 'approvals/auditor.html',
      'general manager': 'approvals/general_manager.html',
    };

    if (approverPageMap[primaryRole]) {
      const page = approverPageMap[primaryRole];
      if (lowerTitle.includes('new requisition') || (lowerTitle.includes('signed') && !lowerTitle.includes('forwarded'))) {
        return [
          {
            label: '✓ Review & Sign (Approve)',
            url: `/html/${page}?view=awaiting${refQ}&emailAction=approve`,
            variant: 'approve',
          },
          {
            label: '✕ Disapprove / Return',
            url: `/html/${page}?view=awaiting${refQ}&emailAction=disapprove`,
            variant: 'reject',
          },
        ];
      }
      return [
        {
          label: 'Open Approver Portal',
          url: `/html/${page}?view=awaiting${refQ}`,
          variant: 'primary',
        },
      ];
    }

    if (primaryRole === 'bac_abstract') {
      return [
        {
          label: 'Open BAC Abstract of Bids',
          url: `/html/bac/abstract.html?view=form${refQ}`,
          variant: 'primary',
        },
      ];
    }

    if (primaryRole === 'bac') {
      return [
        {
          label: 'Open Canvasing Purchase Order',
          url: `/html/bac/canvassing.html?view=form${refQ}`,
          variant: 'primary',
        },
      ];
    }

    const isReqForUser =
      primaryRole === 'requestor' ||
      (primaryRole === 'user' && (refStr.toUpperCase().startsWith('RF-') || lowerTitle.includes('rf-') || lowerTitle.includes('requisition') || lowerTitle.includes('bac') || lowerTitle.includes('signed') || lowerTitle.includes('submitted') || lowerTitle.includes('returned')));

    if (isReqForUser) {
      const viewName =
        lowerTitle.includes('disapproved') || lowerTitle.includes('returned')
          ? 'returned'
          : lowerTitle.includes('approved') || lowerTitle.includes('ready for bac')
            ? 'approved'
            : 'pending';
      return [
        {
          label: 'View Requisition & Tracker',
          url: `/html/requestor/dashboard.html?view=${viewName}${refQ}`,
          variant: 'primary',
        },
      ];
    }

    if (primaryRole === 'admin') {
      if (lowerTitle.includes('registration') || lowerTitle.includes('account')) {
        return [
          {
            label: '✓ Review & Accept',
            url: `/html/admin/dashboard.html?view=approvals${refQ}&emailAction=accept`,
            variant: 'approve',
          },
          {
            label: '✕ Review & Reject',
            url: `/html/admin/dashboard.html?view=approvals${refQ}&emailAction=reject`,
            variant: 'reject',
          },
        ];
      }
      if (lowerTitle.includes('signature')) {
        return [
          {
            label: 'Review Signature Request',
            url: `/html/admin/dashboard.html?view=sig-requests${refQ}`,
            variant: 'primary',
          },
        ];
      }
      return [
        {
          label: 'Open Admin Portal',
          url: `/html/admin/dashboard.html?view=approvals${refQ}`,
          variant: 'primary',
        },
      ];
    }

    return [];
  }

  async function sendEmailNotification({ to, targetRoles, title, message, ref = '', stage = '', actions = null }) {
    const recipients = resolveEmailsForRoles(targetRoles, to);
    if (!recipients.length || !message) return false;
    const resolvedActions = buildEmailActionsForNotification({ targetRoles, title, ref, actions });
    try {
      const res = await fetch('/api/notifications/email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'LeyecoApp',
        },
        body: JSON.stringify({
          to: recipients,
          title: formatDisplayNotifText(title || 'Requisition System Notification'),
          message: formatDisplayNotifText(message),
          ref: String(ref || ''),
          stage: formatDisplayNotifText(stage || ''),
          actions: resolvedActions,
        }),
      });
      if (!res.ok) return false;
      const data = await res.json().catch(() => null);
      return Boolean(data && data.success);
    } catch (e) {
      return false;
    }
  }

  async function dispatchDeviceNotification({ title, message, tag = '' }) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return false;
    const cleanTitle = formatDisplayNotifText(title || 'Requisition System');
    const cleanBody = formatDisplayNotifText(message || '');
    const notifOptions = {
      body: cleanBody,
      icon: '/assets/pwa-192x192.png',
      badge: '/assets/pwa-192x192.png',
      tag: tag || `leyeco-${Date.now()}`,
      renotify: true,
      data: { url: window.location.href },
    };
    try {
      const reg = await ensureServiceWorkerRegistered();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(cleanTitle, notifOptions);
        return true;
      }
    } catch (e) {
      // fall through to window.Notification
    }
    try {
      const n = new Notification(cleanTitle, notifOptions);
      n.onclick = () => {
        window.focus();
        n.close();
      };
      return true;
    } catch (e) {
      return false;
    }
  }

  function syncDevicePushButtonUI() {
    const btn = document.getElementById('notifDevicePushBtn');
    if (!btn) return;
    if (!('Notification' in window)) {
      btn.classList.add('hidden');
      return;
    }
    const granted = Notification.permission === 'granted';
    btn.classList.toggle('push-active', granted);
    btn.title = granted ? 'Phone/Laptop Alerts Active' : 'Enable Phone/Laptop Top Alerts';
    btn.setAttribute('aria-label', btn.title);
  }

  async function requestDeviceNotificationPermission(showFeedback = false) {
    if (!('Notification' in window)) return 'unsupported';
    if (Notification.permission === 'granted') {
      syncDevicePushButtonUI();
      if (showFeedback) {
        showHeadsUpNotification({
          title: 'System Alerts Active',
          message: 'Real-time notifications are enabled and will appear at the top of your screen.',
          type: 'success',
          notifyDevice: false,
        });
      }
      return 'granted';
    }
    if (Notification.permission === 'denied') {
      syncDevicePushButtonUI();
      if (showFeedback) {
        showHeadsUpNotification({
          title: 'Browser Notifications Blocked',
          message: 'Please allow notifications for this site in your browser settings to receive desktop and mobile alerts.',
          type: 'warning',
          notifyDevice: false,
        });
      }
      return 'denied';
    }
    try {
      const perm = await Notification.requestPermission();
      syncDevicePushButtonUI();
      if (perm === 'granted' && showFeedback) {
        showHeadsUpNotification({
          title: 'Device Alerts Enabled',
          message: 'You will now receive real-time top-of-screen alerts for approvals and workflow updates.',
          type: 'success',
          notifyDevice: true,
        });
      }
      return perm;
    } catch (e) {
      return 'default';
    }
  }

  function ensureHeadsUpStack() {
    let stack = document.getElementById('leyecoHeadsUpStack');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'leyecoHeadsUpStack';
      stack.className = 'leyeco-headsup-stack no-print';
      stack.setAttribute('aria-live', 'polite');
      stack.setAttribute('aria-atomic', 'false');
      document.body.appendChild(stack);
    }
    return stack;
  }

  function getHeadsUpIconSvg(_type) {
    return '<img src="/assets/requisition-logo.webp" alt="Requisition System" />';
  }

  function showHeadsUpNotification({
    title = 'Requisition System Notification',
    message = '',
    type = 'info',
    ref = '',
    notif = null,
    dedupeKey = '',
    durationMs = 6500,
    playSound = false,
    notifyDevice = true,
    onAction = null,
    onDismiss = null,
  } = {}) {
    const cleanMsg = formatDisplayNotifText(message);
    if (!cleanMsg) return;
    const cleanTitle = formatDisplayNotifText(title || 'Requisition System');

    const now = Date.now();
    const contentKey = `${cleanTitle}|${cleanMsg}`;
    const key = String(dedupeKey || contentKey);
    const dedupeWindowMs = key.startsWith('welcome_login_') ? 600000 : 3000;
    const lastShownByKey = recentHeadsUpKeys.get(key) || 0;
    const lastShownByContent = recentHeadsUpKeys.get(contentKey) || 0;
    if (now - Math.max(lastShownByKey, lastShownByContent) < dedupeWindowMs) return;
    recentHeadsUpKeys.set(key, now);
    recentHeadsUpKeys.set(contentKey, now);
    if (recentHeadsUpKeys.size > 40) {
      for (const [k, ts] of recentHeadsUpKeys.entries()) {
        if (now - ts > 600000) recentHeadsUpKeys.delete(k);
      }
    }

    const stack = ensureHeadsUpStack();
    while (stack.children.length >= 3) {
      stack.lastElementChild?.remove();
    }

    const normalizedType = ['success', 'signature', 'warning', 'error', 'info', 'requisition', 'aoc', 'delivery'].includes(
      String(type || '')
    )
      ? String(type)
      : 'info';

    const card = document.createElement('div');
    card.className = `leyeco-headsup-toast type-${normalizedType}`;
    if (key.startsWith('welcome_login_') || isWelcomeLoginNotif({ title: cleanTitle })) {
      card.dataset.welcomeToast = '1';
    }
    card.setAttribute('role', normalizedType === 'error' ? 'alert' : 'status');
    card.innerHTML = `
      <div class="leyeco-headsup-icon">${getHeadsUpIconSvg(normalizedType)}</div>
      <div class="leyeco-headsup-body">
        <div class="leyeco-headsup-meta">
          <span>Requisition System${ref ? ` · ${escapeHtml(ref)}` : ''}</span>
          <span>Just now</span>
        </div>
        <div class="leyeco-headsup-title">${escapeHtml(cleanTitle)}</div>
        <div class="leyeco-headsup-msg">${escapeHtml(cleanMsg)}</div>
      </div>
      <button type="button" class="leyeco-headsup-close" aria-label="Dismiss notification" title="Close">&#10005;</button>
    `;

    let dismissTimer = null;
    const dismiss = () => {
      if (dismissTimer) {
        clearTimeout(dismissTimer);
        dismissTimer = null;
      }
      if (card.classList.contains('leaving')) return;
      card.classList.add('leaving');
      setTimeout(() => card.remove(), 220);
    };
    card.__dismissHeadsUp = dismiss;

    const closeBtn = card.querySelector('.leyeco-headsup-close');
    closeBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      dismiss();
      if (typeof onDismiss === 'function') {
        try { onDismiss(); } catch (_err) { /* ignore */ }
      }
    });

    card.addEventListener('click', () => {
      dismiss();
      if (typeof onAction === 'function') {
        try { onAction(); } catch (_err) { /* ignore */ }
      }
      if (notif) {
        navigateFromNotification(notif);
      }
    });

    // Mobile swipe-up to dismiss like Messenger/Android heads-up
    let touchStartY = 0;
    card.addEventListener(
      'touchstart',
      (e) => {
        touchStartY = e.touches?.[0]?.clientY || 0;
      },
      { passive: true }
    );
    card.addEventListener(
      'touchend',
      (e) => {
        const endY = e.changedTouches?.[0]?.clientY || 0;
        if (touchStartY && touchStartY - endY > 28) {
          dismiss();
        }
      },
      { passive: true }
    );

    card.addEventListener('mouseenter', () => {
      if (dismissTimer) {
        clearTimeout(dismissTimer);
        dismissTimer = null;
      }
    });
    card.addEventListener('mouseleave', () => {
      dismissTimer = setTimeout(dismiss, 3200);
    });

    stack.prepend(card);
    dismissTimer = setTimeout(dismiss, durationMs);

    if (playSound) {
      triggerNotifBellEffect(normalizedType === 'error' || normalizedType === 'warning' ? 'alert' : 'click');
    }
    if (notifyDevice && normalizedType !== 'error') {
      dispatchDeviceNotification({
        title: cleanTitle,
        message: cleanMsg,
        tag: key.slice(0, 80),
      });
    }
  }

  let hasInitializedNotifTracking = false;
  let knownUnreadNotifIds = new Set();

  function getSeenNotifStorageKey(identity) {
    const uid = String(global.LeyecoFirebaseSDK?.getAuthUser?.()?.uid || identity?.uid || '').trim().toLowerCase();
    const em = String(identity?.email || '').trim().toLowerCase();
    const role = String(identity?.roleKey || 'staff').trim().toLowerCase();
    return `leyeco_seen_notif_ids_${role}_${uid || em || 'anon'}`;
  }

  function loadSeenNotifIds(identity) {
    try {
      const raw = sessionStorage.getItem(getSeenNotifStorageKey(identity));
      const parsed = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
    } catch (_e) {
      return new Set();
    }
  }

  function saveSeenNotifIds(identity, idSet) {
    try {
      const arr = Array.from(idSet).slice(-120);
      sessionStorage.setItem(getSeenNotifStorageKey(identity), JSON.stringify(arr));
    } catch (_e) {
      // ignore storage quota errors
    }
  }

  function isQuietSelfActivationNotif(n) {
    if (!n) return false;
    const tRole = String(n.targetRole || '').trim().toLowerCase();
    const title = String(n.title || '').trim().toLowerCase();
    if (tRole === 'admin') return false;
    return (
      title.includes('your account & signature are activated') ||
      title.includes('welcome back — signature active again') ||
      title.includes('signature verified') ||
      title.includes('account activated')
    );
  }

  function isWelcomeLoginNotif(n) {
    if (!n) return false;
    const title = String(n.title || '').trim().toLowerCase();
    return (
      title.startsWith('welcome to requisition system') ||
      title.startsWith('welcome to leyeco') ||
      title.startsWith('welcome back')
    );
  }

  let lastWelcomeHeadsUpAt = 0;

  function getWelcomeSessionKey(identity) {
    const cached = readCachedSessionUser();
    const sessId = String(cached?.loginSessionId || '').trim();
    const actorKey = String(identity?.uid || cached?.uid || identity?.email || cached?.email || 'anon')
      .trim()
      .toLowerCase();
    return { sessId, actorKey };
  }

  function getWelcomeStateForSession(identity) {
    const { sessId, actorKey } = getWelcomeSessionKey(identity);
    let shownInSession = false;
    let dismissedAt = 0;
    try {
      if (sessId && sessionStorage.getItem(`leyeco_welcome_shown_sess_${sessId}`) === '1') {
        shownInSession = true;
      }
      if (sessionStorage.getItem(`leyeco_welcome_shown_actor_${actorKey}`) === '1') {
        shownInSession = true;
      }
      const rawDismiss =
        localStorage.getItem(`leyeco_welcome_dismissed_${actorKey}`) ||
        sessionStorage.getItem(`leyeco_welcome_dismissed_${actorKey}`) ||
        '0';
      dismissedAt = Number(rawDismiss) || 0;
    } catch (_e) {
      // ignore storage errors
    }
    return { shownInSession, dismissedAt };
  }

  function markWelcomeToastHandledInSession(identity, { shown = false, dismissed = false } = {}) {
    const { sessId, actorKey } = getWelcomeSessionKey(identity);
    try {
      if (shown) {
        if (sessId) sessionStorage.setItem(`leyeco_welcome_shown_sess_${sessId}`, '1');
        sessionStorage.setItem(`leyeco_welcome_shown_actor_${actorKey}`, '1');
      }
      if (dismissed) {
        if (sessId) sessionStorage.setItem(`leyeco_welcome_shown_sess_${sessId}`, '1');
        sessionStorage.setItem(`leyeco_welcome_shown_actor_${actorKey}`, '1');
        const tsStr = String(Date.now());
        sessionStorage.setItem(`leyeco_welcome_dismissed_${actorKey}`, tsStr);
        localStorage.setItem(`leyeco_welcome_dismissed_${actorKey}`, tsStr);
      }
    } catch (_e) {
      // ignore storage errors
    }
  }

  function extractNotifMillis(n) {
    if (!n) return 0;
    const rawId = Number(n.id);
    if (Number.isFinite(rawId) && rawId > 1e14) {
      return Math.floor(rawId / 1000);
    }
    if (Number.isFinite(rawId) && rawId > 1e11) {
      return rawId;
    }
    const parsed = Date.parse(n.timestamp || '');
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }

  function markMatchingWelcomeNotifsRead(identity) {
    const roleKey = identity?.roleKey || 'staff';
    const items = getPortalNotifications(roleKey).filter((n) => !n.read && isWelcomeLoginNotif(n));
    items.forEach((n) => markNotifReadById(n.id));
    return items.length > 0;
  }

  function consumePendingWelcomeToast() {
    let raw = '';
    try {
      raw = sessionStorage.getItem('leyeco_pending_welcome_toast_v1') || '';
      if (raw) sessionStorage.removeItem('leyeco_pending_welcome_toast_v1');
    } catch (_e) {
      return;
    }
    if (!raw) return;
    try {
      const payload = JSON.parse(raw);
      if (!payload || !payload.message) return;
      if (payload.createdAt && Date.now() - Number(payload.createdAt) > 180000) return;
      const identity = resolveUserIdentity();
      const idEmail = String(identity?.email || '').trim().toLowerCase();
      const payloadEmail = String(payload.email || '').trim().toLowerCase();
      if (idEmail && payloadEmail && idEmail !== payloadEmail) return;
      const wState = getWelcomeStateForSession(identity);
      if (wState.shownInSession) return;
      if (wState.dismissedAt && payload.createdAt && Number(payload.createdAt) <= wState.dismissedAt + 5000) {
        return;
      }
      lastWelcomeHeadsUpAt = Date.now();
      markWelcomeToastHandledInSession(identity, { shown: true });
      const matchedNotif =
        getPortalNotifications(identity.roleKey).find((n) => !n.read && isWelcomeLoginNotif(n)) || null;
      const handleDismissOrClick = () => {
        markWelcomeToastHandledInSession(identity, { dismissed: true });
        markMatchingWelcomeNotifsRead(identity);
        renderTopbarNotifications();
      };
      triggerNotifBellEffect('alert');
      showHeadsUpNotification({
        title: payload.title || 'Welcome to Requisition System!',
        message: payload.message,
        type: payload.type || 'info',
        ref: payload.ref || payloadEmail,
        notif: matchedNotif,
        dedupeKey: `welcome_login_${payloadEmail || payload.uid || 'user'}`,
        durationMs: 8500,
        playSound: false,
        notifyDevice: true,
        onAction: handleDismissOrClick,
        onDismiss: handleDismissOrClick,
      });
    } catch (_e) {
      // ignore invalid welcome toast payload
    }
  }

  function renderTopbarNotifications() {
    const identity = resolveUserIdentity();
    const listEl = document.getElementById('notifPopoverList');
    const badgeEl = document.getElementById('notifCountBadge');
    if (!listEl || !badgeEl) return;

    const wState = getWelcomeStateForSession(identity);
    let allForRole = getPortalNotifications(identity.roleKey);
    if (wState.dismissedAt) {
      let autoMarkedAny = false;
      allForRole.forEach((n) => {
        if (!n.read && isWelcomeLoginNotif(n)) {
          const nMs = extractNotifMillis(n);
          if (!nMs || nMs <= wState.dismissedAt + 120000) {
            markNotifReadById(n.id);
            autoMarkedAny = true;
          }
        }
      });
      if (autoMarkedAny) {
        allForRole = getPortalNotifications(identity.roleKey);
      }
    }

    const unreadItems = allForRole.filter((n) => !n.read);
    const persistedSeenIds = loadSeenNotifIds(identity);
    const brandNewUnreadItems = [];

    if (!hasInitializedNotifTracking) {
      // On initial page load / first non-empty cloud hydration, seed existing unread IDs silently (no bell spam),
      // EXCEPT a fresh first-login/welcome-back greeting that hasn't been displayed or dismissed yet in this session.
      unreadItems.forEach((n) => {
        const idKey = String(n.id ?? `${n.title || ''}|${n.timestamp || ''}`);
        if (
          isWelcomeLoginNotif(n) &&
          !persistedSeenIds.has(idKey) &&
          !wState.shownInSession &&
          !wState.dismissedAt &&
          Date.now() - lastWelcomeHeadsUpAt > 15000
        ) {
          const tsMs = extractNotifMillis(n);
          if (tsMs && Date.now() - tsMs < 180000) {
            brandNewUnreadItems.push(n);
            lastWelcomeHeadsUpAt = Date.now();
            markWelcomeToastHandledInSession(identity, { shown: true });
          }
        }
        knownUnreadNotifIds.add(idKey);
        persistedSeenIds.add(idKey);
      });
      if (allForRole.length > 0 || global.LeyecoRequisitionStore?.isServerHydrated?.()) {
        hasInitializedNotifTracking = true;
      }
      saveSeenNotifIds(identity, persistedSeenIds);
    } else {
      unreadItems.forEach((n) => {
        const idKey = String(n.id ?? `${n.title || ''}|${n.timestamp || ''}`);
        if (!knownUnreadNotifIds.has(idKey) && !persistedSeenIds.has(idKey)) {
          const isWelc = isWelcomeLoginNotif(n);
          const alreadyPoppedWelcome =
            isWelc &&
            (wState.shownInSession ||
              wState.dismissedAt > 0 ||
              Date.now() - lastWelcomeHeadsUpAt < 600000);
          if (!isQuietSelfActivationNotif(n) && !alreadyPoppedWelcome) {
            brandNewUnreadItems.push(n);
            if (isWelc) {
              lastWelcomeHeadsUpAt = Date.now();
              markWelcomeToastHandledInSession(identity, { shown: true });
            }
          }
        }
        knownUnreadNotifIds.add(idKey);
        persistedSeenIds.add(idKey);
      });
      saveSeenNotifIds(identity, persistedSeenIds);
    }

    badgeEl.textContent = String(unreadItems.length);
    badgeEl.classList.toggle('hidden', unreadItems.length === 0);

    if (brandNewUnreadItems.length > 0) {
      triggerNotifBellEffect('alert');
      brandNewUnreadItems.slice(0, 1).forEach((n) => {
        const isWelc = isWelcomeLoginNotif(n);
        const onWelcomeDismiss = isWelc
          ? () => {
              markWelcomeToastHandledInSession(identity, { dismissed: true });
              markMatchingWelcomeNotifsRead(identity);
              renderTopbarNotifications();
            }
          : null;
        showHeadsUpNotification({
          title: n.title || 'New Notification',
          message: n.message || '',
          type: n.type || 'info',
          ref: n.ref || '',
          notif: n,
          dedupeKey: isWelc
            ? `welcome_login_${String(n.ref || identity.email || 'user').trim().toLowerCase()}`
            : `notif_${n.id || ''}`,
          playSound: false,
          notifyDevice: true,
          onAction: onWelcomeDismiss,
          onDismiss: onWelcomeDismiss,
        });
      });
    }

    if (!unreadItems.length) {
      listEl.innerHTML = `<div class="notif-empty">No unread notifications right now.<br/>Use <strong>⚙ &rarr; View Notification History</strong> for past alerts.</div>`;
      return;
    }

    listEl.innerHTML = unreadItems
      .slice(0, 12)
      .map(
        (n) => `
          <button type="button" class="notif-item unread" data-notif-id="${n.id}">
            <div class="notif-item-top">
              <strong>${escapeHtml(formatDisplayNotifText(n.title))}</strong>
              <span style="width:7px;height:7px;border-radius:50%;background:var(--primary);display:inline-block;flex-shrink:0;margin-top:0.32rem;"></span>
            </div>
            <p>${escapeHtml(formatDisplayNotifText(n.message))}</p>
            <small>${escapeHtml(n.timestamp || '')}</small>
          </button>`
      )
      .join('');

    listEl.querySelectorAll('.notif-item[data-notif-id]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = Number(btn.dataset.notifId);
        const notif = unreadItems.find((x) => Number(x.id) === id);
        if (notif) {
          navigateFromNotification(notif);
        }
      });
    });

    if (!document.getElementById('notifHistoryView')?.classList.contains('hidden')) {
      renderNotificationHistoryView();
    }
  }

  function initBurgerHoverMenu() {
    const HOVER_LEAVE_GRACE_MS = 180;

    document.querySelectorAll('.burger-menu-wrap').forEach((menuWrap) => {
      const btn = menuWrap.querySelector('.burger-menu-btn');
      const card = menuWrap.querySelector('.menu-dropdown-card');
      if (!btn || !card) return;

      const totalCards = card.querySelectorAll('.menu-option-card').length;
      const sectionBlocks = card.querySelectorAll('.menu-section-block').length;
      if (totalCards >= 5 || sectionBlocks > 1) {
        card.classList.add('menu-wide');
      } else if (totalCards === 3) {
        card.classList.add('menu-medium');
      }

      card.querySelectorAll('.menu-hub-grid').forEach((grid) => {
        const directCount = grid.querySelectorAll(':scope > .menu-option-card').length;
        if (directCount === 2) {
          grid.classList.add('menu-grid-2');
        } else if (directCount === 3 || directCount >= 5) {
          grid.classList.add('menu-grid-3');
        }
      });

      let hoverCloseTimer = null;

      function clearHoverCloseTimer() {
        if (hoverCloseTimer) {
          clearTimeout(hoverCloseTimer);
          hoverCloseTimer = null;
        }
      }

      function keepMenuHoverOpen(forceUnblock = false) {
        clearHoverCloseTimer();
        closeNotifPopoverImmediately(false);
        closeUserPopoverImmediately(false);
        if (forceUnblock) {
          menuWrap.classList.remove('force-closed');
        }
        if (!menuWrap.classList.contains('force-closed')) {
          menuWrap.classList.add('hover-open');
          btn.setAttribute('aria-expanded', 'true');
        }
      }

      function scheduleMenuHoverClose() {
        clearHoverCloseTimer();
        hoverCloseTimer = setTimeout(() => {
          hoverCloseTimer = null;
          menuWrap.classList.remove('hover-open', 'force-closed');
          btn.setAttribute('aria-expanded', menuWrap.classList.contains('open') ? 'true' : 'false');
        }, HOVER_LEAVE_GRACE_MS);
      }

      menuWrap.addEventListener('mouseenter', () => keepMenuHoverOpen(true));
      btn.addEventListener('mouseenter', () => keepMenuHoverOpen(true));
      card.addEventListener('mouseenter', () => keepMenuHoverOpen(false));

      menuWrap.addEventListener('mouseleave', scheduleMenuHoverClose);

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        clearHoverCloseTimer();
        closeNotifPopoverImmediately(false);
        closeUserPopoverImmediately(false);

        if (menuWrap.classList.contains('open')) {
          menuWrap.classList.remove('open', 'hover-open');
          menuWrap.classList.add('force-closed');
          btn.setAttribute('aria-expanded', 'false');
        } else {
          menuWrap.classList.remove('force-closed');
          menuWrap.classList.add('open');
          btn.setAttribute('aria-expanded', 'true');
        }
      });

      card.addEventListener('click', (e) => {
        const option = e.target.closest('.menu-option-card');
        if (option) {
          clearHoverCloseTimer();
          closeNotificationHistoryView(true);
          menuWrap.classList.remove('open', 'hover-open');
          menuWrap.classList.add('force-closed');
          btn.setAttribute('aria-expanded', 'false');
        }
      });

      document.addEventListener('click', (e) => {
        if (!menuWrap.contains(e.target)) {
          clearHoverCloseTimer();
          menuWrap.classList.remove('open', 'hover-open');
          btn.setAttribute('aria-expanded', 'false');
        }
      });

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && (menuWrap.classList.contains('open') || menuWrap.classList.contains('hover-open'))) {
          clearHoverCloseTimer();
          menuWrap.classList.remove('open', 'hover-open');
          menuWrap.classList.add('force-closed');
          btn.setAttribute('aria-expanded', 'false');
        }
      });
    });
  }

  function initTopbarTabScrollBars() {
    const topbar = document.querySelector('header.topbar');

    document.querySelectorAll('.workspace-toolbar.req-top-nav-bar').forEach((bar) => {
      if (bar.parentElement?.classList.contains('tab-bar-shell')) return;
      const shell = document.createElement('div');
      shell.className = 'tab-bar-shell no-print';

      if (topbar && topbar.parentNode) {
        topbar.parentNode.insertBefore(shell, topbar.nextSibling);
      } else if (bar.parentNode) {
        bar.parentNode.insertBefore(shell, bar);
      }
      shell.appendChild(bar);

      // Desktop mouse wheel scrolls the tab bar smoothly left & right
      bar.addEventListener(
        'wheel',
        (e) => {
          if (bar.scrollWidth <= bar.clientWidth + 2) return;
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            e.preventDefault();
            bar.scrollLeft += e.deltaY;
          }
        },
        { passive: false }
      );

      // Desktop click-and-drag horizontal scrolling
      let isMouseDown = false;
      let hasDragged = false;
      let startX = 0;
      let startScrollLeft = 0;

      bar.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || bar.scrollWidth <= bar.clientWidth + 2) return;
        isMouseDown = true;
        hasDragged = false;
        startX = e.pageX;
        startScrollLeft = bar.scrollLeft;
        bar.classList.add('is-dragging');
      });

      window.addEventListener('mousemove', (e) => {
        if (!isMouseDown) return;
        const delta = e.pageX - startX;
        if (Math.abs(delta) > 5) {
          hasDragged = true;
        }
        if (hasDragged) {
          bar.scrollLeft = startScrollLeft - delta;
        }
      });

      window.addEventListener('mouseup', () => {
        if (!isMouseDown) return;
        isMouseDown = false;
        bar.classList.remove('is-dragging');
        if (hasDragged) {
          setTimeout(() => {
            hasDragged = false;
          }, 0);
        }
      });

      bar.addEventListener(
        'click',
        (e) => {
          if (hasDragged) {
            e.preventDefault();
            e.stopPropagation();
            hasDragged = false;
            return;
          }
          const tab = e.target.closest('.req-top-tab');
          if (tab) {
            tab.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
          }
        },
        true
      );
    });
  }

  function initTopbarUserPopover() {
    initBurgerHoverMenu();
    initTopbarTabScrollBars();
    const container = document.querySelector('.topbar-actions');
    if (!container) return;

    const identity = resolveUserIdentity();

    container.innerHTML = `
      <div class="notif-menu-wrap" id="notifMenuWrap">
        <button
          type="button"
          class="notif-bell-btn"
          id="notifBellBtn"
          aria-label="Notifications"
          aria-haspopup="true"
          aria-expanded="false"
        >
          <span class="notif-bell-icon" aria-hidden="true">🔔</span>
          <span class="notif-count-badge hidden" id="notifCountBadge">0</span>
        </button>

        <div class="notif-popover-card" id="notifPopoverCard" role="region" aria-label="Notifications">
          <div class="notif-head">
            <strong>Notifications</strong>
            <div class="notif-settings-wrap" id="notifSettingsWrap">
              <button
                type="button"
                id="notifSettingsBtn"
                class="notif-settings-btn"
                title="Notification Options"
                aria-label="Notification Options"
                aria-haspopup="true"
                aria-expanded="false"
              >&#9881;&#xFE0E;</button>

              <div class="notif-settings-dropdown hidden" id="notifSettingsDropdown" role="menu">
                <button type="button" id="notifDevicePushBtn" class="notif-menu-action-btn" role="menuitem" title="Enable Phone/Laptop Top Alerts" aria-label="Enable Phone/Laptop Top Alerts">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="3"></circle>
                    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
                  </svg>
                </button>
                <button type="button" id="notifMarkAllBtn" class="notif-menu-action-btn" role="menuitem" title="Mark all read" aria-label="Mark all read">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M18 6L7 17l-5-5"></path>
                    <path d="M22 10l-7.5 7.5L13 16"></path>
                  </svg>
                </button>

              </div>
            </div>
          </div>
          <div id="notifPopoverList" class="notif-list"></div>
        </div>
      </div>

      <div class="user-menu-wrap" id="userMenuWrap">
        <button
          type="button"
          class="user-pill-btn"
          id="userPillBtn"
          aria-label="${escapeHtml(identity.name)}"
          aria-haspopup="true"
          aria-expanded="false"
        >
          <span class="topbar-avatar-circle" id="topbarAvatarCircle">${renderAvatarInner(identity, 22)}</span>
          <span class="avatar-online-dot" aria-hidden="true"></span>
        </button>

        <div class="user-popover-card" id="userPopoverCard" role="menu">
          <div class="popover-profile-menu-wrap" id="popoverProfileMenuWrap">
            <button
              type="button"
              class="popover-profile-menu-btn"
              id="popoverProfileMenuBtn"
              aria-label="Profile options"
              title="Manage Role &amp; Department"
              aria-haspopup="true"
              aria-expanded="false"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <line x1="4" y1="6" x2="20" y2="6"></line>
                <line x1="4" y1="12" x2="20" y2="12"></line>
                <line x1="4" y1="18" x2="20" y2="18"></line>
              </svg>
            </button>
            <div class="popover-profile-burger-card" id="popoverProfileMenuCard" role="menu" aria-label="Profile Manage Options">
              <button
                type="button"
                class="popover-burger-item"
                id="popoverEditProfileBtn"
                title="Edit Profile"
                aria-label="Edit Profile"
              >
                <span class="popover-burger-icon is-profile" aria-hidden="true">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
                    <circle cx="12" cy="7" r="4"></circle>
                  </svg>
                </span>
                <span>Edit Profile</span>
              </button>
              <button
                type="button"
                class="popover-burger-item"
                id="popoverAddRoleBtn"
                title="${identity.isSessionAdmin || identity.isAdmin ? 'Add role' : 'Request additional role'}"
                aria-label="${identity.isSessionAdmin || identity.isAdmin ? 'Add role' : 'Request additional role'}"
              >
                <span class="popover-burger-icon is-add" aria-hidden="true">+</span>
                <span id="popoverAddRoleMenuLabel">${identity.isSessionAdmin || identity.isAdmin ? 'Add Role' : 'Request Role'}</span>
              </button>
              <button
                type="button"
                class="popover-burger-item popover-burger-item-remove hidden"
                id="popoverRemoveRoleBtn"
                title="Remove role"
                aria-label="Remove role"
              >
                <span class="popover-burger-icon is-remove" aria-hidden="true">&minus;</span>
                <span>Remove Role</span>
              </button>
              <button
                type="button"
                class="popover-burger-item"
                id="popoverEditDeptBtn"
                title="Change Department"
                aria-label="Change Department"
              >
                <span class="popover-burger-icon is-dept" aria-hidden="true">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M12 20h9"></path>
                    <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
                  </svg>
                </span>
                <span>Change Dept</span>
              </button>
            </div>
          </div>

          <div class="popover-profile-head">
            <div class="popover-avatar-wrap">
              <div class="popover-avatar-circle" id="popoverAvatarCircle" role="button" tabindex="0" aria-label="View Profile Picture" title="View Profile Picture">${renderAvatarInner(identity, 42)}</div>
              <button
                type="button"
                class="avatar-camera-btn"
                id="avatarUploadBtn"
                aria-label="Upload Profile Picture"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
                  <circle cx="12" cy="13" r="4"></circle>
                </svg>
              </button>
              <input type="file" id="avatarFileInput" accept="image/*" style="display:none;" />
            </div>

            <strong id="popoverUserName">${escapeHtml(identity.name)}</strong>
            <div class="popover-roles-stack" id="popoverRolesStack">
              <span class="popover-role-badge" id="popoverUserRole">${escapeHtml(formatDisplayRole(identity.primaryRole || identity.role))}</span>
              <span class="popover-role-badge popover-role-badge-secondary${identity.secondaryRole ? '' : ' hidden'}" id="popoverUserSecondaryRole">${escapeHtml(identity.secondaryRole ? formatDisplayRole(identity.secondaryRole) : '')}</span>
            </div>
            <div class="popover-dept-row" id="popoverDeptRow">
              <span class="popover-dept-text" id="popoverUserDept">${escapeHtml(formatDisplayDeptLabel(identity.department) || 'Set Department')}</span>
            </div>
            <div class="popover-dept-editor hidden" id="popoverDeptEditor">
              <select id="popoverDeptSelect" class="popover-dept-select" aria-label="Select Department">
                <option value="FSD (FINANCE SERVICES DEPARTMENT)">FSD (FINANCE SERVICES DEPARTMENT)</option>
                <option value="TSD (TECHNICAL SERVICES DEPARTMENT)">TSD (TECHNICAL SERVICES DEPARTMENT)</option>
                <option value="ISD (INSTITUTIONAL SERVICES DEPARTMENT)">ISD (INSTITUTIONAL SERVICES DEPARTMENT)</option>
                <option value="OGM (OFFICE OF THE GENERAL MANAGER)">OGM (OFFICE OF THE GENERAL MANAGER)</option>
              </select>
              <div class="popover-dept-editor-actions">
                <button type="button" id="popoverSaveDeptBtn" class="popover-dept-save-btn" title="Save Department">Save</button>
                <button type="button" id="popoverCancelDeptBtn" class="popover-dept-cancel-btn" title="Cancel">Cancel</button>
              </div>
            </div>
          </div>

          <div class="popover-actions">
            <button
              type="button"
              id="popoverThemeToggle"
              class="popover-action-btn"
              data-label="Dark Mode"
              aria-label="Dark Mode"
            ></button>
            <button
              type="button"
              id="popoverSettingsBtn"
              class="popover-action-btn"
              data-label="Settings"
              aria-label="Settings"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3"></circle>
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
              </svg>
            </button>
            <button
              type="button"
              id="popoverMusicBtn"
              class="popover-action-btn popover-music-btn"
              data-label="Music"
              aria-label="Background Music"
              aria-haspopup="true"
              aria-expanded="false"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M9 18V5l12-2v13"></path>
                <circle cx="6" cy="18" r="3"></circle>
                <circle cx="18" cy="16" r="3"></circle>
              </svg>
              <span class="bgm-playing-dot" id="bgmPlayingDot" aria-hidden="true"></span>
            </button>
            <button
              type="button"
              id="popoverLogoutBtn"
              class="popover-action-btn danger"
              data-label="Log Out"
              aria-label="Log Out"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
                <polyline points="16 17 21 12 16 7"></polyline>
                <line x1="21" y1="12" x2="9" y2="12"></line>
              </svg>
            </button>
          </div>
        </div>
      </div>

      <div class="bgm-menu-wrap bgm-menu-wrap-detached" id="bgmMenuWrap">
        <div class="bgm-popover-card" id="bgmPopoverCard" role="region" aria-label="Background Music Controls">
          <div class="bgm-icon-toolbar" role="group" aria-label="Music Categories">
            <button type="button" class="bgm-mode-icon-btn" data-bgm-mode="normal" title="Normal Day" aria-label="Normal Day" aria-pressed="false">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="4"></circle>
                <path d="M12 2v2"></path>
                <path d="M12 20v2"></path>
                <path d="m4.93 4.93 1.41 1.41"></path>
                <path d="m17.66 17.66 1.41 1.41"></path>
                <path d="M2 12h2"></path>
                <path d="M20 12h2"></path>
                <path d="m6.34 17.66-1.41 1.41"></path>
                <path d="m19.07 4.93-1.41 1.41"></path>
              </svg>
            </button>

            <button type="button" class="bgm-mode-icon-btn bgm-mode-christmas" data-bgm-mode="christmas" title="Christmas / Holiday" aria-label="Christmas / Holiday" aria-pressed="false">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polygon points="12 2 7 9 10 9 5 15 9 15 4 20 20 20 15 15 19 15 14 9 17 9 12 2"></polygon>
                <line x1="12" y1="20" x2="12" y2="23"></line>
              </svg>
            </button>

            <button type="button" class="bgm-mode-icon-btn bgm-mode-music" data-bgm-mode="music" title="My Music" aria-label="My Music" aria-pressed="false">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M9 18V5l12-2v13"></path>
                <circle cx="6" cy="18" r="3"></circle>
                <circle cx="18" cy="16" r="3"></circle>
              </svg>
            </button>

            <button type="button" class="bgm-mode-icon-btn bgm-mode-video" data-bgm-mode="video" title="Video Audio" aria-label="Video Audio" aria-pressed="false">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="2" y="4" width="20" height="16" rx="2.5"></rect>
                <polygon points="10 9 15 12 10 15 10 9" fill="currentColor" stroke="none"></polygon>
              </svg>
            </button>

            <input type="file" id="bgmFileInput" accept="audio/*" multiple style="display:none;" />
            <input type="file" id="bgmVideoInput" accept="video/*" multiple style="display:none;" />
          </div>

          <div class="bgm-now-box">
            <span class="bgm-eq-bars" id="bgmEqBars" aria-hidden="true"><i></i><i></i><i></i></span>
            <span class="bgm-now-playing" id="bgmNowPlayingText">Upbeat Pop Groove</span>
          </div>

          <div class="bgm-transport-row">
            <button type="button" id="bgmShuffleBtn" class="bgm-transport-btn bgm-mode-toggle-btn" title="Shuffle / Rumble: OFF" aria-label="Shuffle Off" aria-pressed="false">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="16 3 21 3 21 8"></polyline>
                <line x1="4" y1="20" x2="21" y2="3"></line>
                <polyline points="21 16 21 21 16 21"></polyline>
                <line x1="15" y1="15" x2="21" y2="21"></line>
                <line x1="4" y1="4" x2="9" y2="9"></line>
              </svg>
            </button>
            <button type="button" id="bgmPrevBtn" class="bgm-transport-btn" title="Previous Track" aria-label="Previous Track">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <polygon points="19 20 9 12 19 4 19 20"></polygon>
                <rect x="5" y="4" width="2.5" height="16" rx="1"></rect>
              </svg>
            </button>
            <button type="button" id="bgmPlayPauseBtn" class="bgm-play-btn" title="Play" aria-label="Play" aria-pressed="false">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <polygon points="6 4 20 12 6 20 6 4"></polygon>
              </svg>
            </button>
            <button type="button" id="bgmNextBtn" class="bgm-transport-btn" title="Next Track" aria-label="Next Track">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <polygon points="5 4 15 12 5 20 5 4"></polygon>
                <rect x="16.5" y="4" width="2.5" height="16" rx="1"></rect>
              </svg>
            </button>
            <button type="button" id="bgmLoopModeBtn" class="bgm-transport-btn bgm-mode-toggle-btn is-repeat-all" title="Play All (Sunod-sunod)" aria-label="Play All Tracks Sequentially" aria-pressed="false">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="17 2 21 6 17 10"></polyline>
                <path d="M3 11V9a4 4 0 0 1 4-4h14"></path>
                <polyline points="7 22 3 18 7 14"></polyline>
                <path d="M21 13v2a4 4 0 0 1-4 4H3"></path>
              </svg>
            </button>
          </div>

          <div class="bgm-volume-row">
            <button type="button" id="bgmMuteBtn" class="bgm-mute-btn" aria-label="Mute" title="Mute">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
                <path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>
              </svg>
            </button>
            <input
              type="range"
              id="bgmVolumeSlider"
              class="bgm-volume-slider"
              min="0"
              max="100"
              step="1"
              value="45"
              aria-label="Volume"
            />
            <span class="bgm-volume-value" id="bgmVolumeValue">45%</span>
          </div>

          <div class="bgm-track-list" id="bgmTrackList" role="list" aria-label="Playlist"></div>
        </div>
      </div>
    `;

    const wrap = document.getElementById('userMenuWrap');
    const pillBtn = document.getElementById('userPillBtn');
    const notifWrap = document.getElementById('notifMenuWrap');
    const notifBtn = document.getElementById('notifBellBtn');
    const bgmWrap = document.getElementById('bgmMenuWrap');
    const bgmBtn = document.getElementById('popoverMusicBtn') || document.getElementById('bgmMenuBtn');
    const settingsWrap = document.getElementById('notifSettingsWrap');
    const settingsBtn = document.getElementById('notifSettingsBtn');
    const settingsDropdown = document.getElementById('notifSettingsDropdown');

    const supportsHover = () =>
      Boolean(window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches);

    let notifHoverOpenedAt = 0;
    let userHoverOpenedAt = 0;

    notifWrap?.addEventListener('mouseenter', () => {
      if (!supportsHover()) return;
      closeUserPopoverImmediately(true);
      closeBgmPopoverImmediately(true);
      notifWrap.classList.remove('force-closed');
      notifWrap.classList.add('hover-open');
      notifHoverOpenedAt = Date.now();
      notifBtn?.setAttribute('aria-expanded', 'true');
      renderTopbarNotifications();
    });

    notifWrap?.addEventListener('mouseleave', () => {
      if (!supportsHover()) return;
      notifWrap.classList.remove('hover-open', 'force-closed');
      notifHoverOpenedAt = 0;
      notifBtn?.setAttribute('aria-expanded', notifWrap.classList.contains('open') ? 'true' : 'false');
    });

    notifBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      triggerNotifBellEffect('tap');
      closeUserPopoverImmediately(true);
      closeBgmPopoverImmediately(true);
      document.querySelectorAll('.burger-menu-wrap.open').forEach((m) => m.classList.remove('open'));
      settingsWrap?.classList.remove('open');
      settingsDropdown?.classList.add('hidden');
      settingsBtn?.setAttribute('aria-expanded', 'false');

      const isPinnedOpen = notifWrap.classList.contains('open');
      const isForceClosed = notifWrap.classList.contains('force-closed');
      const hoveredOpenLongEnough =
        supportsHover() &&
        !isForceClosed &&
        notifWrap.classList.contains('hover-open') &&
        notifHoverOpenedAt > 0 &&
        Date.now() - notifHoverOpenedAt > 360;

      if (isPinnedOpen || hoveredOpenLongEnough) {
        closeNotifPopoverImmediately(true);
        notifHoverOpenedAt = 0;
        return;
      }

      notifWrap.classList.remove('force-closed');
      notifWrap.classList.add('open');
      notifBtn.setAttribute('aria-expanded', 'true');
      renderTopbarNotifications();
    });

    bgmBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      closeNotifPopoverImmediately(true);
      closeUserPopoverImmediately(true);
      document.querySelectorAll('.burger-menu-wrap.open').forEach((m) => m.classList.remove('open'));
      const willOpen = !bgmWrap?.classList.contains('open');
      if (willOpen) {
        bgmWrap?.classList.remove('force-closed');
        bgmWrap?.classList.add('open');
        bgmBtn.setAttribute('aria-expanded', 'true');
        syncBgmPopoverUI();
      } else {
        closeBgmPopoverImmediately(false);
      }
    });

    document.getElementById('bgmPlayPauseBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleBgmEnabled();
    });

    document.getElementById('bgmPrevBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      stepBgmTrack(-1);
    });

    document.getElementById('bgmNextBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      stepBgmTrack(1);
    });

    document.getElementById('bgmShuffleBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleBgmShuffle();
    });

    document.getElementById('bgmLoopModeBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleBgmLoopMode();
    });

    const bgmFileInput = document.getElementById('bgmFileInput');
    const bgmVideoInput = document.getElementById('bgmVideoInput');

    bgmFileInput?.addEventListener('change', (e) => {
      handleAddBgmMusicFiles(e.target.files);
      e.target.value = '';
    });
    bgmVideoInput?.addEventListener('change', (e) => {
      handleAddBgmMusicFiles(e.target.files);
      e.target.value = '';
    });

    document.querySelectorAll('.bgm-mode-icon-btn[data-bgm-mode]').forEach((modeBtn) => {
      modeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const mode = modeBtn.getAttribute('data-bgm-mode') || 'normal';
        setBgmMode(mode, true);
      });
    });

    document.getElementById('bgmTrackList')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const linkBtn = e.target.closest('[data-bgm-add-link]');
      if (linkBtn) {
        const kind = linkBtn.getAttribute('data-bgm-add-link') === 'video' ? 'video' : 'music';
        openBgmLinkModal(kind);
        return;
      }
      const addBtn = e.target.closest('[data-bgm-add-kind]');
      if (addBtn) {
        const kind = addBtn.getAttribute('data-bgm-add-kind') === 'video' ? 'video' : 'music';
        openBgmMediaPicker(kind);
        return;
      }
      const delBtn = e.target.closest('[data-bgm-del-id]');
      if (delBtn) {
        removeCustomBgmTrack(delBtn.getAttribute('data-bgm-del-id'));
        return;
      }
      const selBtn = e.target.closest('[data-bgm-select-id]');
      if (selBtn) {
        selectBgmTrack(selBtn.getAttribute('data-bgm-select-id'), true);
      }
    });

    document.getElementById('bgmVolumeSlider')?.addEventListener('input', (e) => {
      e.stopPropagation();
      const val = Number(e.target.value) / 100;
      setBgmVolume(val);
    });

    document.getElementById('bgmMuteBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if ((bgmState.prefs.volume || 0) > 0.01) {
        setBgmVolume(0);
      } else {
        setBgmVolume(bgmState.lastNonZeroVolume || 0.45);
      }
    });

    let notifOptionsHoverTimer = null;
    function openNotifOptionsMenu() {
      if (notifOptionsHoverTimer) {
        clearTimeout(notifOptionsHoverTimer);
        notifOptionsHoverTimer = null;
      }
      settingsDropdown?.classList.remove('hidden');
      settingsWrap?.classList.add('open');
      settingsBtn?.setAttribute('aria-expanded', 'true');
    }
    function scheduleNotifOptionsClose() {
      if (notifOptionsHoverTimer) clearTimeout(notifOptionsHoverTimer);
      notifOptionsHoverTimer = setTimeout(() => {
        settingsDropdown?.classList.add('hidden');
        settingsWrap?.classList.remove('open');
        settingsBtn?.setAttribute('aria-expanded', 'false');
      }, 160);
    }

    settingsWrap?.addEventListener('mouseenter', () => {
      if (!supportsHover()) return;
      openNotifOptionsMenu();
    });
    settingsWrap?.addEventListener('mouseleave', () => {
      if (!supportsHover()) return;
      scheduleNotifOptionsClose();
    });

    settingsBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = settingsDropdown?.classList.contains('hidden');
      settingsDropdown?.classList.toggle('hidden', !willOpen);
      settingsWrap?.classList.toggle('open', Boolean(willOpen));
      settingsBtn.setAttribute('aria-expanded', String(Boolean(willOpen)));
    });

    document.getElementById('notifMarkAllBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (global.LeyecoRequisitionStore?.markAllNotificationsRead) {
        global.LeyecoRequisitionStore.markAllNotificationsRead(resolveUserIdentity().roleKey);
      }
      settingsDropdown?.classList.add('hidden');
      settingsWrap?.classList.remove('open');
      settingsBtn?.setAttribute('aria-expanded', 'false');
      renderTopbarNotifications();
    });

    document.getElementById('notifDevicePushBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      settingsDropdown?.classList.add('hidden');
      settingsWrap?.classList.remove('open');
      settingsBtn?.setAttribute('aria-expanded', 'false');
      requestDeviceNotificationPermission(true);
    });

    document.getElementById('notifHistoryBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      openNotificationHistoryView();
    });

    syncDevicePushButtonUI();

    wrap?.addEventListener('mouseenter', () => {
      if (!supportsHover()) return;
      closeNotifPopoverImmediately(true);
      closeBgmPopoverImmediately(true);
      wrap.classList.remove('force-closed');
      wrap.classList.add('hover-open');
      userHoverOpenedAt = Date.now();
      pillBtn?.setAttribute('aria-expanded', 'true');
    });

    wrap?.addEventListener('mouseleave', () => {
      if (!supportsHover()) return;
      wrap.classList.remove('hover-open', 'force-closed');
      userHoverOpenedAt = 0;
      pillBtn?.setAttribute('aria-expanded', wrap.classList.contains('open') ? 'true' : 'false');
    });

    pillBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      closeNotifPopoverImmediately(true);
      closeBgmPopoverImmediately(true);
      document.querySelectorAll('.burger-menu-wrap.open').forEach((m) => m.classList.remove('open'));

      const isPinnedOpen = wrap.classList.contains('open');
      const isForceClosed = wrap.classList.contains('force-closed');
      const hoveredOpenLongEnough =
        !isForceClosed &&
        wrap.classList.contains('hover-open') &&
        userHoverOpenedAt > 0 &&
        Date.now() - userHoverOpenedAt > 360;

      if (isPinnedOpen || hoveredOpenLongEnough) {
        closeUserPopoverImmediately(true);
        userHoverOpenedAt = 0;
        return;
      }

      wrap.classList.remove('force-closed');
      wrap.classList.add('open');
      pillBtn.setAttribute('aria-expanded', 'true');
    });

    document.addEventListener('click', (e) => {
      const settingsModalEl = document.getElementById('globalSettingsModal');
      const settingsDialogEl = settingsModalEl?.querySelector('.global-settings-dialog');
      const clickedInsideSettings = Boolean(settingsDialogEl && settingsDialogEl.contains(e.target));

      if (wrap && !wrap.contains(e.target) && !clickedInsideSettings) {
        closeUserPopoverImmediately(false);
        userHoverOpenedAt = 0;
      }
      if (settingsWrap && !settingsWrap.contains(e.target)) {
        settingsWrap.classList.remove('open');
        settingsDropdown?.classList.add('hidden');
        settingsBtn?.setAttribute('aria-expanded', 'false');
      }
      if (notifWrap && !notifWrap.contains(e.target)) {
        closeNotifPopoverImmediately(false);
        notifHoverOpenedAt = 0;
      }
      if (bgmWrap && !bgmWrap.contains(e.target)) {
        closeBgmPopoverImmediately(false);
      }
    });

    document.addEventListener(
      'click',
      (e) => {
        const histEl = document.getElementById('notifHistoryView');
        if (
          histEl &&
          !histEl.classList.contains('hidden') &&
          e.target.closest('#openMenuBtn, #approverBurgerBtn, #adminBurgerBtn, .menu-option-card')
        ) {
          closeNotificationHistoryView(true);
        }
      },
      true
    );

    // Portal & enhance all page/modal banners into floating pop-up toasts
    enhanceAllFloatingToasts();

    function closeTopmostOpenModal() {
      const sigSecModal = document.getElementById('globalSigSecurityModal');
      if (sigSecModal && !sigSecModal.classList.contains('hidden')) {
        // Mandatory Signature Required lock — block Escape dismissal
        return true;
      }

      const globalModals = [
        { id: 'bgmLinkModal', closeSel: '#bgmLinkCloseBtn' },
        { id: 'globalAvatarViewerModal', closeSel: null },
        { id: 'globalDeleteAccModal', closeSel: '#cancelDeleteAccBtn' },
        { id: 'globalShowSigModal', closeSel: '#closeShowSigModalBtn' },
        { id: 'globalSigChangeModal', closeSel: '#closeSigChangeModalBtn' },
        { id: 'globalEditProfileModal', closeSel: '#closeEditProfileBtn' },
        { id: 'globalSettingsModal', closeSel: null },
      ];
      for (const cfg of globalModals) {
        const el = document.getElementById(cfg.id);
        if (el && !el.classList.contains('hidden')) {
          const btn = cfg.closeSel ? el.querySelector(cfg.closeSel) : null;
          if (btn) btn.click();
          else el.classList.add('hidden');
          return true;
        }
      }

      const openBackdrops = Array.from(
        document.querySelectorAll(
          '.fm-modal-backdrop:not(.hidden), .sig-modal-backdrop:not(.hidden), .modal-backdrop:not(.hidden)'
        )
      );
      for (let i = openBackdrops.length - 1; i >= 0; i--) {
        const modalEl = openBackdrops[i];
        if (modalEl.id === 'firstLoginModal') {
          return true;
        }
        const closeBtn = modalEl.querySelector(
          'button[id*="close" i], button[id*="cancel" i], button[aria-label="Close"]'
        );
        if (closeBtn) closeBtn.click();
        else modalEl.classList.add('hidden');
        return true;
      }
      return false;
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (closeTopmostOpenModal()) {
          return;
        }
        if (wrap?.classList.contains('open') || wrap?.classList.contains('hover-open')) {
          closeUserPopoverImmediately(true);
          userHoverOpenedAt = 0;
        }
        if (bgmWrap?.classList.contains('open') || bgmWrap?.classList.contains('hover-open')) {
          closeBgmPopoverImmediately(false);
        }
        if (settingsWrap?.classList.contains('open')) {
          settingsWrap.classList.remove('open');
          settingsDropdown?.classList.add('hidden');
          settingsBtn?.setAttribute('aria-expanded', 'false');
        } else if (notifWrap?.classList.contains('open') || notifWrap?.classList.contains('hover-open')) {
          closeNotifPopoverImmediately(true);
          notifHoverOpenedAt = 0;
        }
      }
    });

    document.getElementById('popoverThemeToggle')?.addEventListener('click', toggleTheme);
    document.getElementById('popoverLogoutBtn')?.addEventListener('click', logoutUser);

    // Profile top-right burger menu (+ Role, - Role, Change Department)
    const profMenuWrap = document.getElementById('popoverProfileMenuWrap');
    const profMenuBtn = document.getElementById('popoverProfileMenuBtn');
    const closeProfMenu = () => {
      profMenuWrap?.classList.remove('open');
      profMenuBtn?.setAttribute('aria-expanded', 'false');
    };
    profMenuBtn?.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const willOpen = !profMenuWrap?.classList.contains('open');
      if (willOpen) {
        profMenuWrap?.classList.add('open');
        profMenuBtn.setAttribute('aria-expanded', 'true');
      } else {
        closeProfMenu();
      }
    });
    document.getElementById('userPopoverCard')?.addEventListener('click', (ev) => {
      if (profMenuWrap?.classList.contains('open') && !profMenuWrap.contains(ev.target)) {
        closeProfMenu();
      }
    });

    // Inline Department Editor (User transferred department)
    const deptRowEl = document.getElementById('popoverDeptRow');
    const deptEditorEl = document.getElementById('popoverDeptEditor');
    const deptSelectEl = document.getElementById('popoverDeptSelect');
    const editDeptBtn = document.getElementById('popoverEditDeptBtn');
    const saveDeptBtn = document.getElementById('popoverSaveDeptBtn');
    const cancelDeptBtn = document.getElementById('popoverCancelDeptBtn');

    editDeptBtn?.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      closeProfMenu();
      const curDept = String(resolveUserIdentity().department || '').trim();
      if (deptSelectEl && curDept) {
        const hasMatch = Array.from(deptSelectEl.options).some((o) => o.value === curDept);
        if (!hasMatch) {
          const opt = document.createElement('option');
          opt.value = curDept;
          opt.textContent = curDept;
          deptSelectEl.appendChild(opt);
        }
        deptSelectEl.value = curDept;
      }
      deptRowEl?.classList.add('hidden');
      deptEditorEl?.classList.remove('hidden');
      deptSelectEl?.focus?.();
    });

    cancelDeptBtn?.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      deptEditorEl?.classList.add('hidden');
      deptRowEl?.classList.remove('hidden');
    });

    saveDeptBtn?.addEventListener('click', async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const nextDept = String(deptSelectEl?.value || '').trim();
      if (!nextDept) return;
      const sdk = global.LeyecoFirebaseSDK;
      if (!sdk || typeof sdk.updateOwnProfile !== 'function') {
        showHeadsUpNotification({
          title: 'Action Required',
          message: 'Profile update service is currently unavailable. Please refresh the page.',
          type: 'error',
          playSound: false,
          notifyDevice: false,
        });
        return;
      }
      saveDeptBtn.disabled = true;
      saveDeptBtn.textContent = 'Saving...';
      try {
        const ok = await sdk.updateOwnProfile({ department: nextDept });
        if (!ok) {
          showHeadsUpNotification({
            title: 'Action Required',
            message: 'Unable to update your department. Please try again.',
            type: 'error',
            playSound: false,
            notifyDevice: false,
          });
          return;
        }
        if (sessionUserCache && typeof sessionUserCache === 'object') {
          sessionUserCache.department = nextDept;
        }
        if (document.body?.dataset) {
          document.body.dataset.userDept = nextDept;
        }
        deptEditorEl?.classList.add('hidden');
        deptRowEl?.classList.remove('hidden');
        refreshTopbarIdentity();
        try {
          window.dispatchEvent(new CustomEvent('leyeco:user-profile-updated', { detail: { department: nextDept } }));
        } catch (_e) {
          // ignore
        }
        showHeadsUpNotification({
          title: 'Department Updated',
          message: `Your department has been updated to ${nextDept}.`,
          type: 'success',
          playSound: false,
          notifyDevice: false,
        });
      } catch (_err) {
        showHeadsUpNotification({
          title: 'Action Required',
          message: 'Unable to save department changes at this time. Please try again.',
          type: 'error',
          playSound: false,
          notifyDevice: false,
        });
      } finally {
        saveDeptBtn.disabled = false;
        saveDeptBtn.textContent = 'Save';
      }
    });

    // Edit Profile Modal (Name, Department, Gender, Photo)
    function ensureEditProfileModal() {
      let modal = document.getElementById('globalEditProfileModal');
      if (modal) return modal;
      const host = document.createElement('div');
      host.innerHTML = `
        <div id="globalEditProfileModal" class="global-settings-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="editProfileModalTitle">
          <div class="edit-profile-dialog">
            <div class="edit-profile-head">
              <h3 id="editProfileModalTitle">Edit Profile</h3>
              <button type="button" id="closeEditProfileBtn" class="btn-modal-close-corner" aria-label="Close" title="Close">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <line x1="18" y1="6" x2="6" y2="18"></line>
                  <line x1="6" y1="6" x2="18" y2="18"></line>
                </svg>
              </button>
            </div>

            <div id="editProfileFeedback" class="alert-banner hidden"></div>

            <div class="edit-profile-avatar-row">
              <div class="edit-profile-avatar-preview" id="editProfileAvatarPreview"></div>
              <div class="edit-profile-avatar-meta">
                <strong id="editProfileAvatarName">User</strong>
                <button type="button" id="editProfileChangePhotoBtn" class="edit-profile-photo-btn">Change Photo</button>
              </div>
            </div>

            <form id="editProfileForm" class="edit-profile-form">
              <div class="edit-profile-field">
                <label for="editProfileFullName">Full Name</label>
                <input type="text" id="editProfileFullName" maxlength="120" required placeholder="Enter your full name" autocomplete="name" />
              </div>

              <div class="edit-profile-field">
                <label for="editProfileEmail">Email</label>
                <input type="email" id="editProfileEmail" readonly />
              </div>

              <div class="edit-profile-field">
                <label for="editProfileDept">Department</label>
                <select id="editProfileDept" required>
                  <option value="FSD (FINANCE SERVICES DEPARTMENT)">FSD (FINANCE SERVICES DEPARTMENT)</option>
                  <option value="TSD (TECHNICAL SERVICES DEPARTMENT)">TSD (TECHNICAL SERVICES DEPARTMENT)</option>
                  <option value="ISD (INSTITUTIONAL SERVICES DEPARTMENT)">ISD (INSTITUTIONAL SERVICES DEPARTMENT)</option>
                  <option value="OGM (OFFICE OF THE GENERAL MANAGER)">OGM (OFFICE OF THE GENERAL MANAGER)</option>
                </select>
              </div>

              <div class="edit-profile-field">
                <span class="edit-profile-lbl">Gender</span>
                <div class="edit-profile-gender-row" role="radiogroup" aria-label="Gender">
                  <label class="edit-profile-gender-opt">
                    <input type="radio" name="editProfileGender" value="male" />
                    <span>Male</span>
                  </label>
                  <label class="edit-profile-gender-opt">
                    <input type="radio" name="editProfileGender" value="female" />
                    <span>Female</span>
                  </label>
                </div>
              </div>

              <div class="edit-profile-field">
                <span class="edit-profile-lbl">Assigned Role</span>
                <div class="edit-profile-role-line" id="editProfileRoleLine"></div>
              </div>

              <div class="edit-profile-actions">
                <button type="button" id="cancelEditProfileBtn" class="edit-profile-cancel-btn">Cancel</button>
                <button type="submit" id="saveEditProfileBtn" class="edit-profile-save-btn">Save Changes</button>
              </div>
            </form>
          </div>
        </div>
      `;
      modal = host.firstElementChild;
      document.body.appendChild(modal);

      const closeModal = () => {
        modal.classList.add('hidden');
      };
      modal.querySelector('#closeEditProfileBtn')?.addEventListener('click', closeModal);
      modal.querySelector('#cancelEditProfileBtn')?.addEventListener('click', closeModal);
      modal.addEventListener('click', (ev) => {
        if (ev.target === modal) closeModal();
      });
      modal.querySelector('#editProfileChangePhotoBtn')?.addEventListener('click', () => {
        document.getElementById('avatarFileInput')?.click();
      });

      const form = modal.querySelector('#editProfileForm');
      const feedbackEl = modal.querySelector('#editProfileFeedback');
      const saveBtn = modal.querySelector('#saveEditProfileBtn');
      const nameInput = modal.querySelector('#editProfileFullName');
      const deptSelect = modal.querySelector('#editProfileDept');

      const showFeedback = (msg, isError = true) => {
        if (!feedbackEl) return;
        feedbackEl.textContent = msg;
        feedbackEl.classList.remove('hidden', 'success', 'error');
        feedbackEl.classList.add(isError ? 'error' : 'success');
      };

      form?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (feedbackEl) feedbackEl.classList.add('hidden');
        const nextName = String(nameInput?.value || '').replace(/\s+/g, ' ').trim().slice(0, 120);
        const nextDept = String(deptSelect?.value || '').trim().slice(0, 120);
        const selectedGender = modal.querySelector('input[name="editProfileGender"]:checked')?.value;
        const nextGender = selectedGender === 'female' ? 'female' : 'male';

        if (nextName.length < 2) {
          showFeedback('Please enter a valid full name (at least 2 characters).', true);
          nameInput?.focus();
          return;
        }
        if (!nextDept) {
          showFeedback('Please select a department.', true);
          deptSelect?.focus();
          return;
        }

        if (saveBtn) {
          saveBtn.disabled = true;
          saveBtn.textContent = 'Saving...';
        }
        try {
          let savedOk = false;
          let errorMsg = '';

          if (window.LeyecoData?.fetch) {
            try {
              const res = await window.LeyecoData.fetch('auth/profile', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  action: 'update_profile',
                  full_name: nextName,
                  department: nextDept,
                  gender: nextGender,
                }),
              });
              const data = await res.json().catch(() => ({}));
              if (res.ok && data?.success) {
                savedOk = true;
              } else if (data?.error) {
                errorMsg = String(data.error);
              }
            } catch (_e) {
              // fallback to SDK below
            }
          }

          const sdk = global.LeyecoFirebaseSDK;
          if (sdk && typeof sdk.updateOwnProfile === 'function') {
            try {
              const sdkOk = await sdk.updateOwnProfile({
                fullName: nextName,
                department: nextDept,
                gender: nextGender,
              });
              if (sdkOk) savedOk = true;
            } catch (_e) {
              // ignore if primary save already succeeded
            }
          }

          if (!savedOk) {
            showFeedback(errorMsg || 'Unable to save your profile changes. Please try again.', true);
            return;
          }

          if (sessionUserCache && typeof sessionUserCache === 'object') {
            sessionUserCache.full_name = nextName;
            sessionUserCache.fullName = nextName;
            sessionUserCache.name = nextName;
            sessionUserCache.department = nextDept;
            sessionUserCache.gender = nextGender;
          }
          if (document.body?.dataset) {
            document.body.dataset.userName = nextName;
            document.body.dataset.userDept = nextDept;
            document.body.dataset.userGender = nextGender;
          }
          refreshTopbarIdentity();
          try {
            window.dispatchEvent(
              new CustomEvent('leyeco:user-profile-updated', {
                detail: { fullName: nextName, department: nextDept, gender: nextGender },
              })
            );
            window.dispatchEvent(
              new CustomEvent('leyeco:user-updated', {
                detail: { fullName: nextName, department: nextDept, gender: nextGender },
              })
            );
          } catch (_e) {
            // ignore
          }
          closeModal();
          showHeadsUpNotification({
            title: 'Profile Updated',
            message: `Your profile details have been saved, ${nextName}.`,
            type: 'success',
            playSound: false,
            notifyDevice: false,
          });
        } catch (_err) {
          showFeedback('Unable to save profile changes at this time. Please try again.', true);
        } finally {
          if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.textContent = 'Save Changes';
          }
        }
      });

      return modal;
    }

    function openEditProfileModal() {
      const modal = ensureEditProfileModal();
      const curId = resolveUserIdentity();
      const feedbackEl = modal.querySelector('#editProfileFeedback');
      feedbackEl?.classList.add('hidden');

      const previewEl = modal.querySelector('#editProfileAvatarPreview');
      if (previewEl) {
        previewEl.innerHTML = renderAvatarInner(curId, 28);
      }
      const avatarNameEl = modal.querySelector('#editProfileAvatarName');
      if (avatarNameEl) avatarNameEl.textContent = curId.name || 'User';

      const nameInput = modal.querySelector('#editProfileFullName');
      if (nameInput) nameInput.value = curId.name || '';

      const emailInput = modal.querySelector('#editProfileEmail');
      if (emailInput) emailInput.value = curId.email || '';

      const deptSelect = modal.querySelector('#editProfileDept');
      const curDept = String(curId.department || '').trim();
      if (deptSelect && curDept) {
        const hasMatch = Array.from(deptSelect.options).some((o) => o.value === curDept);
        if (!hasMatch) {
          const opt = document.createElement('option');
          opt.value = curDept;
          opt.textContent = curDept;
          deptSelect.appendChild(opt);
        }
        deptSelect.value = curDept;
      }

      const curGender = String(curId.gender || 'male').toLowerCase() === 'female' ? 'female' : 'male';
      modal.querySelectorAll('input[name="editProfileGender"]').forEach((radio) => {
        radio.checked = radio.value === curGender;
      });

      const roleLine = modal.querySelector('#editProfileRoleLine');
      if (roleLine) {
        roleLine.innerHTML = '';
        const primaryBadge = document.createElement('span');
        primaryBadge.className = 'popover-role-badge';
        primaryBadge.textContent = formatDisplayRole(curId.primaryRole || curId.role);
        roleLine.appendChild(primaryBadge);
        if (curId.secondaryRole) {
          const secBadge = document.createElement('span');
          secBadge.className = 'popover-role-badge popover-role-badge-secondary';
          secBadge.textContent = formatDisplayRole(curId.secondaryRole);
          roleLine.appendChild(secBadge);
        }
      }

      modal.classList.remove('hidden');
      setTimeout(() => nameInput?.focus(), 40);
    }

    document.getElementById('popoverEditProfileBtn')?.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      closeProfMenu();
      closeUserPopoverImmediately(true);
      openEditProfileModal();
    });

    document.getElementById('popoverAddRoleBtn')?.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      closeProfMenu();
      const curId = resolveUserIdentity();
      if (curId.isSessionAdmin || curId.isAdmin) {
        openAdminAddRoleModal('add');
      } else {
        openRequestAdditionalRoleModal();
      }
    });
    document.getElementById('popoverRemoveRoleBtn')?.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      closeProfMenu();
      openAdminAddRoleModal('remove');
    });

    const avatarCircleBtn = document.getElementById('popoverAvatarCircle');
    const avatarUploadBtn = document.getElementById('avatarUploadBtn');
    const avatarFileInput = document.getElementById('avatarFileInput');

    function openAvatarViewerOrUpload() {
      const identity = resolveUserIdentity();
      const uploadedUrl = getSavedAvatarForIdentity(identity);
      if (!uploadedUrl) {
        avatarFileInput?.click();
        return;
      }
      ensureSettingsModals();
      const modal = document.getElementById('globalAvatarViewerModal');
      const imgEl = document.getElementById('globalAvatarViewerImg');
      const nameEl = document.getElementById('globalAvatarViewerName');
      if (imgEl) imgEl.src = uploadedUrl;
      if (nameEl) nameEl.textContent = identity.name || 'Profile Picture';
      closeUserPopoverImmediately(true);
      modal?.classList.remove('hidden');
    }

    avatarCircleBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      openAvatarViewerOrUpload();
    });
    avatarCircleBtn?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openAvatarViewerOrUpload();
      }
    });

    avatarUploadBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      avatarFileInput?.click();
    });

    avatarFileInput?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file || !file.type.startsWith('image/')) return;
      resizeAvatarFile(file, (dataUrl) => {
        saveUserAvatar(resolveUserIdentity(), dataUrl);
        refreshTopbarIdentity();
        const viewerModal = document.getElementById('globalAvatarViewerModal');
        const viewerImg = document.getElementById('globalAvatarViewerImg');
        if (viewerModal && !viewerModal.classList.contains('hidden') && viewerImg) {
          viewerImg.src = dataUrl;
        }
      });
      e.target.value = '';
    });

    const popoverSettingsBtn = document.getElementById('popoverSettingsBtn');
    popoverSettingsBtn?.addEventListener('mouseenter', (e) => {
      if (!supportsHover()) return;
      const modal = document.getElementById('globalSettingsModal');
      modal?.__cancelHoverClose?.();
      openSettingsModal(e.currentTarget);
    });
    popoverSettingsBtn?.addEventListener('mouseleave', () => {
      if (!supportsHover()) return;
      const modal = document.getElementById('globalSettingsModal');
      modal?.__scheduleHoverClose?.();
    });
    popoverSettingsBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const modal = document.getElementById('globalSettingsModal');
      modal?.__cancelHoverClose?.();
      if (!supportsHover() && modal && !modal.classList.contains('hidden')) {
        modal.classList.add('hidden');
        return;
      }
      openSettingsModal(e.currentTarget);
    });

    document.addEventListener('click', (e) => {
      const modal = document.getElementById('globalSettingsModal');
      if (modal && !modal.classList.contains('hidden')) {
        const dialog = modal.querySelector('.global-settings-dialog');
        if (dialog && !dialog.contains(e.target) && !popoverSettingsBtn?.contains(e.target)) {
          modal.classList.add('hidden');
        }
      }
    });

    consumePendingWelcomeToast();
    renderTopbarNotifications();
    applyTheme(getSavedTheme());
    syncBgmPopoverUI();
    loadBgmCustomTracksFromDb().then(() => {
      if (bgmState.prefs.enabled) {
        startBgmPlayback(false);
      }
      syncBgmFromCloud();
    });

    // Entry signature modal disabled — allow immediate access to portal
    try {
      sessionStorage.removeItem(SESSION_SIG_GATE_PENDING_KEY);
    } catch (_e) {
      // ignore
    }
  }

  window.addEventListener('pageshow', (e) => {
    if (!e?.persisted) return;
    const activeCachedUser = readCachedSessionUser();
    if (activeCachedUser && evaluateLoginSignatureGate(activeCachedUser) === 'reject') {
      rejectUnsignedToLogin();
    }
  });

  window.addEventListener('storage', (e) => {
    if (!e.key || THEME_KEYS.includes(e.key)) {
      applyTheme(getSavedTheme());
    }
    if (!e.key || e.key === BGM_PREFS_KEY) {
      const latest = loadBgmPrefs();
      bgmState.prefs = latest;
      bgmState.activeCategory = resolveEffectiveBgmTrack(latest.mode);
      if (!latest.enabled && bgmState.isPlaying) {
        stopBgmPlayback(true);
      } else if (latest.enabled && bgmState.isPlaying) {
        applyBgmGainNow(latest.volume);
      }
      syncBgmPopoverUI();
    }
    refreshTopbarIdentity();
    renderTopbarNotifications();
  });

  function syncOpenSigChangeModal() {
    const modal = document.getElementById('globalSigChangeModal');
    if (modal && !modal.classList.contains('hidden')) {
      modal.__renderComparisonState?.();
    }
  }

  const refreshPopoverState = () => {
    refreshTopbarIdentity();
    renderTopbarNotifications();
    syncOpenSigChangeModal();
  };

  window.addEventListener('leyeco:store-synced', refreshPopoverState);
  window.addEventListener('leyeco:user-updated', refreshPopoverState);
  window.addEventListener('leyeco:signature-updated', refreshPopoverState);
  window.addEventListener('leyeco:firebase-sdk-ready', () => {
    syncBgmFromCloud();
  });
  window.addEventListener('leyeco:firebase-auth-changed', () => {
    refreshPopoverState();
    const uid = getActiveBgmOwnerUid();
    if (!uid) {
      bgmState.cloudSyncedUid = '';
      bgmState.lastCloudPrefsJson = '';
    } else if (uid !== bgmState.cloudSyncedUid) {
      loadBgmCustomTracksFromDb().then(() => {
        syncBgmFromCloud(true);
      });
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initTopbarUserPopover);
  } else {
    initTopbarUserPopover();
  }

  function consumePendingNavigation() {
    if (global.__leyecoPendingNav) {
      const route = global.__leyecoPendingNav;
      global.__leyecoPendingNav = null;
      return route;
    }
    try {
      const raw = sessionStorage.getItem(PENDING_NAV_KEY);
      if (!raw) return null;
      sessionStorage.removeItem(PENDING_NAV_KEY);
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }

  /* ========================================================================
   * Universal 4D Row Detail Modal & Clickable Rows (All Cards & All Portals)
   * ======================================================================== */
  function escapeRdHtml(val) {
    return String(val ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function formatCellDetailText(td) {
    if (!td) return '';
    const clone = td.cloneNode(true);
    clone.querySelectorAll('script, style, svg, button, input, select, textarea, .budget-bar-track').forEach((n) => n.remove());
    clone.querySelectorAll('br').forEach((br) => br.replaceWith(document.createTextNode('\n')));
    clone.querySelectorAll('div, p, li').forEach((el) => {
      el.insertBefore(document.createTextNode('\n'), el.firstChild);
    });
    return String(clone.textContent || '')
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
  }

  function ensureRowDetailModalDom() {
    let backdrop = document.getElementById('leyecoUniversalRowDetailModal');
    if (backdrop) return backdrop;
    backdrop = document.createElement('div');
    backdrop.id = 'leyecoUniversalRowDetailModal';
    backdrop.className = 'uni-rd-backdrop hidden';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'uniRdTitle');
    backdrop.innerHTML = `
      <div class="uni-rd-dialog" id="uniRdDialog">
        <div class="uni-rd-head">
          <div class="uni-rd-head-left">
            <span class="uni-rd-head-icon" id="uniRdIcon" aria-hidden="true">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
            </span>
            <div class="uni-rd-head-text">
              <div class="uni-rd-eyebrow" id="uniRdEyebrow">Record Details</div>
              <h3 class="uni-rd-title" id="uniRdTitle">Details</h3>
              <div class="uni-rd-subtitle hidden" id="uniRdSubtitle"></div>
            </div>
          </div>
          <button type="button" class="uni-rd-close" id="uniRdCloseBtn" aria-label="Close" title="Close">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
          </button>
        </div>
        <div class="uni-rd-body" id="uniRdBody"></div>
        <div class="uni-rd-foot" id="uniRdFoot"></div>
      </div>
    `;
    document.body.appendChild(backdrop);

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeRowDetailModal();
    });
    backdrop.querySelector('#uniRdCloseBtn')?.addEventListener('click', closeRowDetailModal);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !backdrop.classList.contains('hidden')) {
        closeRowDetailModal();
      }
    });
    return backdrop;
  }

  function closeRowDetailModal() {
    const backdrop = document.getElementById('leyecoUniversalRowDetailModal');
    if (backdrop) backdrop.classList.add('hidden');
  }

  function openRowDetailModal(opts = {}) {
    const backdrop = ensureRowDetailModalDom();
    const dialog = backdrop.querySelector('#uniRdDialog');
    const eyebrowEl = backdrop.querySelector('#uniRdEyebrow');
    const titleEl = backdrop.querySelector('#uniRdTitle');
    const subtitleEl = backdrop.querySelector('#uniRdSubtitle');
    const iconEl = backdrop.querySelector('#uniRdIcon');
    const bodyEl = backdrop.querySelector('#uniRdBody');
    const footEl = backdrop.querySelector('#uniRdFoot');

    if (dialog) {
      dialog.style.setProperty('--rd-accent-rgb', String(opts.accentRgb || '13, 148, 136').trim());
    }
    if (eyebrowEl) eyebrowEl.textContent = opts.eyebrow || 'Record Details';
    if (titleEl) titleEl.textContent = opts.title || 'Details';
    if (subtitleEl) {
      if (opts.subtitle) {
        subtitleEl.textContent = opts.subtitle;
        subtitleEl.classList.remove('hidden');
      } else {
        subtitleEl.textContent = '';
        subtitleEl.classList.add('hidden');
      }
    }
    if (iconEl && opts.iconSvg) {
      iconEl.innerHTML = opts.iconSvg;
    } else if (iconEl) {
      iconEl.innerHTML = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>';
    }

    const parts = [];
    if (Array.isArray(opts.metrics) && opts.metrics.length) {
      parts.push(
        `<div class="uni-rd-metrics">${opts.metrics
          .map(
            (m) => `<div class="uni-rd-metric ${m.tone ? `is-${escapeRdHtml(m.tone)}` : ''}">
              <div class="uni-rd-metric-k">${escapeRdHtml(m.label || '')}</div>
              <div class="uni-rd-metric-v">${escapeRdHtml(m.value ?? '—')}</div>
            </div>`
          )
          .join('')}</div>`
      );
    }

    if (opts.progress && typeof opts.progress.percent === 'number') {
      const rawPct = opts.progress.percent;
      const barPct = Math.max(0, Math.min(100, rawPct));
      const fillCls = opts.progress.tone === 'over' ? 'is-over' : opts.progress.tone === 'warn' ? 'is-warn' : '';
      parts.push(
        `<div class="uni-rd-progress-wrap">
          <div class="uni-rd-progress-meta">
            <span>${escapeRdHtml(opts.progress.label || 'Utilization')}</span>
            <span>${escapeRdHtml(opts.progress.rightText || `${rawPct}%`)}</span>
          </div>
          <div class="uni-rd-progress-track">
            <div class="uni-rd-progress-fill ${fillCls}" style="width:${barPct}%;"></div>
          </div>
        </div>`
      );
    }

    if (Array.isArray(opts.fields) && opts.fields.length) {
      parts.push(
        `<div class="uni-rd-grid">${opts.fields
          .map(
            (f) => `<div class="uni-rd-field${f.full ? ' is-full' : ''}">
              <div class="uni-rd-field-k">${escapeRdHtml(f.label || '')}</div>
              <div class="uni-rd-field-v">${escapeRdHtml(f.value ?? '—')}</div>
            </div>`
          )
          .join('')}</div>`
      );
    }

    if (opts.extraHtml) {
      parts.push(String(opts.extraHtml));
    }

    if (bodyEl) bodyEl.innerHTML = parts.join('');

    if (footEl) {
      footEl.innerHTML = '';
      const actions = Array.isArray(opts.actions) ? opts.actions : [];
      actions.forEach((act) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `uni-rd-btn${act.primary ? ' is-primary' : ''}`;
        btn.innerHTML = `${act.iconSvg ? act.iconSvg : ''}<span>${escapeRdHtml(act.label || 'Action')}</span>`;
        btn.addEventListener('click', () => {
          if (act.closeBefore !== false) closeRowDetailModal();
          if (typeof act.onClick === 'function') act.onClick();
        });
        footEl.appendChild(btn);
      });
      footEl.classList.toggle('hidden', actions.length === 0);
    }

    backdrop.classList.remove('hidden');
  }

  function initUniversalClickableRows() {
    if (document.body?.dataset?.universalRowDetailBound) return;
    if (document.body) document.body.dataset.universalRowDetailBound = '1';

    document.addEventListener('click', (e) => {
      const target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      if (target.closest('button, a, input, select, textarea, label, [role="button"], .audit-clickable-badge, .no-row-detail')) {
        return;
      }
      const tr = target.closest('.panel-card table.data-table:not(.items-table) tbody tr');
      if (!tr) return;
      if (
        tr.classList.contains('smart-click-row') ||
        tr.classList.contains('friendly-empty-row') ||
        tr.classList.contains('login-history-hold-row') ||
        tr.classList.contains('gov-dept-row') ||
        tr.classList.contains('gov-log-row') ||
        tr.dataset.rowDetailCustom === '1' ||
        tr.dataset.noRowDetail === '1' ||
        tr.hasAttribute('data-comp-id') ||
        tr.hasAttribute('data-finding-id') ||
        tr.hasAttribute('data-managed-row-index') ||
        tr.hasAttribute('data-pending-row-index') ||
        tr.hasAttribute('data-sighist-row-index') ||
        tr.hasAttribute('data-lh-row-index') ||
        tr.hasAttribute('data-req-row-index') ||
        tr.hasAttribute('data-dept-idx') ||
        tr.hasAttribute('data-sec-id')
      ) {
        return;
      }
      const cells = Array.from(tr.children).filter((el) => el.tagName === 'TD');
      if (!cells.length) return;
      if (cells.length === 1 && (cells[0].classList.contains('empty-cell') || cells[0].hasAttribute('colspan'))) {
        return;
      }

      const table = tr.closest('table');
      const headers = table
        ? Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent.replace(/\s+/g, ' ').trim())
        : [];
      const card = tr.closest('.panel-card');
      const cardHeading = card?.querySelector('.panel-head h2, .panel-head h3, h2, h3')?.textContent?.trim() || 'Record Details';
      let accentRgb = '13, 148, 136';
      if (card) {
        const rawAccent = getComputedStyle(card).getPropertyValue('--card-accent-rgb').trim();
        if (rawAccent && /^\d+\s*,\s*\d+\s*,\s*\d+$/.test(rawAccent)) {
          accentRgb = rawAccent;
        }
      }

      const fields = [];
      let titleText = '';
      let subtitleText = '';
      cells.forEach((td, idx) => {
        const label = headers[idx] || `Column ${idx + 1}`;
        const labelLower = label.toLowerCase();
        if (labelLower === 'action' || labelLower === 'actions') return;
        const val = formatCellDetailText(td);
        if (!val && idx === cells.length - 1) return;
        if (!titleText && val) {
          const lines = val.split('\n');
          titleText = lines[0];
          if (lines.length > 1) subtitleText = lines.slice(1).join(' • ');
        }
        fields.push({
          label,
          value: val || '—',
          full: val.length > 68 || val.includes('\n'),
        });
      });

      if (!fields.length) return;
      openRowDetailModal({
        eyebrow: cardHeading,
        title: titleText || cardHeading,
        subtitle: subtitleText,
        accentRgb,
        fields,
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initUniversalClickableRows);
  } else {
    initUniversalClickableRows();
  }

  global.LeyecoRowDetailModal = {
    open: openRowDetailModal,
    close: closeRowDetailModal,
  };

  global.LeyecoUserPopover = {
    getCurrentUser: () => readCachedSessionUser(),
    refresh: refreshTopbarIdentity,
    refreshNotifications: renderTopbarNotifications,
    ringNotificationBell: triggerNotifBellEffect,
    showHeadsUpNotification,
    notifyBanner: (msg, isError = false, opts = {}) =>
      showHeadsUpNotification({
        title: opts.title || (isError ? 'Action Required' : 'Requisition System Update'),
        message: msg,
        type: opts.type || (isError ? 'error' : 'success'),
        ref: opts.ref || '',
        notif: opts.notif || null,
        dedupeKey: opts.dedupeKey || '',
        playSound: !isError && Boolean(opts.playSound),
        notifyDevice: !isError && Boolean(opts.notifyDevice),
      }),
    sendEmailNotification,
    requestDeviceNotificationPermission,
    openNotificationHistoryView,
    closeNotificationHistoryView,
    consumePendingNavigation,
    isChristmasSeason,
    applyTheme,
    toggleTheme,
    openSettingsModal,
    openSignatureChangeModal,
    hasCompletedSignatureSecurity,
    openSignatureSecurityModal,
    requireSignatureSecurity,
    getSavedOfficialSignature,
    obtainActionSignature,
    toggleBackgroundMusic: toggleBgmEnabled,
    setBackgroundMusicMode: setBgmMode,
    setBackgroundMusicVolume: setBgmVolume,
  };
})(window);
