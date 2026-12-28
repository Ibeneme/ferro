//! Route matching. The build sorts routes by precedence and rejects conflicts;
//! this module only has to try them in order. `packages/ferrojs/src/routes.js`
//! implements the same rules for the dev server, and both are checked against
//! `tests/routing.json`.
use crate::manifest::{Segment, SegmentKind};
use percent_encoding::percent_decode_str;
use serde_json::{Map, Value};
use std::collections::HashMap;

pub type Params = Map<String, Value>;

pub struct Router<T> {
    exact: HashMap<Vec<String>, T>,
    dynamic: Vec<(Vec<Segment>, T)>,
}

impl<T> Router<T> {
    pub fn new(routes: impl IntoIterator<Item = (Vec<Segment>, T)>) -> Self {
        let (mut exact, mut dynamic) = (HashMap::new(), Vec::new());
        for (segments, target) in routes {
            if segments.iter().all(|s| s.kind == SegmentKind::Static) {
                exact.insert(segments.into_iter().map(|s| s.value).collect(), target);
            } else {
                dynamic.push((segments, target));
            }
        }
        Self { exact, dynamic }
    }

    pub fn find(&self, path: &[String]) -> Option<(&T, Params)> {
        if let Some(target) = self.exact.get(path) {
            return Some((target, Params::new()));
        }
        self.dynamic.iter().find_map(|(segments, target)| Some((target, match_path(segments, path)?)))
    }
}

fn match_path(segments: &[Segment], path: &[String]) -> Option<Params> {
    let mut params = Params::new();
    for (i, segment) in segments.iter().enumerate() {
        let rest = path.get(i..).unwrap_or_default();
        match segment.kind {
            SegmentKind::Static if rest.first() == Some(&segment.value) => {}
            SegmentKind::Param if !rest.is_empty() => {
                params.insert(segment.value.clone(), rest[0].clone().into());
            }
            SegmentKind::CatchAll if !rest.is_empty() => {
                params.insert(segment.value.clone(), rest.into());
                return Some(params);
            }
            SegmentKind::OptionalCatchAll => {
                params.insert(segment.value.clone(), rest.into());
                return Some(params);
            }
            _ => return None,
        }
    }
    (path.len() == segments.len()).then_some(params)
}

/// Splits a URL path into decoded segments. `None` means the path is malformed:
/// empty inner segments, dot segments, NUL bytes or invalid UTF-8.
pub fn split_path(path: &str) -> Option<Vec<String>> {
    let path = path.strip_prefix('/')?;
    if path.is_empty() {
        return Some(vec![]);
    }
    path.strip_suffix('/')
        .unwrap_or(path)
        .split('/')
        .map(|raw| {
            let s = percent_decode_str(raw).decode_utf8().ok()?;
            (!s.is_empty() && s != "." && s != ".." && !s.contains('\0')).then(|| s.into_owned())
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize)]
    struct Fixture {
        routes: Vec<FixtureRoute>,
        cases: Vec<Case>,
    }
    #[derive(Deserialize)]
    struct FixtureRoute {
        id: String,
        segments: Vec<Segment>,
    }
    #[derive(Deserialize)]
    struct Case {
        path: String,
        route: Option<String>,
        params: Params,
    }

    #[test]
    fn matches_the_shared_fixture() {
        let f: Fixture = serde_json::from_str(include_str!("../../../tests/routing.json")).unwrap();
        let router = Router::new(f.routes.into_iter().map(|r| (r.segments, r.id)));
        for case in f.cases {
            let found = split_path(&case.path).and_then(|p| router.find(&p).map(|(id, params)| (id.clone(), params)));
            assert_eq!(found.as_ref().map(|f| &f.0), case.route.as_ref(), "{}", case.path);
            if let Some((_, params)) = found {
                assert_eq!(params, case.params, "{}", case.path);
            }
        }
    }

    #[test]
    fn rejects_malformed_paths() {
        for bad in ["//", "//evil.com", "/a//b", "/../etc/passwd", "/%2e%2e/x", "/%00", "/%ff", "*", ""] {
            assert_eq!(split_path(bad), None, "{bad}");
        }
        assert_eq!(split_path("/a%2Fb").unwrap(), ["a/b"]);
    }
}
