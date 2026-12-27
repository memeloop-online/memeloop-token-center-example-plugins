use super::CursorRead;
use super::exports::memeloop::upstream_read::period_usage::{
    Evidence, Guest, Source, Usage, Window,
};

fn instant(value: u64) -> Option<i64> {
    i64::try_from(value).ok().filter(|value| *value > 0)
}

impl Guest for CursorRead {
    fn decode_period(fields: Evidence) -> Usage {
        let reported = |field| {
            fields
                .percentages
                .iter()
                .any(|&(key, value)| key == field && value.is_finite() && value >= 0.0)
        };
        let amount = |field| {
            fields
                .amounts
                .iter()
                .find(|(key, _)| *key == field)
                .and_then(|&(_, value)| i32::try_from(value).ok())
        };
        // PlanUsage field 2 is included spend; total spend (1) is not a
        // substitute. Only a ratio is justified, not a currency or unit.
        let basis = if reported(14) {
            Source::Reported(14)
        } else if amount(2).is_some() && amount(5).is_some_and(|limit| limit > 0) {
            Source::Ratio((2, 5))
        } else {
            Source::Unknown
        };
        let mut windows = vec![Window {
            id: "included".into(),
            label: "Included plan".into(),
            basis,
        }];
        for (id, label, number) in [("auto", "Auto usage", 12), ("api", "API usage", 13)] {
            if reported(number) {
                windows.push(Window {
                    id: id.into(),
                    label: label.into(),
                    basis: Source::Reported(number),
                });
            }
        }
        Usage {
            reset_at: fields
                .period_end
                .and_then(instant)
                .or_else(|| fields.plan_end.and_then(instant)),
            windows,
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
            amounts: vec![(1, 999), (2, 50), (5, 200)],
            percentages: vec![(14, 120.0), (12, 0.0)],
        }
    }

    #[test]
    fn explicit_and_zero_percentages_are_preserved() {
        let usage = CursorRead::decode_period(evidence());
        assert_eq!(usage.reset_at, Some(123));
        assert_eq!(usage.windows.len(), 2);
        assert_eq!(usage.windows[0].id, "included");
        assert!(matches!(usage.windows[0].basis, Source::Reported(14)));
        assert_eq!(usage.windows[1].id, "auto");
        assert!(matches!(usage.windows[1].basis, Source::Reported(12)));
    }

    #[test]
    fn invalid_or_absent_fields_only_use_supported_fallbacks() {
        for invalid in [f64::NAN, f64::INFINITY, -1.0] {
            let usage = CursorRead::decode_period(Evidence {
                percentages: vec![(14, invalid), (12, invalid), (13, invalid)],
                period_end: Some(u64::MAX),
                ..evidence()
            });
            assert_eq!(usage.windows.len(), 1);
            assert!(matches!(usage.windows[0].basis, Source::Ratio((2, 5))));
            assert_eq!(usage.reset_at, Some(456));
        }
        for amounts in [
            vec![],
            vec![(1, 5), (5, 20)],
            vec![(2, 0), (5, 0)],
            vec![(2, u64::MAX), (5, 1)],
            vec![(2, 1), (5, u64::MAX)],
        ] {
            let usage = CursorRead::decode_period(Evidence {
                period_end: Some(0),
                plan_end: None,
                percentages: vec![],
                amounts,
            });
            assert!(matches!(usage.windows[0].basis, Source::Unknown));
            assert_eq!(usage.reset_at, None);
        }
    }
}
