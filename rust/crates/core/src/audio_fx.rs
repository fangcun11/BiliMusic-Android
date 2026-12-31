//! 声场均衡与自动响度均衡纯逻辑，参数与旧版 `src/mp3/audioFx.js` 对齐。

pub const EQ_BANDS: [f32; 10] = [
    31.5, 63.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0,
];
pub const EQ_GAIN_RANGE: i32 = 12;
pub const BOOST_RANGE: i32 = 10;
pub const BOOST_STEPS: [i32; 6] = [0, 2, 4, 6, 8, 10];

pub const LOUDNESS_TARGET_DB: f32 = -17.0;
pub const LOUDNESS_RANGE_DB: f32 = 8.0;
pub const LOUDNESS_MEASURE_SEC: f32 = 2.0;
pub const LOUDNESS_DEADBAND_DB: f32 = 1.2;
pub const LOUDNESS_MIN_RMS: f32 = 0.008;
pub const LIMITER_THRESHOLD_DB: f32 = -2.5;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EqPreset {
    pub key: &'static str,
    pub label: &'static str,
    pub gains: [i32; 10],
}

pub const EQ_PRESETS: [EqPreset; 7] = [
    EqPreset { key: "flat", label: "默认", gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
    EqPreset { key: "pop", label: "流行", gains: [1, 2, 3, 3, 1, 0, -1, 0, 1, 1] },
    EqPreset { key: "rock", label: "摇滚", gains: [3, 3, 2, 0, -1, 0, 1, 2, 3, 3] },
    EqPreset { key: "jazz", label: "爵士", gains: [2, 2, 1, 0, 0, 0, 1, 2, 2, 2] },
    EqPreset { key: "classical", label: "古典", gains: [0, 0, 0, 1, 1, 0, 1, 2, 2, 3] },
    EqPreset { key: "vocal", label: "人声", gains: [-2, -1, 0, 2, 3, 3, 2, 1, 0, -1] },
    EqPreset { key: "bass", label: "低音增强", gains: [5, 4, 3, 1, 0, 0, 0, 0, 0, 0] },
];

pub fn flat_gains() -> [i32; 10] {
    [0; 10]
}

pub fn normalize_eq_preset(key: &str) -> &'static str {
    EQ_PRESETS
        .iter()
        .find(|preset| preset.key == key)
        .map_or("flat", |preset| preset.key)
}

pub fn preset_gain_list(key: &str) -> [i32; 10] {
    let normalized = normalize_eq_preset(key);
    EQ_PRESETS
        .iter()
        .find(|preset| preset.key == normalized)
        .map_or_else(flat_gains, |preset| preset.gains)
}

pub fn normalize_eq_bands(raw: &[i32]) -> [i32; 10] {
    let mut out = [0i32; 10];
    for (i, slot) in out.iter_mut().enumerate() {
        *slot = raw.get(i).copied().unwrap_or(0).clamp(-EQ_GAIN_RANGE, EQ_GAIN_RANGE);
    }
    out
}

pub fn normalize_boost_db(raw: i32) -> i32 {
    raw.clamp(0, BOOST_RANGE)
}

pub fn next_preset_key(key: &str) -> &'static str {
    let current = normalize_eq_preset(key);
    let idx = EQ_PRESETS
        .iter()
        .position(|preset| preset.key == current)
        .unwrap_or(0);
    EQ_PRESETS[(idx + 1) % EQ_PRESETS.len()].key
}

pub fn next_boost_db(current: i32) -> i32 {
    let value = normalize_boost_db(current);
    if let Some(idx) = BOOST_STEPS.iter().position(|&step| step == value) {
        return BOOST_STEPS[(idx + 1) % BOOST_STEPS.len()];
    }
    BOOST_STEPS
        .iter()
        .copied()
        .find(|&step| step > value)
        .unwrap_or(BOOST_STEPS[0])
}

pub fn db_to_linear(db: f32) -> f32 {
    10f32.powf(db / 20.0)
}

/// 正向 EQ 增益留出前置余量，避免峰值超过 0 dBFS。
pub fn preamp_db(gains: &[i32; 10], enabled: bool) -> f32 {
    if !enabled {
        return 0.0;
    }
    let max_positive = gains.iter().copied().max().unwrap_or(0).max(0);
    -(max_positive as f32) * 0.6
}

pub fn limiter_threshold_db(
    enabled: bool,
    boost_db: i32,
    gains: &[i32; 10],
    loudness_leveling: bool,
) -> f32 {
    let max_positive = if enabled {
        gains.iter().copied().max().unwrap_or(0).max(0)
    } else {
        0
    };
    let limiting = enabled && (boost_db > 0 || max_positive > 0 || loudness_leveling);
    if limiting {
        LIMITER_THRESHOLD_DB
    } else {
        0.0
    }
}

/// 每首歌只测一次静态响度：累计约 2 秒有效声音后锁定整首固定增益。
#[derive(Debug, Clone, Default)]
pub struct LoudnessMeter {
    accum_time: f32,
    accum_power: f32,
    accum_count: u32,
    current_gain_db: f32,
    last_measured_db: Option<f32>,
    locked: bool,
}

impl LoudnessMeter {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn reset(&mut self) {
        *self = Self::default();
    }

    pub fn is_locked(&self) -> bool {
        self.locked
    }

    pub fn current_gain_db(&self) -> f32 {
        self.current_gain_db
    }

