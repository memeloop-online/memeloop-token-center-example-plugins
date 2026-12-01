use std::collections::BTreeMap;

wit_bindgen::generate!({
    world: "upstream-read-plugin",
    path: "wit",
});

use exports::memeloop::upstream_read::catalog::Guest;

struct CursorRead;

impl Guest for CursorRead {
    fn decode_model_catalog(ids: Vec<String>) -> Result<Vec<u32>, ()> {
        let mut first = BTreeMap::new();
        for (index, id) in ids.iter().enumerate() {
            first.entry(id.as_str()).or_insert(index as u32);
        }
        Ok(first.into_values().collect())
    }
}

export!(CursorRead);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn emits_each_public_id_once_in_catalog_order() {
        let ids = ["z", "a", "z", "b"].map(str::to_owned).to_vec();
        assert_eq!(CursorRead::decode_model_catalog(ids), Ok(vec![1, 3, 0]));
        assert_eq!(CursorRead::decode_model_catalog(vec![]), Ok(Vec::new()));
    }
}
