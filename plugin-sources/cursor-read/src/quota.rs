use super::CursorRead;
use super::exports::memeloop::upstream_read::cursor_quota::{Evidence, Guest, Usage};

fn instant(value: u64) -> Option<i64> {
    i64::try_from(value).ok().filter(|value| *value > 0)
}

fn percent(value: f64) -> bool {
    value.is_finite() && value >= 0.0
}

impl Guest for CursorRead {
    fn decode_period(fields: Evidence) -> Usage {
        // PlanUsage uses signed int32 amounts with no verified currency or token unit.
        let included = fields.total_percent.filter(|v| percent(*v)).or_else(|| {
            let used = i32::try_from(fields.included_spend?).ok()?;
            let limit = i32::try_from(fields.included_limit?).ok()?;
            (limit > 0).then(|| f64::from(used) / f64::from(limit) * 100.0)
        });
        Usage {
            reset_at: fields
                .period_end
                .and_then(instant)
                .or_else(|| fields.plan_end.and_then(instant)),
            included,
            auto: fields.auto_percent.filter(|v| percent(*v)),
            api: fields.api_percent.filter(|v| percent(*v)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn evidence() -> Evidence {
        Evidence {
            period_end: Some(123),
            plan_end: Some(456),
            included_spend: Some(50),
            included_limit: Some(200),
            total_percent: Some(120.0),
            auto_percent: Some(0.0),
            api_percent: None,
        }
    }

    #[test]
    fn explicit_usage_and_period_win_without_clamping_or_inventing_windows() {
        let usage = CursorRead::decode_period(evidence());
        assert_eq!(usage.reset_at, Some(123));
        assert_eq!(usage.included, Some(120.0));
        assert_eq!(usage.auto, Some(0.0));
        assert_eq!(usage.api, None);
    }

    #[test]
    fn invalid_or_absent_fields_only_use_supported_fallbacks() {
        for total_percent in [None, Some(f64::NAN), Some(f64::INFINITY), Some(-1.0)] {
            let usage = CursorRead::decode_period(Evidence {
                total_percent,
                period_end: Some(u64::MAX),
                auto_percent: Some(-1.0),
                api_percent: Some(f64::INFINITY),
                ..evidence()
            });
            assert_eq!(usage.included, Some(25.0));
            assert_eq!(usage.reset_at, Some(456));
            assert_eq!((usage.auto, usage.api), (None, None));
        }
        for (used, limit, expected) in [
            (None, Some(1), None),
            (Some(0), Some(1), Some(0.0)),
            (Some(1), Some(0), None),
            (Some(u64::MAX), Some(1), None),
            (Some(1), Some(u64::MAX), None),
        ] {
            let usage = CursorRead::decode_period(Evidence {
                period_end: Some(0),
                plan_end: None,
                total_percent: None,
                included_spend: used,
                included_limit: limit,
                ..evidence()
            });
            assert_eq!(usage.included, expected);
            assert_eq!(usage.reset_at, None);
        }
    }
}