    pub fn last_measured_db(&self) -> Option<f32> {
        self.last_measured_db
    }

    /// 输入当前帧 RMS 与帧间隔（秒）。未锁定时返回 `None`；锁定瞬间返回整首固定增益 dB。
    pub fn tick(&mut self, dt: f32, rms: f32) -> Option<f32> {
        if self.locked || rms < LOUDNESS_MIN_RMS || !rms.is_finite() {
            return None;
        }
        self.accum_power += rms * rms;
        self.accum_count += 1;
        self.accum_time += dt.max(0.01);
        if self.accum_time < LOUDNESS_MEASURE_SEC || self.accum_count == 0 {
            return None;
        }

        let avg_rms = (self.accum_power / self.accum_count as f32).sqrt();
        self.accum_time = 0.0;
        self.accum_power = 0.0;
        self.accum_count = 0;
        if avg_rms <= 0.0 {
            return None;
        }

        let measured_db = 20.0 * avg_rms.log10();
        self.last_measured_db = Some(measured_db);
        self.locked = true;
        let diff = LOUDNESS_TARGET_DB - measured_db;
        if diff.abs() <= LOUDNESS_DEADBAND_DB {
            return Some(self.current_gain_db);
        }
        self.current_gain_db = diff.clamp(-LOUDNESS_RANGE_DB, LOUDNESS_RANGE_DB);
        Some(self.current_gain_db)
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BiquadCoeffs {
    pub b0: f32,
    pub b1: f32,
    pub b2: f32,
    pub a1: f32,
    pub a2: f32,
}

/// RBJ peaking EQ 系数，供 Android 原生音频链路按帧处理。
pub fn peaking_biquad(freq_hz: f32, sample_rate: f32, q: f32, gain_db: f32) -> BiquadCoeffs {
    let freq = freq_hz.clamp(10.0, sample_rate * 0.49);
    let a = 10f32.powf(gain_db / 40.0);
    let w0 = 2.0 * std::f32::consts::PI * freq / sample_rate;
    let cos_w0 = w0.cos();
    let alpha = w0.sin() / (2.0 * q.max(0.1));
    let b0 = 1.0 + alpha * a;
    let b1 = -2.0 * cos_w0;
    let b2 = 1.0 - alpha * a;
    let a0 = 1.0 + alpha / a;
    let a1 = -2.0 * cos_w0;
    let a2 = 1.0 - alpha / a;
    BiquadCoeffs {
        b0: b0 / a0,
        b1: b1 / a0,
        b2: b2 / a0,
        a1: a1 / a0,
        a2: a2 / a0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn presets_bands_and_boost_normalize() {
        assert_eq!(EQ_BANDS.len(), 10);
        assert_eq!(preset_gain_list("pop"), [1, 2, 3, 3, 1, 0, -1, 0, 1, 1]);
        assert_eq!(normalize_eq_preset("unknown"), "flat");
        assert_eq!(normalize_eq_bands(&[99, -99, 3]), [12, -12, 3, 0, 0, 0, 0, 0, 0, 0]);
        assert_eq!(normalize_boost_db(99), 10);
        assert_eq!(next_preset_key("bass"), "flat");
        assert_eq!(next_boost_db(0), 2);
        assert_eq!(next_boost_db(10), 0);
        assert_eq!(next_boost_db(5), 6);
    }

    #[test]
    fn preamp_and_limiter_follow_legacy_rules() {
        let pop = preset_gain_list("pop");
        assert!((preamp_db(&pop, true) - (-1.8)).abs() < 1e-5);
        assert_eq!(preamp_db(&pop, false), 0.0);
        assert_eq!(limiter_threshold_db(true, 0, &flat_gains(), true), LIMITER_THRESHOLD_DB);
        assert_eq!(limiter_threshold_db(false, 10, &pop, true), 0.0);
        assert_eq!(limiter_threshold_db(true, 0, &flat_gains(), false), 0.0);
        assert_eq!(limiter_threshold_db(true, 2, &flat_gains(), false), LIMITER_THRESHOLD_DB);
    }

    #[test]
    fn loudness_meter_locks_after_about_two_seconds_and_clamps_gain() {
        // 目标 -17 dBFS，测试 -27 dBFS 的 RMS：0.0447 ≈ -27 dB，增益应封顶 +8 dB。
        let mut meter = LoudnessMeter::new();
        let rms = 10f32.powf(-27.0 / 20.0);
        let mut result = None;
        for _ in 0..40 {
            result = meter.tick(0.06, rms);
            if result.is_some() {
                break;
            }
        }
        assert!(meter.is_locked());
        assert_eq!(result, Some(8.0));
        assert!((meter.current_gain_db() - 8.0).abs() < 1e-4);

        // 静音段不累计。
        let mut quiet = LoudnessMeter::new();
        for _ in 0..50 {
            assert_eq!(quiet.tick(0.06, 0.001), None);
        }
        assert!(!quiet.is_locked());
    }

    #[test]
    fn peaking_biquad_is_unity_at_zero_gain() {
        let c = peaking_biquad(1000.0, 48000.0, 1.0, 0.0);
        assert!((c.b0 - 1.0).abs() < 1e-5);
        assert!((c.b1 - c.a1).abs() < 1e-6);
        assert!((c.b2 - c.a2).abs() < 1e-6);
        assert!(c.b1 < 0.0 && c.b1 > -2.0);
        assert!(c.b2 > 0.0 && c.b2 < 1.0);
    }
}
